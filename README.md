# fc-qwen-proxy

一个**零依赖**的 Node.js 函数：把浏览器/单页应用的请求转发给阿里云百炼（DashScope）的千问，API Key 只放在函数环境变量里，并在响应中带上 CORS 头。

一次解决两个上线时最常见的问题：

- **Key 泄露**：前端不接触 Key，Key 只存在 FC 环境变量；
- **浏览器 CORS**：函数返回 `Access-Control-Allow-Origin: *`，并处理 `OPTIONS` 预检。

> 从「断点 · 数学学习诊断智能体」抽出的通用后端代理。主项目：https://github.com/uy07/BreakPoint-Math

## 调用约定

```
POST {FC 公网地址}/api/chat
Content-Type: application/json

{
  "messages": [{ "role": "user", "content": "只回复两个字：正常" }],
  "temperature": 0.2,
  "model": "qwen-plus"
}

→ 200 { "choices": [{ "message": { "content": "正常" } }] }
```

- `model` 可选；不传时默认 `qwen-plus`。
- 当 `messages[].content` 里出现 `image_url`（base64 图片）时，自动改用视觉模型（默认 `qwen-vl-max`）。
- 上游错误（401/400/5xx）会**原样透传**状态码和错误体，方便排查。
- `GET /` 或 `GET /index.html` 会返回同目录的 `index.html`，可用于同源托管单页应用。

## 本地自测

不联网，桩掉 `fetch`，验证路由 / CORS / 模型选择 / 两种函数形态：

```bash
node test.js
```

应看到 9 个 `OK` 和 `全部通过 ✅`。

## 部署到阿里云函数计算（FC）

1. 开通[百炼](https://bailian.console.aliyun.com/)，在控制台创建 API Key（形如 `sk-xxxxxxxx`）。
2. 打开[函数计算控制台](https://fc.console.aliyun.com/)，创建 **Web 函数**（HTTP 函数也可，代码会自动识别）。
3. 运行环境选 **Node.js 18/20**；把 `index.js`、`package.json` 贴进在线编辑器即可，无需 `npm install`（零依赖）。
4. 配置环境变量：

| 变量 | 必填 | 默认 | 说明 |
|---|---|---|---|
| `DASHSCOPE_API_KEY` | 是 | — | 百炼 API Key |
| `QWEN_MODEL` | 否 | `qwen-plus` | 默认文本模型 |
| `QWEN_VL_MODEL` | 否 | `qwen-vl-max` | 带图片时使用的视觉模型 |
| `DASHSCOPE_BASE` | 否 | 北京地域 | 国际站填 `https://dashscope-intl.aliyuncs.com/compatible-mode/v1` |

5. 函数配置：**超时 60 秒**（默认 3 秒不够）、**内存 512 MB**。
6. 触发器：加 **HTTP 触发器**，认证方式选「**无需认证**」（Key 在服务端，前端不需要凭据）。
7. 复制公网地址，形如 `https://qwen-proxy-xxxx.cn-hangzhou.fcapp.run`。

### 只有「自定义运行时」时

有些地域/账号没有 Node.js 内置运行时，选「自定义运行时」或「MCP 运行时（Node.js 22）」也可以：

- 启动命令：`node index.js`
- 监听端口：`9000`
- 其余（环境变量、超时 60 秒、HTTP 触发器）相同。

原理：`index.js` 末尾已内置直接启动 HTTP 服务的入口（`require.main === module` 时监听 `0.0.0.0:9000`），因此两种模式通用。

## 同源托管前端（可选）

把 `index.html` 替换成你的单页应用（或直接把页面内容贴进去），部署后：

- `https://<你的函数>.fcapp.run/` 直接打开应用；
- 页面里的 `/api/chat` 与页面同源，不存在跨域；
- 不需要额外的静态托管服务。

本仓库自带的 `index.html` 只是占位页，用于让 `GET /` 健康检查返回 200。

## 接到前端

1. 在应用设置里填 FC 代理地址（**不要带 `/api/chat`**，前端自己拼）。
2. 需要读图时，确认所选模型支持视觉。
3. 发一句「只回复两个字：正常」做连通测试。

## 常见问题

| 现象 | 处理 |
|---|---|
| `HTTP 404` | 地址多写了 `/api/chat`，或函数没绑 HTTP 触发器 |
| `HTTP 403` / `InvalidApiKey` | `DASHSCOPE_API_KEY` 没配/配错，或 Key 未开通百炼 |
| `model not found` | 模型名写错；`qwen-plus` / `qwen-max` / `qwen-vl-max` / `qwen-vl-plus` 可用 |
| 带图片报错 | 显式填了非视觉模型，或前端没标记视觉能力 |
| 一直转圈后超时 | FC 超时时间还是默认 3 秒，改成 60 秒 |
| `CAFileNotFound` | 自定义运行时没设启动命令；按上面填 `node index.js`、端口 9000 |
| 跨域报错 | 本函数已带 CORS；若前面套了 CDN/自定义域名，确认没吃掉响应头 |

## 安全说明

- Key 只在 FC 环境变量里，前端和 localStorage 都拿不到。
- 公网地址谁都能调（会消耗额度）。演示/个人项目可接受；要收紧可加函数 URL 签名或自建 token 校验（前端需同步改）。
- 请求体带 base64 图片会较大，建议上传前压缩到 1 MB 以内（FC 请求体默认上限约 6 MB）。

## License

MIT
