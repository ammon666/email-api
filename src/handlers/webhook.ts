import { constantTimeEqual } from "../auth";
import { sendConfiguredEmail } from "../email";
import { error, json } from "../http";

const MAX_BODY_BYTES = 32 * 1024;
const MAX_CONTENT_TYPE_LENGTH = 200;

interface ReadBodyResult {
    ok: true;
    text: string;
}

interface ReadBodyError {
    ok: false;
    status: number;
    message: string;
}

function parseMediaType(header: string | null): string | undefined | null {
    if (header === null || header.trim() === "") return undefined;
    if (header.length > MAX_CONTENT_TYPE_LENGTH) return null;

    const mediaType = header.split(";", 1)[0].trim().toLowerCase();
    if (!/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(mediaType)) {
        return null;
    }
    const charset = /(?:^|;)\s*charset\s*=\s*"?([^;"\s]+)"?/i.exec(header)?.[1];
    if (charset && !["utf-8", "utf8"].includes(charset.toLowerCase())) {
        return null;
    }
    return mediaType;
}

async function readBoundedText(request: Request): Promise<ReadBodyResult | ReadBodyError> {
    const reader = request.body?.getReader();
    if (!reader) return { ok: true, text: "" };

    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            totalBytes += value.byteLength;
            if (totalBytes > MAX_BODY_BYTES) {
                try {
                    await reader.cancel();
                } catch {
                    // 超限时取消剩余请求流；即使取消失败，仍返回大小限制错误。
                }
                return {
                    ok: false,
                    status: 413,
                    message: "请求内容超过 32 KB 限制",
                };
            }
            chunks.push(value);
        }
    } catch {
        return { ok: false, status: 400, message: "无法读取请求内容" };
    } finally {
        reader.releaseLock();
    }

    const bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
    }

    try {
        return { ok: true, text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
    } catch {
        return { ok: false, status: 400, message: "请求内容必须是有效的 UTF-8 文本" };
    }
}

function formatBody(rawText: string): { content: string; format: string } {
    try {
        return { content: JSON.stringify(JSON.parse(rawText), null, 2), format: "JSON（已格式化）" };
    } catch {
        return { content: rawText, format: "原始文本" };
    }
}

export async function handleWebhook(
    request: Request,
    env: Env,
    providedToken: string,
): Promise<Response> {
    if (!env.WEBHOOK_TOKEN || !env.FROM_EMAIL || !env.FROM_NAME) {
        return error("Webhook 尚未配置发件地址、发件人名称或授权令牌", 503);
    }

    if (!providedToken || !constantTimeEqual(providedToken, env.WEBHOOK_TOKEN)) {
        return error("Webhook 授权失败", 401);
    }

    const recipient = env.WEBHOOK_TO?.trim();
    if (!recipient) {
        return error(
            "Webhook 收件地址未配置，请在 Cloudflare Variables 中设置 WEBHOOK_TO",
            503,
        );
    }

    const mediaType = parseMediaType(request.headers.get("content-type"));
    if (mediaType === null) {
        return error("Content-Type 格式无效", 415);
    }

    const rawLength = request.headers.get("content-length");
    if (rawLength !== null) {
        if (!/^\d+$/.test(rawLength)) {
            return error("Content-Length 格式无效", 400);
        }
        if (Number(rawLength) > MAX_BODY_BYTES) {
            return error("请求内容超过 32 KB 限制", 413);
        }
    }

    const body = await readBoundedText(request);
    if (!body.ok) return error(body.message, body.status);
    if (body.text.trim().length === 0) {
        return error("请求内容不能为空", 422);
    }

    const formatted = formatBody(body.text);
    const contentType = mediaType ?? "未提供（按纯文本处理）";
    const emailText = [
        "收到一条 Webhook 消息",
        `内容类型：${contentType}`,
        `正文格式：${formatted.format}`,
        "",
        "----- 消息正文开始 -----",
        formatted.content,
        "----- 消息正文结束 -----",
    ].join("\n");
    try {
        const sent = await sendConfiguredEmail(env, {
            to: recipient,
            subject: "Webhook 通知",
            text: emailText,
        });

        return json({
            success: true,
            message: "Webhook 消息已转发",
            messageId: sent.messageId,
        });
    } catch (err) {
        const code = (err as { code?: unknown })?.code;
        const safeCode = typeof code === "string" ? code : undefined;
        console.error("Webhook 邮件转发失败", { code: safeCode });

        if (
            safeCode === "E_RATE_LIMIT_EXCEEDED" ||
            safeCode === "E_DAILY_LIMIT_EXCEEDED"
        ) {
            return error("邮件发送频率或每日额度已达上限", 429);
        }

        return error("Webhook 邮件转发失败", 502);
    }
}
