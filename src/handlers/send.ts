import { isAuthorized } from "../auth";
import { sendConfiguredEmail } from "../email";
import { error, json } from "../http";
import { validateSendEmail } from "../validation";

interface EmailError extends Error {
    code?: string;
}

const LIMIT_ERRORS = new Set(["E_RATE_LIMIT_EXCEEDED", "E_DAILY_LIMIT_EXCEEDED"]);

const REJECTED_ERRORS = new Set([
    "E_VALIDATION_ERROR",
    "E_FIELD_MISSING",
    "E_RECIPIENT_NOT_ALLOWED",
    "E_SENDER_NOT_VERIFIED",
    "E_SENDER_DOMAIN_NOT_AVAILABLE",
]);

export async function handleSend(request: Request, env: Env): Promise<Response> {
    if (!env.API_KEY || !env.FROM_EMAIL || !env.FROM_NAME) {
        console.error("Worker is missing API_KEY, FROM_EMAIL, or FROM_NAME");
        return error("服务尚未完成配置", 500);
    }

    if (!(await isAuthorized(request, env.API_KEY))) {
        return error("未授权，请检查 API_KEY", 401);
    }

    if (!request.headers.get("content-type")?.includes("application/json")) {
        return error("Content-Type 必须为 application/json", 415);
    }

    let body: unknown;

    try {
        body = await request.json();
    } catch {
        return error("请求正文不是有效的 JSON", 400);
    }

    const result = validateSendEmail(body);

    if (!result.ok) {
        return error(result.error, 422);
    }

    try {
        const sent = await sendConfiguredEmail(env, result.value);

        return json({
            success: true,
            message: "邮件发送成功",
            messageId: sent.messageId,
        });
    } catch (err) {
        const { code, message } = err as EmailError;

        console.error("Email sending failed", { code, message });

        if (code && LIMIT_ERRORS.has(code)) {
            return error("邮件发送频率或每日额度已达上限", 429);
        }

        if (code === "E_RECIPIENT_PLAN_RESTRICTED") {
            return error(
                "当前 Cloudflare Workers Free 计划只能发送到已验证的目标邮箱。请在 Email Service 中验证收件地址，或升级到 Workers Paid 计划后再发送",
                403,
                { code },
            );
        }

        if (code && REJECTED_ERRORS.has(code)) {
            return error("邮件服务拒绝了该邮件，请检查发件人、收件人或域名配置", 400, { code });
        }

        return error("邮件发送失败", 500, { code });
    }
}
