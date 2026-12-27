# Cloudflare 邮件 API

一个运行在 Cloudflare Workers 上的邮件 API，可通过 Cloudflare Email Service 发送邮件，也可将 Email Routing 收到的邮件转发。根路径 `/` 提供中文接口说明。

## 接口

| 方法 | 路径 | 鉴权 | 用途 |
| --- | --- | --- | --- |
| `GET` | `/` | 无 | 查看中文接口说明 |
| `GET` | `/health` | 无 | 检查服务状态 |
| `POST` | `/send` | `Bearer API_KEY` | 发送文本和/或 HTML 邮件 |
| `POST` | `/webhook/<令牌>` | URL 中的独立令牌 | 将任意文本或 JSON 请求正文转发到邮箱 |

入站邮件由 Worker 的 `email` 处理器接收，详见[入站邮件转发](#入站邮件转发)。

## 项目结构

```text
src/
├── index.ts             # Worker 入口和路由
├── handlers/
│   ├── send.ts          # POST /send
│   ├── webhook.ts       # 通用 Webhook 邮件转发
│   └── inbound.ts       # Email Routing 入站转发
├── auth.ts              # 常量时间令牌比较
├── validation.ts        # 邮件请求校验
├── http.ts              # JSON、HTML、CORS 响应工具
├── docs.html            # 根路径中文接口说明
└── env.d.ts             # 可选环境变量声明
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

复制 `.dev.vars.example` 为 `.dev.vars`，并替换其中的 `API_KEY` 和 `WEBHOOK_TOKEN`。`FROM_EMAIL`、`FROM_NAME`、`FORWARD_TO`、`WEBHOOK_TO` 是普通变量，示例值在 `wrangler.jsonc` 的 `vars` 中；本地需要时可修改这些值。Webhook 功能要求设置非空的 `WEBHOOK_TO`。不要把 `.dev.vars` 提交到代码仓库。

## 环境变量

| 类别 | 名称 | 类型 | 必需性 | 说明 |
| --- | --- | --- | --- | --- |
| 项目必需 | `API_KEY` | Secret | `/send` 必需 | `/send` 使用的 Bearer 令牌 |
| Send 相关 | `FROM_EMAIL` | 普通变量 | 发送邮件必需 | 发件地址，必须符合 Email Service 的允许设置 |
| Send 相关 | `FROM_NAME` | 普通变量 | 建议设置 | 发件人显示名称 |
| Send 相关 | `FORWARD_TO` | 普通变量 | 可选 | Email Routing 的已验证入站邮件转发地址 |
| Webhook 相关 | `WEBHOOK_TOKEN` | Secret | 使用 Webhook 时必需 | 独立的 Webhook URL 令牌，不要与 `API_KEY` 共用 |
| Webhook 相关 | `WEBHOOK_TO` | 普通变量 | 使用 Webhook 时必需 | 必须由 Cloudflare Variables 配置的收件地址；缺失或空白时请求返回 503，不会使用默认邮箱 |

生成随机令牌：

```bash
openssl rand -hex 32
```

Cloudflare 一键部署（Wrangler）时，会把 `wrangler.jsonc` 的 `vars` 普通变量和 `.dev.vars.example` 中的 Secret 展示为配置项，首次部署时填写的值会带入 Worker。部署后可在 Worker 的 **Settings → Variables and Secrets** 管理：`FROM_EMAIL`、`FROM_NAME`、`FORWARD_TO`、`WEBHOOK_TO` 放在 Variables；只有 `API_KEY`、`WEBHOOK_TOKEN` 放在 Secrets。发件邮箱必须来自已启用 Cloudflare Email Service 的域名。

首次一键部署时请在变量表单填写 `WEBHOOK_TO`；仓库模板中该项留空，不提供默认收件地址。运行 Webhook 时如果 `WEBHOOK_TO` 未设置或只有空白字符，会返回 HTTP 503 配置错误，不发送邮件。后续代码部署以 Cloudflare 中保存的值为准：`wrangler.jsonc` 已启用 `keep_vars: true`，Wrangler 部署会保留 Dashboard 中配置的普通变量；Worker Secrets 也不会因普通部署而删除（除非显式执行删除操作）。因此，已有环境不要为了更新值去改仓库里的示例值，应在 Dashboard 修改真实值。

如果后续代码新增了必需的普通变量，请在 `wrangler.jsonc` 的 `vars` 声明它，并为已有 Worker 在 Dashboard 添加并设置该变量；如果新增必需 Secret，除了更新 `.dev.vars.example` 和 `secrets.required`，还要在已有 Worker 的 Dashboard 添加 Secret。`secrets.required` 只检查 Secret 是否已存在，不会自动创建；缺少时部署会报错，不会用空值覆盖旧配置。

## 通用 Webhook 邮件转发

发送方只需向自己的 Webhook 地址发送 POST 请求。正文由发送方自行决定，不要求 `sender`、`message` 等固定字段，也无需为新的 JSON 格式修改代码。

Webhook 地址格式：

```text
https://<你的 Worker 域名>/webhook/<WEBHOOK_TOKEN>
```

支持 UTF-8 文本请求正文。有效 JSON 会在邮件中缩进格式化显示；其他正文按原始文本转发。可使用 `application/json`、`text/plain` 或 `application/x-www-form-urlencoded` 等有效的 `Content-Type`；未提供时按纯文本处理。请求正文上限为 32 KB。

JSON 示例：

```bash
curl -X POST 'https://<你的 Worker 域名>/webhook/<WEBHOOK_TOKEN>' \
  -H 'Content-Type: application/json' \
  -d '{"event":"验证码通知","code":"123456","source":"my-service"}'
```

普通文本示例：

```bash
curl -X POST 'https://<你的 Worker 域名>/webhook/<WEBHOOK_TOKEN>' \
  -H 'Content-Type: text/plain; charset=utf-8' \
  --data-binary '服务已完成处理。任务编号：A-1024'
```

邮件主题固定为“Webhook 通知”，正文包含请求类型和消息内容。收件地址通过环境变量 `WEBHOOK_TO` 配置，不会从请求正文中读取；发送方也不能修改发件人或邮件头。令牌是 URL 中的 Bearer 凭据，请勿公开或写入日志；若泄露，请立即更换 `WEBHOOK_TOKEN`。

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

## 检查与部署

```bash
yarn typecheck
```

`wrangler.jsonc` 默认将 Worker 运行在 `<名称>.<账户子域>.workers.dev`。如需自定义域名，请在 Cloudflare 控制台的 Worker 域和路由设置中添加。生产部署请按 Cloudflare Workers 的配置流程操作；本仓库推送代码本身不包含手动部署命令。
