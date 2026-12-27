import documentation from "./docs.html";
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

                return error("未找到请求的接口", 404);
        }
    },

    async email(message, env): Promise<void> {
        await handleInbound(message, env);
    },
} satisfies ExportedHandler<Env>;
