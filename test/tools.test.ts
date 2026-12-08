import { asSchema, generateText, stepCountIs, type LanguageModel } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PaymentRequiredError, quorumzTools, type QuorumzTools } from "../src/index.js";
import live402 from "./fixtures/quorums-402.json" with { type: "json" };
import sample from "./fixtures/sample.json" with { type: "json" };
import { QUORUM_PAGE, fakeFetch } from "./helpers.js";

const BASE = "https://api.quorumz.com/api/agent/v1";
const NAMES = ["searchQuorums", "listAlphaEvents", "listNews", "getQuorum", "getArticle", "sampleQuorum"];

beforeEach(() => {
  vi.stubEnv("QUORUMZ_API_KEY", "");
  vi.stubEnv("QUORUMZ_BASE_URL", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

type JsonSchema = { type?: string; properties?: Record<string, { description?: string }>; required?: string[] };

/** The JSON schema the AI SDK sends to the model, and its validator. */
async function schemaOf(tools: QuorumzTools, name: keyof QuorumzTools) {
  const schema = asSchema(tools[name].inputSchema as Parameters<typeof asSchema>[0]);
  const json = (await schema.jsonSchema) as JsonSchema;
  const validate = async (value: unknown) => (await schema.validate!(value)).success;
  return { json, validate };
}

describe("quorumzTools()", () => {
  const tools = quorumzTools({ apiKey: "qz_pk_live_abc", fetch: fakeFetch().fetch });

  it("returns the six news tools and the generated ones", () => {
    expect(Object.keys(tools).sort()).toEqual([...NAMES, "listGoodNews"].sort());
    for (const name of NAMES) {
      const tool = tools[name as keyof QuorumzTools];
      expect(typeof tool.execute).toBe("function");
      expect(tool.description?.length).toBeGreaterThan(80);
    }
  });

  it("states the price in every description", () => {
    expect(tools.searchQuorums.description).toContain("$0.01 per quorum returned");
    expect(tools.listAlphaEvents.description).toContain("$0.02 per event returned");
    expect(tools.listNews.description).toContain("$0.005 per article returned");
    expect(tools.getQuorum.description).toContain("Price: $0.01");
    expect(tools.getArticle.description).toContain("Price: $0.005");
    expect(tools.sampleQuorum.description).toMatch(/^Free, no API key needed/);
  });

  it("describes every input property to the model", async () => {
    for (const name of NAMES) {
      const { json } = await schemaOf(tools, name as keyof QuorumzTools);
      expect(json.type).toBe("object");
      for (const [property, spec] of Object.entries(json.properties ?? {})) {
        expect(spec.description, `${name}.${property}`).toBeTruthy();
      }
    }
  });

  it("exposes the right inputs per tool", async () => {
    const props = async (name: keyof QuorumzTools) => Object.keys((await schemaOf(tools, name)).json.properties ?? {});
    expect(await props("searchQuorums")).toEqual(["country", "limit", "cursor"]);
    expect(await props("listAlphaEvents")).toEqual(["country", "cell", "limit", "cursor"]);
    expect(await props("listNews")).toEqual(["country", "limit", "cursor"]);
    expect(await props("getQuorum")).toEqual(["quorumId"]);
    expect(await props("getArticle")).toEqual(["articleId"]);
    expect(await props("sampleQuorum")).toEqual([]);
    expect((await schemaOf(tools, "getQuorum")).json.required).toEqual(["quorumId"]);
    expect((await schemaOf(tools, "searchQuorums")).json.required ?? []).toEqual([]);
  });

  it("validates good inputs", async () => {
    const search = await schemaOf(tools, "searchQuorums");
    expect(await search.validate({})).toBe(true);
    expect(await search.validate({ country: "LB", limit: 50, cursor: "c_1" })).toBe(true);
    expect(await search.validate({ country: "lb", limit: 1 })).toBe(true);
    const alpha = await schemaOf(tools, "listAlphaEvents");
    expect(await alpha.validate({ country: "UA", cell: "u8vx", limit: 10 })).toBe(true);
    expect(await (await schemaOf(tools, "getQuorum")).validate({ quorumId: "qrm_top_a0306c0af0ab4d44" })).toBe(true);
    expect(await (await schemaOf(tools, "getArticle")).validate({ articleId: "can_5d20" })).toBe(true);
    expect(await (await schemaOf(tools, "sampleQuorum")).validate({})).toBe(true);
  });

  it("rejects bad inputs before any call is made", async () => {
    const search = await schemaOf(tools, "searchQuorums");
    for (const bad of [{ limit: 0 }, { limit: 51 }, { limit: 2.5 }, { limit: "5" }, { country: "LBN" }, { cursor: "" }]) {
      expect(await search.validate(bad), JSON.stringify(bad)).toBe(false);
    }
    const alpha = await schemaOf(tools, "listAlphaEvents");
    for (const cell of ["sv", "sv8s12", "sa8s", "SV8S"]) {
      expect(await alpha.validate({ cell }), cell).toBe(false);
    }
    expect(await (await schemaOf(tools, "getQuorum")).validate({})).toBe(false);
    expect(await (await schemaOf(tools, "getQuorum")).validate({ quorumId: "" })).toBe(false);
    expect(await (await schemaOf(tools, "getArticle")).validate({ articleId: 42 })).toBe(false);
  });
});

describe("execute", () => {
  it("calls each route with the key", async () => {
    const { fetch, calls } = fakeFetch({ body: QUORUM_PAGE });
    const tools = quorumzTools({ apiKey: "qz_pk_live_abc", fetch });

    await tools.searchQuorums.execute({ country: "LB", limit: 3 });
    await tools.listAlphaEvents.execute({ country: "UA", cell: "u8vx", cursor: "c_9" });
    await tools.listNews.execute({ country: "IL", limit: 5 });
    await tools.getQuorum.execute({ quorumId: "qrm_7c1e" });
    await tools.getArticle.execute({ articleId: "can_5d20" });

    expect(calls.map((call) => call.url)).toEqual([
      `${BASE}/quorums?country=LB&limit=3`,
      `${BASE}/events?stream=alpha&country=UA&cell=u8vx&cursor=c_9`,
      `${BASE}/events?stream=news&country=IL&limit=5`,
      `${BASE}/quorums/qrm_7c1e`,
      `${BASE}/articles/can_5d20`,
    ]);
    for (const call of calls) expect(call.headers.authorization).toBe("Bearer qz_pk_live_abc");
  });

  it("serves sampleQuorum with no key", async () => {
    const { fetch, calls } = fakeFetch({ body: sample });
    const page = await quorumzTools({ fetch }).sampleQuorum.execute({});
    expect(calls[0]?.url).toBe(`${BASE}/sample`);
    expect(calls[0]?.headers).not.toHaveProperty("authorization");
    expect(page.quorums[0]?.viewpoints.length).toBeGreaterThan(0);
  });

  it("throws the payment error from a keyless paid call", async () => {
    const { fetch } = fakeFetch({
      status: 402,
      body: live402.body,
      headers: { "payment-required": live402.payment_required_header },
    });
    const error = await quorumzTools({ fetch })
      .searchQuorums.execute({ country: "LB" })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PaymentRequiredError);
    expect((error as Error).message).toContain("https://sense.quorumz.com/agents/keys");
  });

  it("forwards the AI SDK's abortSignal", async () => {
    const hanging = (async (_input: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      })) as unknown as typeof globalThis.fetch;
    const controller = new AbortController();
    const options = { toolCallId: "call_1", messages: [], abortSignal: controller.signal };
    const pending = quorumzTools({ fetch: hanging }).getQuorum.execute({ quorumId: "qrm_7c1e" }, options as never);
    controller.abort(new Error("generation stopped"));
    await expect(pending).rejects.toThrow("generation stopped");
  });
});

// The tools as the AI SDK runs them, with the mock model of the installed
// `ai`: provider spec v4 (ai 7), v3 (ai 6) or v2 (ai 5).
const aiTest = (await import("ai/test")) as Record<string, unknown>;
const MockModel = (aiTest.MockLanguageModelV4 ?? aiTest.MockLanguageModelV3 ?? aiTest.MockLanguageModelV2) as
  | (new (options: { doGenerate: (options: { prompt: unknown }) => Promise<unknown> }) => LanguageModel)
  | undefined;
const SPEC_V2 = !aiTest.MockLanguageModelV4 && !aiTest.MockLanguageModelV3;

describe.runIf(MockModel)("with generateText", () => {
  const usage = SPEC_V2
    ? { inputTokens: 10, outputTokens: 5, totalTokens: 15 }
    : {
        inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 5, text: 5, reasoning: 0 },
      };
  const finish = (reason: string) => (SPEC_V2 ? reason : { unified: reason, raw: reason });

  function modelCalling(toolName: string, input: unknown) {
    const prompts: unknown[] = [];
    const model = new MockModel!({
      doGenerate: async ({ prompt }) => {
        prompts.push(prompt);
        return prompts.length === 1
          ? {
              content: [{ type: "tool-call", toolCallId: "call_1", toolName, input: JSON.stringify(input) }],
              finishReason: finish("tool-calls"),
              usage,
              warnings: [],
            }
          : {
              content: [{ type: "text", text: "done" }],
              finishReason: finish("stop"),
              usage,
              warnings: [],
            };
      },
    });
    return { model, prompts };
  }

  it("returns the API result to the model", async () => {
    const { fetch } = fakeFetch({ body: QUORUM_PAGE });
    const { model, prompts } = modelCalling("searchQuorums", { country: "LB", limit: 2 });
    const result = await generateText({
      model,
      tools: quorumzTools({ apiKey: "qz_pk_live_abc", fetch }),
      stopWhen: stepCountIs(2),
      prompt: "What are people saying about Lebanon?",
    });
    expect(result.text).toBe("done");
    expect(JSON.stringify(prompts[1])).toContain("The closure is temporary");
  });

  it("hands the payment error to the model as the tool's error", async () => {
    const { fetch } = fakeFetch({
      status: 402,
      body: live402.body,
      headers: { "payment-required": live402.payment_required_header },
    });
    const { model, prompts } = modelCalling("searchQuorums", { country: "LB" });
    const result = await generateText({
      model,
      tools: quorumzTools({ fetch }),
      stopWhen: stepCountIs(2),
      prompt: "What are people saying about Lebanon?",
    });

    const toolError = result.steps[0]?.content.find((part) => part.type === "tool-error");
    expect(toolError && "error" in toolError ? toolError.error : undefined).toBeInstanceOf(PaymentRequiredError);
    const seenByModel = JSON.stringify(prompts[1]);
    expect(seenByModel).toContain("error-text");
    expect(seenByModel).toContain("Get an API key at https://sense.quorumz.com/agents/keys");
  });

  it("rejects an invalid tool input without calling the API", async () => {
    const { fetch, calls } = fakeFetch({ body: QUORUM_PAGE });
    const { model } = modelCalling("searchQuorums", { limit: 500 });
    const result = await generateText({
      model,
      tools: quorumzTools({ apiKey: "qz_pk_live_abc", fetch }),
      stopWhen: stepCountIs(2),
      prompt: "Everything, please.",
    });
    expect(result.steps[0]?.content.some((part) => part.type === "tool-error")).toBe(true);
    expect(calls).toHaveLength(0);
  });
});
