import { jsonSchema, tool, type Tool } from "ai";
import { z } from "zod";

import { AGENT_TOOL_SPECS, type AgentToolName, type AgentToolSpec } from "./agent-tools.generated.js";
import { QuorumzClient, type QuorumzClientOptions } from "./client.js";
import type { AlphaPage, Article, NewsPage, Quorum, QuorumPage } from "./types.js";

/** The options of a tool's `execute`, whatever the installed `ai` version names that type. */
type ExecuteOptions = Parameters<NonNullable<Tool["execute"]>>[1];

/** An AI SDK tool whose `execute` is always set and returns the API result. */
export type QuorumzTool<INPUT, OUTPUT> = {
  execute: (input: INPUT, options?: ExecuteOptions) => Promise<OUTPUT>;
} & Tool<INPUT, OUTPUT>;

export interface SearchQuorumsInput {
  country?: string | undefined;
  limit?: number | undefined;
  cursor?: string | undefined;
}

export interface ListAlphaEventsInput {
  country?: string | undefined;
  cell?: string | undefined;
  limit?: number | undefined;
  cursor?: string | undefined;
}

export interface ListNewsInput {
  country?: string | undefined;
  limit?: number | undefined;
  cursor?: string | undefined;
}

export interface GetQuorumInput {
  quorumId: string;
}

export interface GetArticleInput {
  articleId: string;
}

export type SampleQuorumInput = Record<string, never>;

/**
 * The tools {@link quorumzTools} returns, keyed by tool name. A type alias,
 * not an interface, so it is assignable to the AI SDK's `ToolSet`.
 */
export type QuorumzTools = {
  searchQuorums: QuorumzTool<SearchQuorumsInput, QuorumPage>;
  listAlphaEvents: QuorumzTool<ListAlphaEventsInput, AlphaPage>;
  listNews: QuorumzTool<ListNewsInput, NewsPage>;
  getQuorum: QuorumzTool<GetQuorumInput, Quorum>;
  getArticle: QuorumzTool<GetArticleInput, Article>;
  sampleQuorum: QuorumzTool<SampleQuorumInput, QuorumPage>;
  listGoodNews: QuorumzTool<AgentToolInput, unknown>;
};

/** The research-agent, market, subscription and report tools: `quorumzTools({ researchAgents: true })`. */
export type ResearchAgentTools = {
  [NAME in Exclude<AgentToolName, "listGoodNews">]: QuorumzTool<AgentToolInput, unknown>;
};

/**
 * The input of a generated tool (good news, research agents, the market, subscriptions,
 * reports): the MCP tool's arguments, checked against its JSON Schema (see `AGENT_TOOL_SPECS`).
 */
export type AgentToolInput = Record<string, unknown>;

export interface QuorumzToolsOptions extends QuorumzClientOptions {
  /**
   * Also return the 19 research-agent tools: propose and create agents, read them, the market and its free example reports,
   * subscriptions, one-off runs and reports. Several of them spend the key's credits (each quotes
   * first and acts only with the quoted price echoed back). Off by default, so the default tools
   * only read.
   */
  researchAgents?: boolean;
}

const VIEWPOINTS =
  "A quorum is one news story split into the distinct viewpoints people hold about it; each viewpoint " +
  "has a label, a summary and a support_count of the posts behind it, split into media, socials and " +
  "iwitness (on-the-ground reports).";

const country = () =>
  z
    .string()
    .regex(/^[A-Za-z]{2}$/, "must be an ISO 3166-1 alpha-2 code, e.g. LB")
    .optional()
    .describe("ISO 3166-1 alpha-2 country code, e.g. 'LB' for Lebanon or 'UA' for Ukraine. Omit for the whole world.");

const limit = (unit: string) =>
  z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .describe(`How many ${unit} to return, 1 to 50 (default 1). Each one is charged, so ask only for what you need.`);

const cursor = () =>
  z
    .string()
    .min(1)
    .optional()
    .describe("The next_cursor of the previous page from this tool, to read older results. Omit for the newest.");

/**
 * One AI SDK `tool()`. The schema is checked against the input interface, and
 * `execute` reads only the interface's fields. `tool()`'s overloads differ
 * across `ai` 5, 6 and 7 and cannot infer from a generic definition, so its
 * types are erased for this one call; the tests check the result is a valid
 * `tools` entry for `generateText`.
 */
function define<INPUT, OUTPUT>(definition: {
  description: string;
  inputSchema: z.ZodType<INPUT>;
  execute: (input: INPUT, options?: ExecuteOptions) => Promise<OUTPUT>;
}): QuorumzTool<INPUT, OUTPUT> {
  return (tool as (definition: unknown) => unknown)(definition) as QuorumzTool<INPUT, OUTPUT>;
}

