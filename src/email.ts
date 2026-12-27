/**
 * Send an email using the Worker's shared sender configuration.
 * Both the public send endpoint and Webhook forwarding must use this helper so
 * FROM_EMAIL, FROM_NAME, and the EMAIL binding stay consistent.
 */
export interface OutgoingEmail {
    to: string;
    subject: string;
    text?: string;
    html?: string;
    replyTo?: string;
}

export function sendConfiguredEmail(
    env: Env,
    message: OutgoingEmail,
): Promise<{ messageId: string }> {
    return env.EMAIL.send({
        ...message,
        from: {
            email: env.FROM_EMAIL,
            name: env.FROM_NAME,
        },
    });
}
