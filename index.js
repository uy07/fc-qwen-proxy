'use strict';
/**
 * 千问代理 · 阿里云函数计算（FC）
 * -----------------------------------------------------------------------------
 * 前端（断点·数学学习诊断智能体）会发：
 *   POST {FC 地址}/api/chat
 *   { "messages": [...], "temperature": 0.2, "model": "可选" }
 * 本函数用「环境变量里的 Key」把请求转发到百炼（DashScope）OpenAI 兼容接口，
 * 再把结果原样返回，并带上 CORS 头 —— 浏览器永远拿不到 Key。
 *
 * 需要配置的环境变量：
 *   DASHSCOPE_API_KEY  必填，百炼控制台创建的 API Key
 *   QWEN_MODEL         可选，默认 qwen-plus
 *   QWEN_VL_MODEL      可选，带图片时默认 qwen-vl-max
 *   DASHSCOPE_BASE     可选，默认北京地域的兼容接口
 *                      （国际站用 https://dashscope-intl.aliyuncs.com/compatible-mode/v1）
 *
 * 兼容两种 FC 函数类型（代码会自动识别，不用改）：
 *   · Web 函数：handler(req, resp, context)
 *   · HTTP 函数：handler(event, context)  → 返回 {statusCode, headers, body}
 */

const fs = require('fs');
const pathMod = require('path');

const DEFAULT_BASE = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
const DEFAULT_MODEL = 'qwen-plus';
const DEFAULT_VL_MODEL = 'qwen-vl-max';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
};

function reply(statusCode, obj) {
  return {
    statusCode,
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, CORS),
    body: JSON.stringify(obj),
  };
}

function toText(raw, isBase64) {
  if (raw == null) return '';
  let s = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw);
  if (isBase64) s = Buffer.from(s, 'base64').toString('utf8');
  return s;
}

function hasImage(messages) {
  return Array.isArray(messages) && messages.some((m) =>
    Array.isArray(m && m.content) &&
    m.content.some((p) => p && (p.type === 'image_url' || (p.image_url && p.image_url.url)))
  );
}

function pickModel(payload) {
  if (payload && payload.model) return String(payload.model);
  if (process.env.QWEN_MODEL) return process.env.QWEN_MODEL;
  return hasImage(payload && payload.messages)
    ? (process.env.QWEN_VL_MODEL || DEFAULT_VL_MODEL)
    : DEFAULT_MODEL;
}

