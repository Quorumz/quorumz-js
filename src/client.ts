import {
  APIError,
  DOCS_URL,
  KEYS_URL,
  NotFoundError,
  PaymentRequiredError,
  QuorumzError,
  RateLimitError,
} from "./errors.js";
import type { AlphaPage, Article, Catalog, NewsPage, Quorum, QuorumPage } from "./types.js";
import { VERSION } from "./version.js";

export const DEFAULT_BASE_URL = "https://api.quorumz.com";
export const API_KEY_ENV = "QUORUMZ_API_KEY";
export const BASE_URL_ENV = "QUORUMZ_BASE_URL";
const DEFAULT_TIMEOUT_MS = 30_000;

const X402_NOTE =
  "Or pay per call in USDC (Base, Polygon or Arbitrum) with x402 over plain HTTP, with no account; " +
  `this package does not sign x402 payments, see ${DOCS_URL}.`;

export interface QuorumzClientOptions {
  /**
   * Your API key (`qz_pk_live_...`). Defaults to the `QUORUMZ_API_KEY`
   * environment variable. Get one at https://sense.quorumz.com/agents/keys.
   */
  apiKey?: string;
  /** Defaults to the `QUORUMZ_BASE_URL` environment variable, else https://api.quorumz.com. */
  baseUrl?: string;
  /** A `fetch` to use instead of the global one, e.g. behind a proxy or in tests. */
  fetch?: typeof globalThis.fetch;
  /** Milliseconds per request, including reading the body. Default 30000. */
  timeoutMs?: number;
}

export interface RequestOptions {
  /** Aborts the request, e.g. the `abortSignal` the AI SDK passes to a tool. */
  signal?: AbortSignal | undefined;
}

export interface QuorumsOptions {
  /** ISO 3166-1 alpha-2 code, e.g. `"LB"`. Omit for the whole world. */
  country?: string | undefined;
  /** Quorums per page: 1 by default, at most 50. $0.01 each. */
  limit?: number | undefined;
  /** The `next_cursor` of the previous page, for older results. */
  cursor?: string | undefined;
}

export interface AlphaEventsOptions {
  /** `"alpha"` (the default): signals ahead of the wider press, $0.02 per event. */
  stream?: "alpha" | undefined;
  country?: string | undefined;
  /** A geohash of precision 3, 4 or 5, e.g. `"sv8s"`. Alpha only. */
  cell?: string | undefined;
  /** Events per page: 1 by default, at most 50. */
  limit?: number | undefined;
  cursor?: string | undefined;
}

export interface NewsEventsOptions {
  /** `"news"`: news articles with their quorums, $0.005 per event. */
  stream: "news";
  country?: string | undefined;
  cell?: undefined;
  limit?: number | undefined;
  cursor?: string | undefined;
}

export type EventsOptions = AlphaEventsOptions | NewsEventsOptions;

type Params = Record<string, string | number | undefined>;

/**
 * Client for the Sense by Quorumz agent API (https://api.quorumz.com/api/agent/v1).
 *
 * Paid routes need an API key. Without one, a call that would return results
 * throws {@link PaymentRequiredError}; an empty page is free.
 */
export class QuorumzClient {
  readonly baseUrl: string;
  readonly timeoutMs: number;
  // Private, so the key never shows up when the client is logged.
  readonly #apiKey: string | undefined;
  readonly #fetch: typeof globalThis.fetch;