/**
 * Vercel AI SDK tools for the Sense by Quorumz agent API.
 *
 * ```ts
 * const { text } = await generateText({ model, tools: quorumzTools(), prompt });
 * ```
 *
 * The key comes from `options.apiKey` or `QUORUMZ_API_KEY`. `sampleQuorum`
 * is free and works without one. An API error (no key, no credits, a rate
 * limit, a missing id) is thrown from `execute`, so the AI SDK hands its
 * message to the model as the tool's error and the model can tell the user
 * how to get a key.
 */
export function quorumzTools(options: QuorumzToolsOptions & { researchAgents: true }): QuorumzTools & ResearchAgentTools;
export function quorumzTools(options?: QuorumzToolsOptions): QuorumzTools;
export function quorumzTools(options: QuorumzToolsOptions = {}): QuorumzTools | (QuorumzTools & ResearchAgentTools) {
  const client = new QuorumzClient(options);
  const generated = Object.fromEntries(
    AGENT_TOOL_SPECS.filter((spec) => options.researchAgents || spec.name === "listGoodNews").map((spec) => [
      spec.name,
      agentTool(client, spec),
    ]),
  ) as Pick<QuorumzTools, "listGoodNews"> & Partial<ResearchAgentTools>;

  return {
    ...generated,
    searchQuorums: define<SearchQuorumsInput, QuorumPage>({
      description:
        "Current news stories (quorums) about a country or the whole world, newest first. " +
        `${VIEWPOINTS} Use it when the user asks what people are saying about a country, a conflict ` +
        "or a public story, or wants the positions on a story rather than one headline. Not a web " +
        "search: filter by country, page with cursor. Price: $0.01 per quorum returned; an empty page is free.",
      inputSchema: z.object({ country: country(), limit: limit("quorums"), cursor: cursor() }),
      execute: (input, execution) =>
        client.quorums(
          { country: input.country, limit: input.limit, cursor: input.cursor },
          { signal: execution?.abortSignal },
        ),
    }),

    listAlphaEvents: define<ListAlphaEventsInput, AlphaPage>({
      description:
        "Alpha events: stories flagged ahead of the wider press, newest first. Each event has a country, " +
        "coordinates, an alpha_kind, an alpha_score, the rationale, and the quorum on the story (its " +
        "viewpoints with support counts) when one exists. Use it for early signals or what is breaking " +
        "in a country or area. Filter by country or a geohash map cell. Price: $0.02 per event returned; " +
        "an empty page is free.",
      inputSchema: z.object({
        country: country(),
        cell: z
          .string()
          .regex(/^[0-9bcdefghjkmnpqrstuvwxyz]{3,5}$/, "must be a lower-case geohash of 3 to 5 characters")
          .optional()
          .describe(
            "Geohash map cell of precision 3 to 5, lower case (e.g. 'sy10', around Beirut), to keep only events inside it.",
          ),
        limit: limit("events"),
        cursor: cursor(),
      }),
      execute: (input, execution) =>
        client.events(
          { stream: "alpha", country: input.country, cell: input.cell, limit: input.limit, cursor: input.cursor },
          { signal: execution?.abortSignal },
        ),
    }),

    listNews: define<ListNewsInput, NewsPage>({
      description:
        "News articles about a country or the whole world, most recently active first. Each article has " +
        "a title, a summary, its countries, and the quorums on its story: the viewpoints people hold, with " +
        "support counts. Use it for what is in the news now; pass an article's id to getArticle for the " +
        "full article. Price: $0.005 per article returned; an empty page is free.",
      inputSchema: z.object({ country: country(), limit: limit("articles"), cursor: cursor() }),
      execute: (input, execution) =>
        client.events(
          { stream: "news", country: input.country, limit: input.limit, cursor: input.cursor },
          { signal: execution?.abortSignal },
        ),
    }),

    getQuorum: define<GetQuorumInput, Quorum>({
      description:
        `One quorum by its quorum_id, with every viewpoint and its support. ${VIEWPOINTS} ` +
        "Price: $0.01; an unknown id is not charged.",
      inputSchema: z.object({
        quorumId: z
          .string()
          .min(1)
          .max(200)
          .describe("The quorum_id of a quorum from an earlier Quorumz result, e.g. 'qrm_top_a0306c0af0ab4d44'."),
      }),
      execute: (input, execution) => client.quorum(input.quorumId, { signal: execution?.abortSignal }),
    }),

    getArticle: define<GetArticleInput, Article>({
      description:
        "One news article by its id (the id of a listNews result), with all the quorums on its story: " +
        "the viewpoints people hold, with support counts. Price: $0.005; an unknown id is not charged.",
      inputSchema: z.object({
        articleId: z.string().min(1).max(200).describe("The id of an article returned by listNews."),
      }),
      execute: (input, execution) => client.article(input.articleId, { signal: execution?.abortSignal }),
    }),

    sampleQuorum: define<SampleQuorumInput, QuorumPage>({
      description:
        "Free, no API key needed: the single newest quorum in the world, in the shape searchQuorums " +
        `returns. ${VIEWPOINTS} Use it to show what Quorumz data looks like, or when no API key is set. ` +
        "It takes no filters; for a country use searchQuorums.",
      inputSchema: z.object({}),
      execute: (_input, execution) => client.sample({ signal: execution?.abortSignal }),
    }),
  };
}

