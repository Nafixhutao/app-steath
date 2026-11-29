import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { IncomingHttpHeaders } from "node:http";
import type { components } from "../../contracts/generated/agent";

/**
 * The one fake Node Agent for the API tests.
 *
 * Every test used to build its own `http.createServer`, repeat the bearer-token
 * check, read the request body by hand, write fifteen `404` branches, and decode
 * ids out of `url.pathname`. The contract lives in
 * `contracts/agent.openapi.yaml`, so the fake dispatches by method and route and
 * lets each test register only the behaviour it cares about. Unknown routes,
 * authentication, body parsing, and request recording are owned here.
 *
 * Route patterns use `:name` segments (`/v1/builds/:buildId/logs`); the decoded
 * values arrive in `params`.
 */

/** A response body named by the Agent contract, e.g. `AgentSchema<"Build">`. */
export type AgentSchema<Name extends keyof components["schemas"]> = components["schemas"][Name];

export type FakeAgentReply<T = unknown> = {
  status?: number;
  /** Serialized as JSON. Ignored when `text` is set. */
  body?: T;
  /** Raw response body, for NDJSON streams. */
  text?: string;
  contentType?: string;
};

export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export type FakeAgentRequest = {
  method: string;
  path: string;
  /** The full request URL, including the query string. */
  url: URL;
  params: Record<string, string>;
  query: URLSearchParams;
  /** A parsed JSON object; binary and array bodies stay in `rawBody`. */
  body: Record<string, JsonValue> | undefined;
  rawBody: string;
  headers: IncomingHttpHeaders;
};

export type FakeAgentHandler<T = unknown> = (
  request: FakeAgentRequest,
) => FakeAgentReply<T> | Promise<FakeAgentReply<T>>;

type Route = {
  method: string;
  segments: string[];
  handler: FakeAgentHandler;
};

export type FakeAgentOptions = {
  /** Bearer token every request must carry. Defaults to `process.env.AGENT_TOKEN`. */
  token?: string;
  /** Set false for a test that does not exercise authentication. Defaults to true. */
  authenticate?: boolean;
};

const UNAUTHORIZED: FakeAgentReply = { status: 401, body: { error: "unauthorized" } };
const NOT_FOUND: FakeAgentReply = { status: 404, body: { error: "not_found" } };

function splitPath(path: string): string[] {
  return path.split("/").filter(Boolean);
}

function matches(route: Route, segments: string[]): Record<string, string> | null {
  if (route.segments.length !== segments.length) return null;

  const params: Record<string, string> = {};
  for (let index = 0; index < route.segments.length; index += 1) {
    const expected = route.segments[index];
    const actual = decodeURIComponent(segments[index]);

    if (expected.startsWith(":")) {
      params[expected.slice(1)] = actual;
    } else if (expected !== actual) {
      return null;
    }
  }
  return params;
}

export async function readRequestBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export class FakeAgent {
  readonly requests: Array<{
    method: string;
    path: string;
    url: URL;
    params: Record<string, string>;
    query: URLSearchParams;
    body: unknown;
    rawBody: string;
    headers: IncomingHttpHeaders;
  }> = [];
  baseUrl = "";
  server: Server;

  private readonly routes: Route[] = [];
  private fallbackHandler: FakeAgentHandler | null = null;
  private readonly options: FakeAgentOptions;

  constructor(options: FakeAgentOptions = {}) {
    this.options = options;
    this.server = createServer((request, response) => {
      void this.dispatch(request)
        .then((reply) => {
          const status = reply.status ?? 200;
          const contentType = reply.contentType ?? "application/json";
          const payload =
            reply.text !== undefined
              ? reply.text
              : reply.body === undefined
                ? ""
                : JSON.stringify(reply.body);

          response.writeHead(status, { "content-type": contentType });
          response.end(payload);
        })
        .catch((error: unknown) => {
          response.writeHead(500, { "content-type": "application/json" });
          response.end(
            JSON.stringify({
              error: "fake_agent_error",
              message: error instanceof Error ? error.message : String(error),
            }),
          );
        });
    });
  }

  get(path: string, handler: FakeAgentHandler): this {
    return this.route("GET", path, handler);
  }

  post(path: string, handler: FakeAgentHandler): this {
    return this.route("POST", path, handler);
  }

  put(path: string, handler: FakeAgentHandler): this {
    return this.route("PUT", path, handler);
  }

  delete(path: string, handler: FakeAgentHandler): this {
    return this.route("DELETE", path, handler);
  }

  route(method: string, path: string, handler: FakeAgentHandler): this {
    this.routes.push({ method, segments: splitPath(path), handler });
    return this;
  }

  /** Answers requests no registered route matched. */
  fallback(handler: FakeAgentHandler): this {
    this.fallbackHandler = handler;
    return this;
  }

  reset(): void {
    this.requests.length = 0;
  }

  async start(): Promise<this> {
    await new Promise<void>((resolve) => {
      this.server.listen(0, "127.0.0.1", resolve);
    });
    const address = this.server.address() as AddressInfo;
    this.baseUrl = `http://127.0.0.1:${address.port}`;
    return this;
  }

  async stop(): Promise<void> {
    if (!this.server.listening) return;
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private async dispatch(request: IncomingMessage): Promise<FakeAgentReply> {
    const url = new URL(request.url ?? "/", "http://agent.test");
    const method = request.method ?? "GET";
    const rawBody = await readRequestBody(request);

    if (this.options.authenticate !== false) {
      const token = this.options.token ?? process.env.AGENT_TOKEN ?? "";
      if (request.headers.authorization !== `Bearer ${token}`) {
        return UNAUTHORIZED;
      }
    }

    let body: Record<string, JsonValue> | undefined;
    if (rawBody) {
      try {
        const parsed: unknown = JSON.parse(rawBody);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          body = parsed as Record<string, JsonValue>;
        }
      } catch {
        // A Restore artifact is a binary stream, not JSON.
      }
    }

    const segments = splitPath(url.pathname);
    const matched = this.routes.find(
      (route) => route.method === method && matches(route, segments),
    );
    const params = matched ? (matches(matched, segments) ?? {}) : {};

    const forwarded: FakeAgentRequest = {
      method,
      path: url.pathname,
      url,
      params,
      query: url.searchParams,
      body,
      rawBody,
      headers: request.headers,
    };

    if (matched) {
      this.requests.push(forwarded);
      return matched.handler(forwarded);
    }

    // A health check is the one endpoint every worker path probes; answering it
    // here keeps five identical handlers out of the tests.
    if (method === "GET" && url.pathname === "/v1/health") {
      this.requests.push(forwarded);
      return { status: 200, body: { status: "ok" } };
    }

    if (this.fallbackHandler) {
      this.requests.push(forwarded);
      return this.fallbackHandler(forwarded);
    }

    return NOT_FOUND;
  }
}
