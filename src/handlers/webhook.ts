import { constantTimeEqual } from "../auth";
import { error, json } from "../http";

const MAX_BODY_BYTES = 32_768;
const MAX_SENDER_LENGTH = 200;
const MAX_MESSAGE_LENGTH = 20_000;
const MAX_TIMESTAMP_LENGTH = 100;
const MAX_REMARK_LENGTH = 2_000;

interface SmsWebhookPayload {
    sender: string;
    message: string;
    timestamp?: string | number;
    remark?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function boundedString(
    value: unknown,
    maxLength: number,
    allowEmpty = false,
): value is string {
    return (
        typeof value === "string" &&
        value.length <= maxLength &&
        (allowEmpty || value.trim().length > 0)
    );
}

function validatePayload(value: unknown): SmsWebhookPayload | undefined {
    if (!isRecord(value)) return undefined;

    const { sender, message, timestamp, remark } = value;
    if (!boundedString(sender, MAX_SENDER_LENGTH)) return undefined;
    if (!boundedString(message, MAX_MESSAGE_LENGTH)) return undefined;

    let normalizedTimestamp: string | number | undefined;
    if (timestamp !== undefined) {
        if (typeof timestamp === "string") {
            if (!boundedString(timestamp, MAX_TIMESTAMP_LENGTH, true)) return undefined;
            normalizedTimestamp = timestamp;
        } else if (typeof timestamp === "number" && Number.isFinite(timestamp)) {
            normalizedTimestamp = timestamp;
        } else {
            return undefined;
        }
    }

    let normalizedRemark: string | undefined;
    if (remark !== undefined) {
        if (!boundedString(remark, MAX_REMARK_LENGTH, true)) return undefined;
        normalizedRemark = remark;
    }

    return { sender, message, timestamp: normalizedTimestamp, remark: normalizedRemark };
}

function buildEmail(payload: SmsWebhookPayload): { subject: string; text: string } {
    const safeSender = payload.sender.replace(/[\u0000-\u001f\u007f]/g, " ");
    const subject = `短信通知：${safeSender}`.slice(0, 998);
    const lines = [
        "收到一条短信通知",
        `发送者：${payload.sender}`,
        ...(payload.timestamp !== undefined ? [`时间：${payload.timestamp}`] : []),
        ...(payload.remark ? [`备注：${payload.remark}`] : []),
        "",
        "短信内容：",
        payload.message,
    ];
    return { subject, text: lines.join("\n") };
}

export async function handleWebhook(
    request: Request,
    env: Env,
    providedToken: string,
): Promise<Response> {
    if (!env.WEBHOOK_TOKEN || !env.WEBHOOK_TO || !env.FROM_EMAIL) {
        return error("Webhook is not configured", 503);
    }

    if (!providedToken || !constantTimeEqual(providedToken, env.WEBHOOK_TOKEN)) {
        return error("Unauthorized", 401);
    }

    if (!request.headers.get("content-type")?.includes("application/json")) {
        return error("Content-Type must be application/json", 415);
    }

    const contentLength = Number(request.headers.get("content-length"));
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
        return error("Request body is too large", 413);
    }

    let rawBody: string;
    try {
        rawBody = await request.text();
    } catch {
        return error("Unable to read request body", 400);
    }

    if (new TextEncoder().encode(rawBody).byteLength > MAX_BODY_BYTES) {
        return error("Request body is too large", 413);
    }

    let body: unknown;
    try {
        body = JSON.parse(rawBody);
    } catch {
        return error("Invalid JSON body", 400);
    }

    const payload = validatePayload(body);
    if (!payload) {
        return error(
            "Expected sender and message strings; timestamp must be a string or number and remark must be a string",
            422,
        );
    }

    const email = buildEmail(payload);
    try {
        const sent = await env.EMAIL.send({
            from: { email: env.FROM_EMAIL, name: env.FROM_NAME },
            to: env.WEBHOOK_TO,
            subject: email.subject,
            text: email.text,
        });

        return json({
            success: true,
            message: "Webhook accepted and email sent",
            messageId: sent.messageId,
        });
    } catch (err) {
        const code = (err as { code?: unknown })?.code;
        const safeCode = typeof code === "string" ? code : undefined;
        console.error("Webhook email delivery failed", { code: safeCode });

        if (
            safeCode === "E_RATE_LIMIT_EXCEEDED" ||
            safeCode === "E_DAILY_LIMIT_EXCEEDED"
        ) {
            return error("Email sending limit exceeded", 429);
        }

        return error("Failed to send webhook email", 502);
    }
}
