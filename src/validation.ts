const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const MAX_SUBJECT_LENGTH = 998;
const MAX_BODY_LENGTH = 1_000_000;

export interface SendEmailInput {
    to: string;
    subject: string;
    text?: string;
    html?: string;
    replyTo?: string;
}

export type ValidationResult =
    | { ok: true; value: SendEmailInput }
    | { ok: false; error: string };

function isEmail(value: unknown): value is string {
    return typeof value === "string" && EMAIL_PATTERN.test(value);
}

function nonEmptyString(value: unknown): string | undefined {
    return typeof value === "string" && value.length > 0 ? value : undefined;
}

export function validateSendEmail(body: unknown): ValidationResult {
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
        return { ok: false, error: "请求正文必须是 JSON 对象" };
    }

    const { to, subject, text, html, replyTo } = body as Record<string, unknown>;

    if (!isEmail(to)) {
        return { ok: false, error: "请提供有效的收件人邮箱地址" };
    }

    if (
        typeof subject !== "string" ||
        subject.trim().length === 0 ||
        subject.length > MAX_SUBJECT_LENGTH
    ) {
        return { ok: false, error: "请提供有效的邮件主题" };
    }

    const textBody = nonEmptyString(text);
    const htmlBody = nonEmptyString(html);

    if (!textBody && !htmlBody) {
        return { ok: false, error: "text 和 html 至少需要提供一项" };
    }

    if (
        (textBody?.length ?? 0) > MAX_BODY_LENGTH ||
        (htmlBody?.length ?? 0) > MAX_BODY_LENGTH
    ) {
        return { ok: false, error: "邮件正文过长" };
    }

    if (replyTo !== undefined && !isEmail(replyTo)) {
        return { ok: false, error: "replyTo 必须是有效的邮箱地址" };
    }

    return {
        ok: true,
        value: { to, subject, text: textBody, html: htmlBody, replyTo },
    };
}
