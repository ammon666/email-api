# Cloudflare 邮件 API

一个运行在 Cloudflare Workers 上的邮件 API，可通过 Cloudflare Email Service 发送邮件，也可将 Email Routing 收到的邮件转发。根路径 `/` 与 `/health` 均返回健康状态；`/apikey` 提供中文接口说明和在线测试。

## 接口

| 方法 | 路径 | 鉴权 | 用途 |
| --- | --- | --- | --- |
| `GET` | `/` | 无 | 健康检查（与 `/health` 相同） |
| `GET` | `/apikey` | 无 | 查看中文接口说明与在线测试 |
| `GET` | `/health` | 无 | 检查服务状态 |
| `POST` | `/send` | `Bearer API_KEY` | 发送文本和/或 HTML 邮件 |
| `POST` | `/webhook` | `Bearer API_KEY` | 将任意文本或 JSON 请求正文转发到邮箱 |

入站邮件由 Worker 的 `email` 处理器接收，详见[入站邮件转发](#入站邮件转发)。

## 项目结构

```text
src/
├── index.ts             # Worker 入口和路由
├── handlers/
│   ├── send.ts          # POST /send
│   ├── webhook.ts       # 通用 Webhook 邮件转发
│   └── inbound.ts       # Email Routing 入站转发
├── auth.ts              # Bearer API Key 校验
├── validation.ts        # 邮件请求校验
├── http.ts              # JSON、HTML、CORS 响应工具
├── docs.html            # /apikey 中文接口说明
└── env.d.ts             # Dashboard 管理变量的 TypeScript 声明
public/                  # Cloudflare Workers Assets 静态资源
wrangler.jsonc           # Worker、邮件绑定和静态资源配置
```

## 环境要求

- Node.js 20 或更高版本
- Yarn 1（也可使用 npm）
- 已启用 Cloudflare Email Service 的 Cloudflare 账户；如需入站转发，还需配置 Email Routing

## 本地运行

```bash
yarn install
yarn dev
```

本地开发时，在项目根目录手动创建 `.dev.vars`（该文件已被 Git 忽略），并按需填写下方环境变量表列出的本地值。`API_KEY` 是所有受保护接口共用的唯一 Secret。

`.dev.vars.example` 故意不包含任何 `KEY=value`，避免 Cloudflare 一键部署把仓库样例变成初始 Secret。不要把 `.dev.vars` 提交到代码仓库。

## 环境变量

| 名称 | 类型 | 用途/必需性 | 说明 |
| --- | --- | --- | --- |
| `API_KEY` | Secret | `/send`、`/webhook` 和部署必需 | 共用的 Bearer Key；`secrets.required` 要求部署前已添加 |
| `FROM_EMAIL` | 普通变量 | `/send` 和 Webhook 发送邮件必需 | 发件地址，必须符合 Email Service 的允许设置；未设置时请求报配置错误 |
| `FROM_NAME` | 普通变量 | `/send` 和 Webhook 发送邮件必需 | 发件人显示名称；未设置时请求报配置错误 |
| `FORWARD_TO` | 普通变量 | 入站邮件转发可选 | Email Routing 的已验证转发地址；未设置时入站邮件会被拒收 |
| `WEBHOOK_TO` | 普通变量 | Webhook 必需 | 收件地址；缺失或空白时请求返回 503，不会使用默认邮箱 |

生成随机 API Key：

```bash
openssl rand -hex 32
```

## Cloudflare 配置与部署

本项目不把任何用户运行时变量或 Secret 自动写入 Cloudflare：`wrangler.jsonc` 不声明 `vars`，`package.json` 不声明部署表单 bindings，`.dev.vars.example` 也没有键值项。因此，首次部署不会用仓库示例值创建变量或 Secret。

在 Cloudflare Dashboard 对应 Worker 的 **Settings → Variables and Secrets** 中手动添加：

- **Variables**：`FROM_EMAIL`（发送邮件必需）；`FROM_NAME`（发送邮件必需）；`FORWARD_TO`（启用入站转发时设置）；`WEBHOOK_TO`（启用 Webhook 时必需）。
- **Secrets**：只需设置 `API_KEY`，供 `/send` 和 `/webhook` 共用。它列在 `secrets.required` 中，部署前必须手动添加；缺失时 Wrangler 会拒绝部署。

如果首次连接 GitHub 后的构建先于 Secret 配置启动，构建因缺少必需 Secret 而失败是预期的保护行为。请先在 Dashboard 手动添加 `API_KEY`，再重新运行/重试构建。发件邮箱必须来自已启用 Cloudflare Email Service 的域名。

后续 GitHub 代码部署使用 `keep_vars: true`，并且 Wrangler 配置不再声明任何 `vars`：Dashboard 中已有的普通变量会保留，已在 Dashboard 删除的变量也不会被仓库模板重新创建。普通 Wrangler 部署不会删除 Secret（除非显式执行 Secret 删除操作）。请始终在 Dashboard 修改生产环境值，不要把真实值写回仓库。

代码新增必需的普通变量时，必须在代码中检查缺失值并安全报错、更新 `src/env.d.ts` 类型，然后由维护者先在 Dashboard 添加该变量；不要把它加入部署用 `wrangler.jsonc` 的 `vars`。新增必需 Secret 时，更新 `secrets.required` 并先在 Dashboard 添加 Secret，否则自动构建会失败。

## 通用 Webhook 邮件转发

发送方只需向自己的 Webhook 地址发送 POST 请求。正文由发送方自行决定，不要求 `sender`、`message` 等固定字段，也无需为新的 JSON 格式修改代码。

Webhook 地址格式：

```text
https://<你的 Worker 域名>/webhook
```

Webhook 与 `/send` 共用 `API_KEY`，通过 `Authorization: Bearer <API_KEY>` 鉴权，不再使用 URL 路径令牌。

支持 UTF-8 文本请求正文。有效 JSON 会在邮件中缩进格式化显示；其他正文按原始文本转发。可使用 `application/json`、`text/plain` 或 `application/x-www-form-urlencoded` 等有效的 `Content-Type`；未提供时按纯文本处理。请求正文上限为 32 KB。

JSON 示例：

```bash
curl -X POST 'https://<你的 Worker 域名>/webhook' \
  -H 'Authorization: Bearer <API_KEY>' \
  -H 'Content-Type: application/json' \
  -d '{"event":"验证码通知","code":"123456","source":"my-service"}'
```

普通文本示例：

```bash
curl -X POST 'https://<你的 Worker 域名>/webhook' \
  -H 'Authorization: Bearer <API_KEY>' \
  -H 'Content-Type: text/plain; charset=utf-8' \
  --data-binary '服务已完成处理。任务编号：A-1024'
```

邮件主题固定为“Webhook 通知”，正文包含请求类型和消息内容。收件地址通过环境变量 `WEBHOOK_TO` 配置，不会从请求正文中读取；发送方也不能修改发件人或邮件头。若 Key 泄露，请立即在 Cloudflare 中轮换 `API_KEY`。

## 发送邮件 API

`POST /send` 需要 `Authorization: Bearer <API_KEY>` 和 `Content-Type: application/json`。请求正文示例：

```json
{
  "to": "recipient@example.com",
  "subject": "来自 Cloudflare 的邮件",
  "text": "纯文本正文",
  "html": "<h1>HTML 正文</h1>",
  "replyTo": "support@example.com"
}
```

`to` 和 `subject` 必填；`text`、`html` 至少填写一项；`replyTo` 可选。每种正文最长 1,000,000 个字符。发件地址固定由服务器端 `FROM_EMAIL` 配置，客户端不能传入 `from`。

如果返回 `E_RECIPIENT_PLAN_RESTRICTED`，表示当前 Cloudflare Workers Free 计划只能发送到已验证的目标邮箱，不是 API 请求格式错误。到 Cloudflare 控制台 **Compute → Email Service → Email Routing → Destination Addresses** 添加并验证收件地址后重试；或者升级到 Workers Paid 计划，允许发送到任意收件人（受计划额度与服务限制约束）。代码不能绕过该账户计划限制。

## 入站邮件转发

在域名的 Email Routing 中添加转发规则，将入站邮件交给此 Worker。配置已验证的 `FORWARD_TO` 后，Worker 会将邮件转发到该地址，并添加 `X-Original-Recipient` 标头。`noreply@…` 地址不会接受入站邮件；未设置 `FORWARD_TO` 时，邮件会被拒收。

## 在线测试与密钥安全

直接访问 `https://<你的 Worker 域名>/<API_KEY>` 可打开说明页并预填在线测试框；也可访问 `/apikey` 后手动填写 Key。路径中的 Key 必须是单个 URL 路径段（例如由 `openssl rand -hex 32` 生成的十六进制字符串）。页面读取后会把地址栏改回 `/apikey`，并设置禁止发送 Referrer；但原始请求路径仍可能保存在浏览器历史、Cloudflare/代理/服务器日志或链接记录中。仅建议在自己的环境临时使用，不要把含 Key 的链接分享给他人。测试器只向当前服务同源发送请求，Key 放在 `Authorization` 请求头中；该路径只用于预填页面，不代替 `/send` 和 `/webhook` 的 Bearer 鉴权。

## 检查与部署

```bash
yarn test
yarn typecheck
```

`wrangler.jsonc` 默认将 Worker 运行在 `<名称>.<账户子域>.workers.dev`。如需自定义域名，请在 Cloudflare 控制台的 Worker 域和路由设置中添加。生产部署请按 Cloudflare Workers 的配置流程操作；本仓库推送代码本身不包含手动部署命令。
