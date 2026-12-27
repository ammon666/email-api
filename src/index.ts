import documentation from "./docs.html";
import { constantTimeEqual } from "./auth";
import { handleInbound } from "./handlers/inbound";
import { handleSend } from "./handlers/send";
import { handleWebhook } from "./handlers/webhook";
import { error, html, json, methodNotAllowed, preflight } from "./http";

export default {
    async fetch(request, env): Promise<Response> {
        const { origin, pathname } = new URL(request.url);
        const { method } = request;

        if (method === "OPTIONS") {
            return preflight();
        }

        switch (pathname) {
            case "/":
            case "/health":
                return method === "GET"
                    ? json({ success: true, status: "ok" })
                    : methodNotAllowed("GET");

            case "/apikey":
                return method === "GET" || method === "HEAD"
                    ? html(documentation.replaceAll("{{BASE_URL}}", origin))
                    : methodNotAllowed("GET, HEAD");

            case "/send":
                return method === "POST"
                    ? handleSend(request, env)
                    : methodNotAllowed("POST");

            default:
                if (pathname === "/webhook" || pathname === "/webhook/") {
                    return method === "POST"
                        ? handleWebhook(request, env)
                        : methodNotAllowed("POST");
                }

                if (method === "GET" || method === "HEAD") {
                    const pathKey = getSinglePathKey(pathname);
                    if (pathKey && env.API_KEY && constantTimeEqual(pathKey, env.API_KEY)) {
                        return html(documentation.replaceAll("{{BASE_URL}}", origin));
                    }
                }

                return error("未找到请求的接口", 404);
        }
    },

    async email(message, env): Promise<void> {
        await handleInbound(message, env);
    },
} satisfies ExportedHandler<Env>;

function getSinglePathKey(pathname: string): string | undefined {
    if (
        pathname === "/" ||
        pathname === "/apikey" ||
        pathname.endsWith("/") ||
        pathname.slice(1).includes("/")
    ) {
        return undefined;
    }

    let key: string;
    try {
        key = decodeURIComponent(pathname.slice(1));
    } catch {
        return undefined;
    }

    if (!key || /[\/\\\u0000-\u001f\u007f]/.test(key)) {
        return undefined;
    }
    return key;
}
