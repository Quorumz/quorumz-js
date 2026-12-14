import { asSchema } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AGENT_TOOL_SPECS, APIError, PaymentRequiredError, quorumzTools } from "../src/index.js";
import { fakeFetch } from "./helpers.js";

const API = "https://api.quorumz.com";
const SA = `${API}/api/agent/v1/search-agents`;

beforeEach(() => {
  vi.stubEnv("QUORUMZ_API_KEY", "");
  vi.stubEnv("QUORUMZ_BASE_URL", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("the generated tools", () => {
  it("are the MCP server's other 20 tools, with no snake_case tool names left in what the model reads", () => {
    expect(AGENT_TOOL_SPECS).toHaveLength(20);
    const mcpNames = AGENT_TOOL_SPECS.map((s) => s.mcpName);
    for (const spec of AGENT_TOOL_SPECS) {
      const read = JSON.stringify([spec.description, spec.inputSchema]).replace(/"title":"[a-z_]+Arguments"/g, "");
      for (const name of mcpNames) expect(read).not.toMatch(new RegExp(`\\b${name}\\b`));
      expect(spec.description.length).toBeGreaterThan(60);
    }
  });

  it("are opt-in, except good news: the default tools only read", () => {
    const plain = quorumzTools({ apiKey: "qz_pk_live_abc", fetch: fakeFetch().fetch });
    expect(Object.keys(plain).sort()).toEqual(
      ["searchQuorums", "listAlphaEvents", "listNews", "getQuorum", "getArticle", "sampleQuorum", "listGoodNews"].sort(),
    );
    const all = quorumzTools({ apiKey: "qz_pk_live_abc", fetch: fakeFetch().fetch, researchAgents: true });
    expect(Object.keys(all)).toHaveLength(26);
  });

  it("refuse a bad argument before sending anything", async () => {
    const { fetch, calls } = fakeFetch({ body: {} });
    const tools = quorumzTools({ apiKey: "qz_pk_live_abc", fetch, researchAgents: true });
    await expect(tools.readSearchAgent.execute({ handle: "../x" })).rejects.toThrow(/handle is not in the expected form/);
    await expect(tools.unsubscribeResearchAgent.execute({ subscription_id: "abc" })).rejects.toThrow(/subscription_id must be a number/);
    await expect(tools.subscribeResearchAgent.execute({ handle: "x-agent", tier: "weekly" })).rejects.toThrow(/tier/);
    await expect(tools.listGoodNews.execute({ kind: ["kindness", "gossip"] })).rejects.toThrow(/kind/);
    expect(calls).toHaveLength(0);
  });

  it("pass on a key-only route's own words when there is no key, without offering x402", async () => {
    const { fetch } = fakeFetch({ status: 401, body: { error: "api_key_required",
      message: "Research agents need a Quorumz API key.", next_step: "Ask your human for a key.",
      url: "https://sense.quorumz.com/agents/keys" } });
    const tools = quorumzTools({ apiKey: "", fetch, researchAgents: true });
    const refused = tools.listSearchAgents.execute({});
    await expect(refused).rejects.toThrow(PaymentRequiredError);
    await expect(refused).rejects.toThrow(/needs an API key here \(api_key_required\)\. Research agents need a Quorumz API key\. Ask your human/);
    await expect(tools.listSearchAgents.execute({}).catch((e: Error) => e.message)).resolves.not.toMatch(/x402|rejected/);
  });

  it("keep a refusal's details, such as a new quote", async () => {
    const { fetch } = fakeFetch({ status: 409, body: { error: "price_changed", message: "The price changed. Quote again.",
      details: { quote: { price_usd_month: 29.1 } } } });
    const tools = quorumzTools({ apiKey: "qz_pk_live_abc", fetch, researchAgents: true });
    await expect(tools.createSearchAgent.execute({ proposal_id: "prp_1", price_usd_month: 27.38 }))
      .rejects.toThrow(/price_changed\. The price changed\. Quote again\. Details: \{"quote":\{"price_usd_month":29\.1\}\}/);
  });

  it("validate their input with the MCP tool's own schema", async () => {
    const tools = quorumzTools({ apiKey: "qz_pk_live_abc", fetch: fakeFetch().fetch, researchAgents: true });
    const schema = asSchema(tools.proposeSearchAgent.inputSchema as Parameters<typeof asSchema>[0]);
    expect((await schema.validate!({ brief: "Lebanon's water crisis" })).success).toBe(true);
    expect((await schema.validate!({})).success).toBe(false);
  });

  it("send each argument to the path, the query or the body", async () => {
    const { fetch, calls } = fakeFetch({ body: { ok: true } });
    const tools = quorumzTools({ apiKey: "qz_pk_live_abc", fetch, researchAgents: true });

    await tools.proposeSearchAgent.execute({ brief: "Port strikes in Rotterdam", plan: null });
    await tools.refineSearchAgent.execute({ proposal_id: "prp 1", feedback: "add Antwerp" });
    await tools.createSearchAgent.execute({ proposal_id: "prp_1", price_usd_month: 27.38 });
    await tools.listGoodNews.execute({ country: "IL", kind: ["kindness", "rescue"], limit: 3 });
    await tools.readSearchAgent.execute({ handle: "lebanon-water", limit: 5 });
    await tools.changeResearchAgentSubscription.execute({ subscription_id: 7, tier: "6h" });
    await tools.unsubscribeResearchAgent.execute({ subscription_id: 7 });
    await tools.setResearchAgentReports.execute({ handle: "lebanon-water", channel: "email", cadence: "daily", hour: 8 });
    await tools.readResearchAgentExample.execute({ handle: "lebanon-water" });

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `POST ${SA}/proposals`,
      `POST ${SA}/proposals/prp%201/feedback`,
      `POST ${SA}/proposals/prp_1/approve`,
      `GET ${API}/api/agent/v1/events?stream=good_news&country=IL&kind=kindness%2Crescue&limit=3`,
      `GET ${SA}/lebanon-water?limit=5`,
      `PATCH ${SA}/subscriptions/7`,
      `DELETE ${SA}/subscriptions/7`,
      `PUT ${SA}/lebanon-water/reports`,
      `GET ${SA}/market/lebanon-water/example`,
    ]);
    expect(calls[0]!.body).toEqual({ brief: "Port strikes in Rotterdam" });  // a null plan is left to the server
    expect(calls[1]!.body).toEqual({ text: "add Antwerp" });  // the MCP argument `feedback` is `text` over REST
    expect(calls[2]!.body).toEqual({ price_usd_month: 27.38 });
    expect(calls[5]!.body).toEqual({ tier: "6h" });
    expect(calls[6]!.body).toBeUndefined();
    expect(calls[7]!.body).toEqual({ channel: "email", cadence: "daily", hour: 8 });
    for (const call of calls) expect(call.headers.authorization).toBe("Bearer qz_pk_live_abc");
  });

  it("pass on what a refusal says to do next", async () => {
    const { fetch } = fakeFetch(
      { status: 409, body: { error: "price_changed", message: "The price moved to $29.10 a month.",
        next_step: "Show your human the new price; approve again only if they agree." } },
      { status: 402, body: { error: "no_credits", message: "This account's credits don't cover a day.",
        url: "https://sense.quorumz.com/agents/keys" } },
    );
    const tools = quorumzTools({ apiKey: "qz_pk_live_abc", fetch, researchAgents: true });
    const changed = tools.createSearchAgent.execute({ proposal_id: "prp_1", price_usd_month: 27.38 });
    await expect(changed).rejects.toThrow(APIError);
    await expect(changed).rejects.toThrow(/price_changed.*\$29\.10.*approve again only if they agree/);
    const broke = tools.paySearchAgent.execute({ handle: "lebanon-water" });
    await expect(broke).rejects.toThrow(PaymentRequiredError);
    await expect(broke).rejects.toThrow(/credits don't cover a day.*agents\/keys/);
  });

  it("refuse a call that is missing a path argument instead of sending it", async () => {
    const { fetch, calls } = fakeFetch({ body: {} });
    const tools = quorumzTools({ apiKey: "qz_pk_live_abc", fetch, researchAgents: true });
    await expect(tools.readResearchAgentRun.execute({ handle: "x-agent" })).rejects.toThrow(/missing run_id/);
    expect(calls).toHaveLength(0);
  });
});