async function chat(payload) {
  const key = process.env.DASHSCOPE_API_KEY;
  if (!key) {
    return reply(500, { error: { message: 'FC 未配置环境变量 DASHSCOPE_API_KEY' } });
  }
  const base = (process.env.DASHSCOPE_BASE || DEFAULT_BASE).replace(/\/+$/, '');
  const model = pickModel(payload);

  const upstreamBody = {
    model,
    messages: payload.messages,
    temperature: typeof payload.temperature === 'number' ? payload.temperature : 0.2,
    stream: false,
  };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 55000);
  try {
    const r = await fetch(base + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify(upstreamBody),
      signal: ctrl.signal,
    });
    const text = await r.text();
    let out;
    try {
      out = JSON.parse(text);
    } catch (e) {
      return reply(502, {
        error: { message: '上游返回的不是 JSON', model, detail: String(text).slice(0, 300) },
      });
    }
    if (!r.ok) {
      const upstream = (out && out.error && (out.error.message || out.error.code)) || '';
      return reply(r.status, {
        error: {
          message: '百炼返回错误：' + (upstream || 'HTTP ' + r.status),
          model,
          code: (out && out.error && out.error.code) || undefined,
        },
      });
    }
    return reply(200, out);
  } catch (e) {
    const timeout = e && e.name === 'AbortError';
    return reply(timeout ? 504 : 502, {
      error: {
        message: timeout
          ? '调用百炼超时（超过 55 秒）。可换更快的模型、缩短提示词，或把 FC 函数超时时间调大。'
          : '调用百炼失败：' + (e && e.message),
        model,
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- 静态页面：把前端整页 index.html 一起放进代码包 ---------- */
let _indexHtml = null;
function indexHtml() {
  if (_indexHtml !== null) return _indexHtml;
  try {
    _indexHtml = fs.readFileSync(pathMod.join(__dirname, 'index.html'), 'utf8');
  } catch (e) {
    _indexHtml = '';
  }
  return _indexHtml;
}

async function route(method, path, rawBody, isBase64) {
  method = String(method || 'GET').toUpperCase();
  if (method === 'OPTIONS') {
    return { statusCode: 204, headers: CORS, body: '' };
  }
  if (method === 'GET') {
    const p = path || '/';
    if (p === '/' || p === '/index.html') {
      const html = indexHtml();
      if (html) {
        return {
          statusCode: 200,
          headers: Object.assign(
            { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' },
            CORS
          ),
          body: html,
        };
      }
      return reply(500, {
        error: {
          message:
            '代码包里没有 index.html：在 FC 代码页新建一个 index.html，把前端整页内容贴进去，再部署。',
        },
      });
    }
    return reply(200, { ok: true, service: 'fc-qwen-proxy', path: p });
  }
  if (method !== 'POST') {
    return reply(405, { error: { message: '只支持 POST' } });
  }

  let payload;
  try {
    payload = JSON.parse(toText(rawBody, isBase64) || '{}');
  } catch (e) {
    return reply(400, { error: { message: '请求体不是合法 JSON' } });
  }
  if (!payload || !Array.isArray(payload.messages) || !payload.messages.length) {
    return reply(400, { error: { message: '缺少 messages 数组' } });
  }
  return chat(payload);
}

/* ---------- 适配器：Web 函数 / HTTP 函数 ---------- */

async function handleWeb(req, resp) {
  const out = await route(
    req.method || req.httpMethod,
    req.path || req.rawPath || '/',
    req.body,
    false
  );
  resp.setStatusCode(out.statusCode);
  Object.keys(out.headers).forEach((k) => resp.setHeader(k, out.headers[k]));
  resp.send(out.body);
}

async function handleEvent(event) {
  const out = await route(
    event.httpMethod || event.method,
    event.path || event.rawPath || '/',
    event.body,
    !!event.isBase64Encoded
  );
  return {
    statusCode: out.statusCode,
    headers: out.headers,
    body: out.body,
    isBase64Encoded: false,
  };
}

exports.handler = async function (a, b) {
  if (b && typeof b.send === 'function') return handleWeb(a, b);
  return handleEvent(a || {});
};

exports.main = exports.handler;

/* ---------- 自定义运行时（Custom Runtime）入口 ----------
 * 如果函数只能选「自定义运行时」，把启动命令设为 `node index.js`，端口设为 9000。
 * FC 会用 `node index.js` 直接跑本文件，此时 require.main === module 成立，
 * 下面这段会启动一个监听 0.0.0.0:9000 的 HTTP 服务：
 *   - Web 函数：请求原样透传（POST /api/chat 等）
 *   - 事件函数：请求体是 FC 事件 JSON，自动解包成 HTTP 语义
 * 在内置运行时（Node.js 20/22）下，FC 是 require 本文件再调 handler，
 * require.main 不是本文件，这段不会执行，互不影响。
 */
if (require.main === module) {
  const http = require('http');
  const PORT = Number(process.env.FC_LISTEN_PORT || process.env.PORT || 9000);

  http
    .createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', async () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        const path = (req.url || '/').split('?')[0];
        let out;
        let evt = null;
        try {
          evt = raw ? JSON.parse(raw) : null;
        } catch (e) {
          evt = null;
        }
        if (
          evt &&
          (evt.httpMethod || evt.requestContext || evt.path || evt.rawPath) &&
          typeof evt.body === 'string'
        ) {
          // FC 事件函数格式：解包成 HTTP 请求
          out = await handleEvent(evt);
        } else {
          out = await route(req.method, path, raw, false);
        }
        res.writeHead(out.statusCode, out.headers || CORS);
        res.end(typeof out.body === 'string' ? out.body : JSON.stringify(out.body));
      });
    })
    .listen(PORT, '0.0.0.0', () => {
      console.log('[fc-qwen-proxy] custom-runtime server listening on 0.0.0.0:' + PORT);
    });
}
