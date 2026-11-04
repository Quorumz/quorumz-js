import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  APIError,
  KEYS_URL,
  NotFoundError,
  PaymentRequiredError,
  QuorumzClient,
  QuorumzError,
  RateLimitError,
  VERSION,
} from "../src/index.js";
import live402 from "./fixtures/quorums-402.json" with { type: "json" };
import pkg from "../package.json" with { type: "json" };
import { QUORUM, QUORUM_PAGE, fakeFetch } from "./helpers.js";

const BASE = "https://api.quorumz.com";

beforeEach(() => {
  // Tests never read a developer's real key or base URL.
  vi.stubEnv("QUORUMZ_API_KEY", "");
  vi.stubEnv("QUORUMZ_BASE_URL", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("auth header", () => {
  it("sends the apiKey option as a Bearer token", async () => {
    const { fetch, calls } = fakeFetch({ body: QUORUM_PAGE });
    await new QuorumzClient({ apiKey: "qz_pk_live_abc", fetch }).quorums();
    expect(calls[0]?.headers.authorization).toBe("Bearer qz_pk_live_abc");
    expect(calls[0]?.headers.accept).toBe("application/json");
    expect(calls[0]?.headers["user-agent"]).toBe(`quorumz-ai-sdk/${VERSION}`);
  });

  it("reads QUORUMZ_API_KEY when no apiKey is passed", async () => {
    vi.stubEnv("QUORUMZ_API_KEY", "qz_pk_live_from_env");
    const { fetch, calls } = fakeFetch({ body: QUORUM_PAGE });
    const client = new QuorumzClient({ fetch });
    await client.quorums();
    expect(client.hasApiKey).toBe(true);
    expect(calls[0]?.headers.authorization).toBe("Bearer qz_pk_live_from_env");
  });

  it("prefers the option over the environment", async () => {
    vi.stubEnv("QUORUMZ_API_KEY", "qz_pk_live_from_env");
    const { fetch, calls } = fakeFetch({ body: QUORUM_PAGE });
    await new QuorumzClient({ apiKey: "qz_pk_live_option", fetch }).quorums();
    expect(calls[0]?.headers.authorization).toBe("Bearer qz_pk_live_option");
  });

  it("sends no Authorization header without a key", async () => {
    const { fetch, calls } = fakeFetch({ body: QUORUM_PAGE });
    const client = new QuorumzClient({ fetch });
    await client.sample();
    expect(client.hasApiKey).toBe(false);
    expect(calls[0]?.headers).not.toHaveProperty("authorization");
  });

  it("treats a blank key as no key", async () => {
    const { fetch, calls } = fakeFetch({ body: QUORUM_PAGE });
    await new QuorumzClient({ apiKey: "   ", fetch }).sample();
    expect(calls[0]?.headers).not.toHaveProperty("authorization");
  });

  it("never exposes the key when the client is serialized", () => {
    const client = new QuorumzClient({ apiKey: "qz_pk_live_secret", fetch: fakeFetch().fetch });
    expect(JSON.stringify(client)).not.toContain("qz_pk_live_secret");
    expect(Object.values(client).map(String).join(" ")).not.toContain("qz_pk_live_secret");
  });
});

describe("query building", () => {
  it("builds quorums() with country, limit and cursor", async () => {
    const { fetch, calls } = fakeFetch({ body: QUORUM_PAGE });
    await new QuorumzClient({ fetch }).quorums({ country: "LB", limit: 3, cursor: "2026-11-04T10:24:53Z|qrm_1" });
    expect(calls[0]?.url).toBe(
      `${BASE}/api/agent/v1/quorums?country=LB&limit=3&cursor=2026-11-04T10%3A24%3A53Z%7Cqrm_1`,
    );
  });

  it("omits unset and empty parameters", async () => {
    const { fetch, calls } = fakeFetch({ body: QUORUM_PAGE });
    await new QuorumzClient({ fetch }).quorums({ country: "", limit: undefined });
    expect(calls[0]?.url).toBe(`${BASE}/api/agent/v1/quorums`);
  });

  it("defaults events() to the alpha stream and passes cell", async () => {
    const { fetch, calls } = fakeFetch({ body: { stream: "alpha", events: [] } });
    const client = new QuorumzClient({ fetch });
    await client.events();
    await client.events({ country: "UA", cell: "u8vx", limit: 10 });
    expect(calls[0]?.url).toBe(`${BASE}/api/agent/v1/events?stream=alpha`);
    expect(calls[1]?.url).toBe(`${BASE}/api/agent/v1/events?stream=alpha&country=UA&cell=u8vx&limit=10`);
  });

  it("asks the news stream", async () => {
    const { fetch, calls } = fakeFetch({ body: { stream: "news", events: [] } });
    await new QuorumzClient({ fetch }).events({ stream: "news", country: "IL", limit: 5 });
    expect(calls[0]?.url).toBe(`${BASE}/api/agent/v1/events?stream=news&country=IL&limit=5`);
  });

  it("refuses cell on the news stream and an unknown stream, without a request", () => {
    const { fetch, calls } = fakeFetch();
    const client = new QuorumzClient({ fetch });
    // @ts-expect-error cell is alpha-only
    expect(() => client.events({ stream: "news", cell: "sv8s" })).toThrow(/alpha stream only/);
    // @ts-expect-error not a stream
    expect(() => client.events({ stream: "sports" })).toThrow(/alpha" or "news/);
    expect(calls).toHaveLength(0);
  });

  it("encodes ids into the path", async () => {
    const { fetch, calls } = fakeFetch({ body: QUORUM });
    const client = new QuorumzClient({ fetch });
    await client.quorum(" qrm/1 x ");
    await client.article("can_5d20");
    expect(calls[0]?.url).toBe(`${BASE}/api/agent/v1/quorums/qrm%2F1%20x`);
    expect(calls[1]?.url).toBe(`${BASE}/api/agent/v1/articles/can_5d20`);
  });

  it("refuses an empty id", () => {
    const client = new QuorumzClient({ fetch: fakeFetch().fetch });
    expect(() => client.quorum("  ")).toThrow(TypeError);
  });

  it("uses baseUrl, or QUORUMZ_BASE_URL, without a trailing slash", async () => {
    const { fetch, calls } = fakeFetch({ body: {} });
    await new QuorumzClient({ baseUrl: "http://localhost:8000/", fetch }).catalog();
    vi.stubEnv("QUORUMZ_BASE_URL", "https://staging.example.com");
    await new QuorumzClient({ fetch }).catalog();
    expect(calls[0]?.url).toBe("http://localhost:8000/api/agent/v1");
    expect(calls[1]?.url).toBe("https://staging.example.com/api/agent/v1");
  });

  it("returns the parsed body", async () => {
    const { fetch } = fakeFetch({ body: QUORUM_PAGE });
    const page = await new QuorumzClient({ fetch }).quorums({ country: "LB" });
    expect(page.quorums[0]?.viewpoints[0]?.support_by_source.iwitness).toBe(2);
  });
});

describe("error mapping", () => {
  it("maps the live keyless 402 to PaymentRequiredError with the price and how to pay", async () => {
    const { fetch } = fakeFetch({
      status: 402,
      body: live402.body,
      headers: { "payment-required": live402.payment_required_header },
    });
    const error = await new QuorumzClient({ fetch }).quorums().catch((e: unknown) => e);

    expect(error).toBeInstanceOf(PaymentRequiredError);
    expect(error).toBeInstanceOf(APIError);
    expect(error).toBeInstanceOf(QuorumzError);
    const payment = error as PaymentRequiredError;
    expect(payment.name).toBe("PaymentRequiredError");
    expect(payment.status).toBe(402);
    expect(payment.priceUsd).toBe(0.01);
    expect(payment.reason).toBe("PAYMENT-SIGNATURE header is required");
    expect(payment.keysUrl).toBe(KEYS_URL);
    expect((payment.paymentRequired?.accepts as unknown[]).length).toBe(3);
    expect(payment.message).toMatch(/^Payment required\. This call costs \$0\.01\. /);
    expect(payment.message).toContain("Get an API key at https://sense.quorumz.com/agents/keys");
    expect(payment.message).toContain("QUORUMZ_API_KEY");
    expect(payment.message).toContain("x402 over plain HTTP");
  });

  it("reads the challenge from the body when the header is missing", async () => {
    const { fetch } = fakeFetch({ status: 402, body: live402.body });
    const error = (await new QuorumzClient({ fetch }).quorums().catch((e: unknown) => e)) as PaymentRequiredError;
    expect(error.priceUsd).toBe(0.01);
  });

  it("says when a key has run out of free calls and credits", async () => {
    const { fetch } = fakeFetch({
      status: 402,
      body: {
        ...live402.body,
        error: "no_credits",
        get_a_key: "https://sense.quorumz.com/agents/keys?from=402",
        message: "This key has no free calls or credits left.",
      },
    });
    const client = new QuorumzClient({ apiKey: "qz_pk_live_empty", fetch });
    const error = (await client.events({ stream: "news" }).catch((e: unknown) => e)) as PaymentRequiredError;
    expect(error).toBeInstanceOf(PaymentRequiredError);
    expect(error.reason).toBe("no_credits");
    expect(error.keysUrl).toBe("https://sense.quorumz.com/agents/keys?from=402");
    expect(error.message).toContain("This API key has no free calls or credits left (no_credits).");
    expect(error.message).toContain("Add credits by card at https://sense.quorumz.com/agents/keys?from=402");
    expect(error.message).toContain("x402 over plain HTTP");
  });

  it("maps 401 to PaymentRequiredError that says how to get a key", async () => {
    const { fetch } = fakeFetch({
      status: 401,
      body: { error: "invalid api key", get_a_key: "https://sense.quorumz.com/agents/keys" },
    });
    const error = (await new QuorumzClient({ apiKey: "qz_pk_live_bad", fetch })
      .quorums()
      .catch((e: unknown) => e)) as PaymentRequiredError;
    expect(error).toBeInstanceOf(PaymentRequiredError);
    expect(error.status).toBe(401);
    expect(error.reason).toBe("invalid api key");
    expect(error.message).toContain("Quorumz rejected the API key (invalid api key).");
    expect(error.message).toContain("get one at https://sense.quorumz.com/agents/keys");
    expect(error.message).toContain("x402 over plain HTTP");
  });

  it("maps 429 to RateLimitError with Retry-After in seconds", async () => {
    const { fetch } = fakeFetch({ status: 429, body: { error: "slow down" }, headers: { "retry-after": "7" } });
    const error = (await new QuorumzClient({ fetch }).sample().catch((e: unknown) => e)) as RateLimitError;
    expect(error).toBeInstanceOf(RateLimitError);
    expect(error.status).toBe(429);
    expect(error.retryAfter).toBe(7);
    expect(error.message).toBe("Quorumz rate limit hit (HTTP 429). Retry after 7 seconds.");
  });

  it("reads Retry-After as an HTTP date too", async () => {
    const at = new Date(Date.now() + 30_000).toUTCString();
    const { fetch } = fakeFetch({ status: 429, body: "", headers: { "retry-after": at } });
    const error = (await new QuorumzClient({ fetch }).sample().catch((e: unknown) => e)) as RateLimitError;
    expect(error.retryAfter).toBeGreaterThan(25);
    expect(error.retryAfter).toBeLessThanOrEqual(30);
  });

  it("maps 404 to NotFoundError, which is not charged", async () => {
    const { fetch } = fakeFetch({ status: 404, body: { error: "not_found" } });
    const client = new QuorumzClient({ apiKey: "qz_pk_live_abc", fetch });
    const error = (await client.quorum("qrm_missing").catch((e: unknown) => e)) as NotFoundError;
    expect(error).toBeInstanceOf(NotFoundError);
    expect(error.message).toBe("Not found (not_found). A missing quorum or article is not charged.");
  });

  it("maps other statuses to APIError with the server's reason", async () => {
    const { fetch } = fakeFetch(
      { status: 400, body: { error: "country must be an ISO alpha-2 code" } },
      { status: 422, body: { detail: [{ loc: ["query", "limit"], msg: "not an int" }] } },
      { status: 502, body: "Bad gateway" },
    );
    const client = new QuorumzClient({ fetch });
    const bad = (await client.quorums({ country: "LBN" }).catch((e: unknown) => e)) as APIError;
    const invalid = (await client.quorums().catch((e: unknown) => e)) as APIError;
    const down = (await client.quorums().catch((e: unknown) => e)) as APIError;
    expect(bad.constructor).toBe(APIError);
    expect(bad.message).toBe("Quorumz API error (HTTP 400): country must be an ISO alpha-2 code");
    expect(invalid.message).toContain('"msg":"not an int"');
    expect(down.status).toBe(502);
    expect(down.body).toBe("Bad gateway");
    expect(down.message).toBe("Quorumz API error (HTTP 502): Bad gateway");
  });

  it("rejects a successful response that is not a JSON object", async () => {
    const { fetch } = fakeFetch({ status: 200, body: "<html>maintenance</html>" });
    const error = await new QuorumzClient({ fetch }).sample().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(APIError);
    expect((error as APIError).message).toMatch(/non-JSON/);
  });
});

describe("timeouts and cancellation", () => {
  const hangingFetch = (async (_input: unknown, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new Error("aborted")));
    })) as unknown as typeof globalThis.fetch;

  it("gives up after timeoutMs with a QuorumzError", async () => {
    const client = new QuorumzClient({ fetch: hangingFetch, timeoutMs: 20 });
    await expect(client.sample()).rejects.toThrow("Quorumz did not answer within 20 ms (GET /api/agent/v1/sample).");
  });

  it("aborts when the caller's signal aborts", async () => {
    const controller = new AbortController();
    const pending = new QuorumzClient({ fetch: hangingFetch }).sample({ signal: controller.signal });
    controller.abort(new Error("user cancelled"));
    await expect(pending).rejects.toThrow("user cancelled");
  });
});

it("VERSION matches package.json", () => {
  expect(VERSION).toBe(pkg.version);
});