/**
 * One generated tool (good news, research agents, the market, subscriptions, reports): the
 * MCP tool's description and input schema, sent to its REST route. Arguments go to the path,
 * the query (arrays comma-separated) or the JSON body, as the spec says; null and absent ones
 * are left out, so the server applies its defaults.
 */
function agentTool(client: QuorumzClient, spec: AgentToolSpec): QuorumzTool<AgentToolInput, unknown> {
  return define<AgentToolInput, unknown>({
    description: spec.description,
    inputSchema: jsonSchema<AgentToolInput>(spec.inputSchema, {
      // The server validates fully and refuses with a reason; this catches a bad argument before a
      // request is sent (a handle of "..", for one, would otherwise reach another route).
      validate: (value) => {
        const problem = check(value ?? {}, spec.inputSchema, "input");
        return problem
          ? { success: false, error: new TypeError(`${spec.name}: ${problem}`) }
          : { success: true, value: (value ?? {}) as AgentToolInput };
      },
    }) as unknown as z.ZodType<AgentToolInput>,
    execute: async (input, execution) => {
      let path = spec.path;
      const query: Record<string, string | number | undefined> = { ...spec.fixed };
      const body: Record<string, unknown> = {};
      const problem = check(input ?? {}, spec.inputSchema, "input");
      if (problem) throw new TypeError(`${spec.name}: ${problem}`);
      for (const [arg, place] of Object.entries(spec.args)) {
        const value = input[arg];
        if (value === undefined || value === null) continue;
        if (place.in === "path") path = path.replace(`{${place.name}}`, encodeURIComponent(String(value)));
        else if (place.in === "query") query[place.name] = Array.isArray(value) ? value.join(",") : (value as string | number);
        else body[place.name] = value;
      }
      if (/\{[a-z_]+\}/.test(path)) throw new TypeError(`${spec.name}: missing ${path.match(/\{([a-z_]+)\}/)![1]}`);
      const hasBody = spec.method !== "GET" && spec.method !== "DELETE";
      return client.request(spec.method, path, { query, ...(hasBody ? { body } : {}) }, { signal: execution?.abortSignal });
    },
  });
}

type Schema = {
  type?: string;
  anyOf?: Schema[];
  properties?: Record<string, Schema>;
  required?: readonly string[];
  items?: Schema;
  enum?: readonly unknown[];
  pattern?: string;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
};

/**
 * The first way `value` breaks `schema`, or undefined. Covers what the MCP tools' schemas use:
 * type (with anyOf for nullable), required, enum, pattern, number and length bounds, array items.
 */
function check(value: unknown, schema: Schema, at: string): string | undefined {
  if (schema.anyOf) {
    return schema.anyOf.some((option) => check(value, option, at) === undefined)
      ? undefined
      : `${at} has the wrong type or value`;
  }
  switch (schema.type) {
    case "null":
      return value === null ? undefined : `${at} must be null`;
    case "string":
      if (typeof value !== "string") return `${at} must be a string`;
      if (schema.minLength !== undefined && value.length < schema.minLength) return `${at} is too short`;
      if (schema.maxLength !== undefined && value.length > schema.maxLength) return `${at} is too long`;
      if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) return `${at} is not in the expected form`;
      break;
    case "integer":
    case "number":
      if (typeof value !== "number" || Number.isNaN(value)) return `${at} must be a number`;
      if (schema.type === "integer" && !Number.isInteger(value)) return `${at} must be a whole number`;
      if (schema.minimum !== undefined && value < schema.minimum) return `${at} must be at least ${schema.minimum}`;
      if (schema.maximum !== undefined && value > schema.maximum) return `${at} must be at most ${schema.maximum}`;
      break;
    case "boolean":
      if (typeof value !== "boolean") return `${at} must be true or false`;
      break;
    case "array":
      if (!Array.isArray(value)) return `${at} must be a list`;
      if (schema.minItems !== undefined && value.length < schema.minItems) return `${at} needs at least ${schema.minItems}`;
      if (schema.items) {
        for (const [i, item] of value.entries()) {
          const problem = check(item, schema.items, `${at}[${i}]`);
          if (problem) return problem;
        }
      }
      break;
    case "object": {
      if (value === null || typeof value !== "object" || Array.isArray(value)) return `${at} must be an object`;
      const record = value as Record<string, unknown>;
      for (const name of schema.required ?? []) {
        if (record[name] === undefined || record[name] === null) return `missing ${name}`;
      }
      for (const [name, sub] of Object.entries(schema.properties ?? {})) {
        if (record[name] === undefined) continue;
        const problem = check(record[name], sub, name);
        if (problem) return problem;
      }
      break;
    }
  }
  if (schema.enum && !schema.enum.includes(value)) return `${at} must be one of ${schema.enum.join(", ")}`;
  return undefined;
}
