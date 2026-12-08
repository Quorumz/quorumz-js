import { vi } from "vitest";

export interface FakeResponse {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

export interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  signal: AbortSignal | undefined;
}

/** A fetch double that answers each call with the next response and records the request. */
export function fakeFetch(...responses: FakeResponse[]) {
  const calls: RecordedCall[] = [];
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value;
    });
    calls.push({
      url: String(input),
      method: init?.method ?? "GET",
      headers,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      signal: init?.signal ?? undefined,
    });
    const next = responses.length > 1 ? responses.shift()! : (responses[0] ?? {});
    const body = typeof next.body === "string" ? next.body : JSON.stringify(next.body ?? {});
    return new Response(body, {
      status: next.status ?? 200,
      headers: { "content-type": "application/json", ...next.headers },
    });
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls };
}

export const QUORUM = {
  quorum_id: "qrm_7c1e",
  headline: "Border crossing closed after flood damage",
  summary: "Two readings of the closure.",
  category: "infrastructure",
  countries: ["LB"],
  support_count: 55,
  confidence: 0.68,
  is_alpha: true,
  updated_at: "2026-10-27T09:40:00Z",
  viewpoints: [
    {
      viewpoint_id: "opn_8f2c",
      label: "The closure is temporary",
      summary: "Officials say it reopens once repairs finish.",
      support_count: 38,
      support_by_source: { media: 11, socials: 25, iwitness: 2 },
      confidence: 0.74,
      is_alpha: false,
    },
  ],
  article_url: "https://sense.quorumz.com/quorum/qrm_7c1e",
};

export const QUORUM_PAGE = { stream: "quorum", filter: { country: "LB" }, quorums: [QUORUM], next_cursor: null };
