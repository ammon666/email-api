// Runtime variables are intentionally omitted from wrangler.jsonc so Cloudflare Dashboard
// remains their sole source of truth. Keep these names in sync with the Worker code.
interface Env {
    API_KEY: string;
    FROM_EMAIL: string;
    FROM_NAME: string;
    FORWARD_TO?: string;
    WEBHOOK_TO?: string;
}
