'use strict';
/* 本地自测：不打真实网络，桩掉 fetch，验证路由 / CORS / 模型选择 / 两种函数形态 */
const assert = require('assert');
const fn = require('./index.js');

let lastReq = null;
global.fetch = async (url, opts) => {
  lastReq = { url, opts, body: JSON.parse(opts.body) };
  return {
    ok: true, status: 200,
    text: async () => JSON.stringify({ choices: [{ message: { content: '正常' } }] }),
  };
};

(async () => {
  // 1) 缺 Key
  delete process.env.DASHSCOPE_API_KEY;
  let out = await fn.handler({ httpMethod: 'POST', path: '/api/chat', body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }) });
  assert.strictEqual(out.statusCode, 500);
  assert.match(JSON.parse(out.body).error.message, /DASHSCOPE_API_KEY/);
  console.log('OK  缺 Key 时报 500 并提示环境变量');

  // 2) 健康检查
  out = await fn.handler({ httpMethod: 'GET', path: '/' });
  assert.strictEqual(out.statusCode, 200);
  assert.strictEqual(out.headers['Access-Control-Allow-Origin'], '*');
  console.log('OK  GET 健康检查 + CORS 头');

  // 3) 预检
  out = await fn.handler({ httpMethod: 'OPTIONS', path: '/api/chat' });
  assert.strictEqual(out.statusCode, 204);
  console.log('OK  OPTIONS 预检 204');

  // 4) 正常文本请求 → qwen-plus
  process.env.DASHSCOPE_API_KEY = 'sk-test';
  out = await fn.handler({ httpMethod: 'POST', path: '/api/chat', body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }], temperature: 0.1 }) });
  assert.strictEqual(out.statusCode, 200);
  assert.strictEqual(lastReq.body.model, 'qwen-plus');
  assert.strictEqual(lastReq.body.temperature, 0.1);
  assert.strictEqual(lastReq.opts.headers.Authorization, 'Bearer sk-test');
  assert.ok(lastReq.url.endsWith('/compatible-mode/v1/chat/completions'));
  console.log('OK  文本请求 → qwen-plus，Key 走服务端');

  // 5) 带图片 → qwen-vl-max
  out = await fn.handler({
    httpMethod: 'POST', path: '/api/chat',
    body: JSON.stringify({ messages: [{ role: 'user', content: [{ type: 'text', text: '看图' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } }] }] }),
  });
  assert.strictEqual(out.statusCode, 200);
  assert.strictEqual(lastReq.body.model, 'qwen-vl-max');
  console.log('OK  带图片自动切 qwen-vl-max');

  // 6) 显式模型优先
  await fn.handler({ httpMethod: 'POST', path: '/api/chat', body: JSON.stringify({ model: 'qwen-max', messages: [{ role: 'user', content: 'hi' }] }) });
  assert.strictEqual(lastReq.body.model, 'qwen-max');
  console.log('OK  前端显式 model 优先');

  // 7) 坏 JSON / 缺 messages
  out = await fn.handler({ httpMethod: 'POST', path: '/api/chat', body: 'not-json' });
  assert.strictEqual(out.statusCode, 400);
  out = await fn.handler({ httpMethod: 'POST', path: '/api/chat', body: '{}' });
  assert.strictEqual(out.statusCode, 400);
  console.log('OK  坏请求 400');

  // 8) Web 函数形态 (req, resp)
  const sent = {};
  const resp = { setStatusCode: (c) => (sent.status = c), setHeader: (k, v) => (sent[k] = v), send: (b) => (sent.body = b) };
  await fn.handler({ method: 'POST', path: '/api/chat', body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }) }, resp);
  assert.strictEqual(sent.status, 200);
  assert.ok(/choices/.test(sent.body));
  console.log('OK  Web 函数形态 (req, resp) 可用');

  // 9) 上游报错透传
  global.fetch = async () => ({ ok: false, status: 401, text: async () => JSON.stringify({ error: { code: 'InvalidApiKey', message: 'Invalid API-key provided.' } }) });
  out = await fn.handler({ httpMethod: 'POST', path: '/api/chat', body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }) });
  assert.strictEqual(out.statusCode, 401);
  assert.match(JSON.parse(out.body).error.message, /Invalid API-key/);
  console.log('OK  上游错误原样透传（便于排查）');

  console.log('\n全部通过 ✅');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