  constructor(options: QuorumzClientOptions = {}) {
    const apiKey = options.apiKey === undefined ? readEnv(API_KEY_ENV) : options.apiKey;
    this.#apiKey = apiKey?.trim() || undefined;
    this.baseUrl = (options.baseUrl || readEnv(BASE_URL_ENV) || DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const fetchImpl = options.fetch ?? globalThis.fetch;
    if (typeof fetchImpl !== "function") {
      throw new QuorumzError("No fetch available: use Node 18 or later, or pass options.fetch.");
    }
    this.#fetch = fetchImpl;
  }

  /** True when the client sends an API key. */
  get hasApiKey(): boolean {
    return this.#apiKey !== undefined;
  }

  /** Free: the streams, routes, per-item prices and ways to pay. */
  catalog(request?: RequestOptions): Promise<Catalog> {
    return this.#get<Catalog>("/api/agent/v1", undefined, request);
  }

  /** Free, no key needed: the newest quorum, in the shape {@link quorums} returns. */
  sample(request?: RequestOptions): Promise<QuorumPage> {
    return this.#get<QuorumPage>("/api/agent/v1/sample", undefined, request);
  }

  /** Recent quorums, newest first: stories split into viewpoints. $0.01 per quorum returned. */
  quorums(options: QuorumsOptions = {}, request?: RequestOptions): Promise<QuorumPage> {
    const { country, limit, cursor } = options;
    return this.#get<QuorumPage>("/api/agent/v1/quorums", { country, limit, cursor }, request);
  }

  /**
   * Alpha signals ($0.02 per event) or news articles ($0.005 per event), newest first.
   * `stream` defaults to `"alpha"`.
   */
  events(options?: AlphaEventsOptions, request?: RequestOptions): Promise<AlphaPage>;
  events(options: NewsEventsOptions, request?: RequestOptions): Promise<NewsPage>;
  events(options: EventsOptions = {}, request?: RequestOptions): Promise<AlphaPage | NewsPage> {
    const { stream = "alpha", country, cell, limit, cursor } = options;
    if (stream !== "alpha" && stream !== "news") {
      throw new TypeError('stream must be "alpha" or "news"');
    }
    if (cell && stream !== "alpha") {
      throw new TypeError('cell filters the alpha stream only; use stream: "alpha" or drop cell');
    }
    return this.#get("/api/agent/v1/events", { stream, country, cell, limit, cursor }, request);
  }

  /** One quorum and its viewpoints ($0.01). A missing id throws NotFoundError and is not charged. */
  quorum(quorumId: string, request?: RequestOptions): Promise<Quorum> {
    return this.#get<Quorum>(`/api/agent/v1/quorums/${pathId(quorumId, "quorumId")}`, undefined, request);
  }

  /** One news article and the quorums on it ($0.005). A missing id throws NotFoundError and is not charged. */
  article(articleId: string, request?: RequestOptions): Promise<Article> {
    return this.#get<Article>(`/api/agent/v1/articles/${pathId(articleId, "articleId")}`, undefined, request);
  }

  async #get<T>(path: string, params?: Params, request?: RequestOptions): Promise<T> {
    return this.#request<T>("GET", path, params, undefined, request);
  }

  /**
   * Any agent API route: the research agents, the market, subscriptions and reports
   * (`/api/agent/v1/search-agents/...`), which need the API key. A refusal (no credits,
   * a price that changed, a missing agent) throws an {@link APIError} whose message
   * carries the server's `message`, `error` code and `next_step`.
   */
  async request<T = unknown>(
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    options: { query?: Params; body?: Record<string, unknown> } = {},
    request?: RequestOptions,
  ): Promise<T> {
    return this.#request<T>(method, path, options.query, options.body, request);
  }

  async #request<T>(
    method: string,
    path: string,
    params: Params | undefined,
    payload: Record<string, unknown> | undefined,
    request?: RequestOptions,
  ): Promise<T> {
    const url = this.baseUrl + path + query(params);
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": `quorumz-ai-sdk/${VERSION}`,
    };
    if (this.#apiKey) headers.Authorization = `Bearer ${this.#apiKey}`;
    if (payload !== undefined) headers["Content-Type"] = "application/json";

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.timeoutMs);
    const signal = request?.signal;
    const onAbort = () => controller.abort(signal?.reason);
    if (signal?.aborted) onAbort();
    else signal?.addEventListener("abort", onAbort, { once: true });

    let response: Response;
    let text: string;
    try {
      response = await this.#fetch(url, {
        method,
        headers,
        signal: controller.signal,
        ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
      });
      text = await response.text();
    } catch (error) {
      if (timedOut) {
        throw new QuorumzError(`Quorumz did not answer within ${this.timeoutMs} ms (${method} ${path}).`, { cause: error });
      }
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }

    const body = parseBody(text);
    if (response.ok) {
      if (!isObject(body)) {
        throw new APIError(`Quorumz returned a non-JSON response (HTTP ${response.status}).`, {
          status: response.status,
          body,
        });
      }
      return body as T;
    }
    throw errorFor(response, body, this.hasApiKey);
  }
}

