import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { KinopoiskClient, type FetchLike } from "./kinopoisk.js";
import { buildServer } from "./server.js";

export interface Env {
  /** Kinopoisk Unofficial API key. Set with: npx wrangler secret put KINOPOISK_API_KEY */
  KINOPOISK_API_KEY: string;
  /** Long random string that guards the endpoint. Set with: npx wrangler secret put MCP_PATH_SECRET */
  MCP_PATH_SECRET: string;
}

const MIN_SECRET_LENGTH = 24;

/** Constant-time string comparison (hash both, then compare digests byte by byte). */
async function safeEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const va = new Uint8Array(ha);
  const vb = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < va.length; i++) diff |= va[i]! ^ vb[i]!;
  return diff === 0;
}

/**
 * Accepts either /mcp/<secret> (for Claude custom connectors, which take a plain URL)
 * or /mcp with "Authorization: Bearer <secret>" (for other MCP clients).
 */
async function isAuthorized(request: Request, url: URL, secret: string): Promise<boolean> {
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts[0] !== "mcp") return false;
  if (parts.length === 2) return safeEqual(decodeURIComponent(parts[1]!), secret);
  if (parts.length === 1) {
    const auth = request.headers.get("Authorization") ?? "";
    const m = auth.match(/^Bearer\s+(.+)$/i);
    return m ? safeEqual(m[1]!.trim(), secret) : false;
  }
  return false;
}

const notFound = () => new Response("Not found", { status: 404 });

export function createHandler(fetchImpl?: FetchLike) {
  return async function handle(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/" || url.pathname === "/health") {
      return new Response("ok", { status: 200 });
    }

    // Fail closed: without a strong secret the MCP endpoint stays off.
    if (!env.MCP_PATH_SECRET || env.MCP_PATH_SECRET.length < MIN_SECRET_LENGTH) {
      return new Response("Server is not configured: set MCP_PATH_SECRET (24+ characters).", { status: 503 });
    }
    // Wrong or missing secret looks the same as an unknown path.
    if (!(await isAuthorized(request, url, env.MCP_PATH_SECRET))) return notFound();

    if (!env.KINOPOISK_API_KEY) {
      return new Response("Server is not configured: set KINOPOISK_API_KEY.", { status: 503 });
    }

    // Stateless Streamable HTTP: a fresh server and transport per request, JSON responses.
    const client = new KinopoiskClient(env.KINOPOISK_API_KEY, fetchImpl);
    const server = buildServer(client);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    try {
      return await transport.handleRequest(request);
    } finally {
      // JSON mode has already produced the full body, so closing here is safe.
      void transport.close();
      void server.close();
    }
  };
}

const handle = createHandler();

export default {
  fetch: (request: Request, env: Env) => handle(request, env),
} satisfies ExportedHandler<Env>;