/** The error for a failed response. The 401/402 messages say how to pay. */
function errorFor(response: Response, body: unknown, hasApiKey: boolean): APIError {
  const status = response.status;
  const reason = serverReason(body);
  const keysUrl = isObject(body) && typeof body.get_a_key === "string" ? body.get_a_key : KEYS_URL;

  if (status === 401 && isObject(body) && typeof body.message === "string" && body.message) {
    // A route that needs a key (the research agents) says why and what to do: pass that on as is.
    // x402 does not pay these routes, so it is not offered.
    return new PaymentRequiredError(`Quorumz needs an API key here (${reason ?? "unauthorized"}).${refusalDetail(body)}`, {
      status,
      body,
      reason,
      keysUrl,
    });
  }
  if (status === 401) {
    return new PaymentRequiredError(
      `Quorumz rejected the API key (${reason ?? "unauthorized"}). Check the key you passed or ` +
        `${API_KEY_ENV}, or get one at ${keysUrl}. ${X402_NOTE}`,
      { status, body, reason, keysUrl },
    );
  }
  if (status === 402) {
    const challenge = decodeChallenge(response.headers.get("payment-required"), body);
    const priceUsd = challengePrice(challenge);
    const costs = priceUsd === undefined ? "" : `This call costs $${formatUsd(priceUsd)}. `;
    const message =
      hasApiKey && (reason === "no_credits" || reason === "trial_over")
        ? `This API key has no free calls or credits left (${reason}). ${costs}` +
          `Add credits by card at ${keysUrl}. ${X402_NOTE}`
        : `Payment required. ${costs}Get an API key at ${keysUrl} (it starts with $30 of free credit, no card; ` +
          `then credits by card or PayPal) and pass it as apiKey or set ${API_KEY_ENV}. ${X402_NOTE}`;
    return new PaymentRequiredError(challenge ? message : message + refusalDetail(body), {
      status,
      body,
      reason,
      priceUsd,
      paymentRequired: challenge,
      keysUrl,
    });
  }
  if (status === 429) {
    const retryAfter = parseRetryAfter(response.headers.get("retry-after"));
    const wait = retryAfter === undefined ? " Slow down and retry." : ` Retry after ${retryAfter} seconds.`;
    return new RateLimitError(`Quorumz rate limit hit (HTTP 429).${wait}`, { body, retryAfter });
  }
  if (status === 404) {
    return new NotFoundError(
      `Not found (${reason ?? "not_found"}). Nothing is charged for it.${refusalDetail(body)}`,
      { status, body },
    );
  }
  return new APIError(
    `Quorumz API error (HTTP ${status}): ${reason ?? (response.statusText || "no details")}` +
      (refusalDetail(body) ? `.${refusalDetail(body)}` : ""),
    { status, body },
  );
}

/**
 * What a refusal of the research-agent routes says to do next: its `message` (for a person),
 * `next_step` and `url`, so the model can act on it as an MCP client would.
 */
function refusalDetail(body: unknown): string {
  if (!isObject(body)) return "";
  const parts = ["message", "next_step", "url"]
    .map((key) => body[key])
    .filter((value): value is string => typeof value === "string" && value.trim() !== "");
  // `details` carries what the model needs to act: a price_changed refusal's new quote, for one.
  if (isObject(body.details) || Array.isArray(body.details)) parts.push(`Details: ${JSON.stringify(body.details).slice(0, 2000)}`);
  return parts.length ? ` ${parts.join(" ")}` : "";
}

function readEnv(name: string): string | undefined {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  return env?.[name] || undefined;
}

function query(params: Params | undefined): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

function pathId(value: string, what: string): string {
  const text = String(value ?? "").trim();
  if (!text) throw new TypeError(`${what} must not be empty`);
  return encodeURIComponent(text);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseBody(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function serverReason(body: unknown): string | undefined {
  if (isObject(body)) {
    for (const key of ["error", "detail", "message"]) {
      const value = body[key];
      if (typeof value === "string" && value) return value;
    }
    if (body.detail !== undefined && body.detail !== null) return JSON.stringify(body.detail).slice(0, 300);
  }
  if (typeof body === "string" && body.trim()) return body.trim().slice(0, 300);
  return undefined;
}

/** The x402 challenge of a 402: the base64 `PAYMENT-REQUIRED` header, else the JSON body. */
function decodeChallenge(header: string | null, body: unknown): Record<string, unknown> | undefined {
  if (header) {
    try {
      const bytes = Uint8Array.from(atob(header.trim()), (char) => char.charCodeAt(0));
      const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
      if (isObject(parsed) && "accepts" in parsed) return parsed;
    } catch {
      // Not base64 JSON: fall back to the body.
    }
  }
  if (isObject(body) && "accepts" in body && "x402Version" in body) return body;
  return undefined;
}

/** USD from the first `accepts` entry (USDC has 6 decimals). */
function challengePrice(challenge: Record<string, unknown> | undefined): number | undefined {
  const accepts = challenge?.accepts;
  if (!Array.isArray(accepts)) return undefined;
  for (const entry of accepts) {
    const amount = isObject(entry) ? String(entry.amount ?? "") : "";
    if (/^\d+$/.test(amount)) return Number(amount) / 1_000_000;
  }
  return undefined;
}

function formatUsd(value: number): string {
  return String(Number(value.toPrecision(6)));
}

/** Retry-After in seconds: a number of seconds or an HTTP date. */
function parseRetryAfter(value: string | null): number | undefined {
  if (value === null || value.trim() === "") return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, Math.ceil((date - Date.now()) / 1000));
}
