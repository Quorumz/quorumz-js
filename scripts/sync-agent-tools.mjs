// Writes src/agent-tools.generated.ts from the live Quorumz MCP server and REST API, so the
// AI SDK tools say and accept exactly what the MCP tools do (descriptions and input schemas).
//
//   node scripts/sync-agent-tools.mjs            # from https://api.quorumz.com
//   QUORUMZ_BASE_URL=... node scripts/sync-agent-tools.mjs
//
// Each MCP tool below is paired with its REST route by hand (ROUTES). The script refuses to
// write when a tool's input has no place in its route (path, query or JSON body, per the live
// OpenAPI), when an MCP tool is neither routed nor one of the hand-written news tools, or when a
// routed tool no longer exists, so the package can't silently drift from the server.
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = (process.env.QUORUMZ_BASE_URL || "https://api.quorumz.com").replace(/\/$/, "");
const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "agent-tools.generated.ts");
const SA = "/api/agent/v1/search-agents";

// The news tools are hand-written in src/tools.ts (typed inputs and outputs).
const HAND_WRITTEN = new Set(["search_quorums", "list_alpha_events", "list_news", "get_quorum", "get_article", "sample_quorum"]);

// MCP tool -> REST route. `fixed`: query values the route always sends. `rename`: MCP argument -> REST name.
const ROUTES = {
  list_good_news: { method: "GET", path: "/api/agent/v1/events", fixed: { stream: "good_news" } },
  propose_search_agent: { method: "POST", path: `${SA}/proposals` },
  refine_search_agent: { method: "POST", path: `${SA}/proposals/{proposal_id}/feedback`, rename: { feedback: "text" } },
  read_search_agent_proposal: { method: "GET", path: `${SA}/proposals/{proposal_id}` },
  create_search_agent: { method: "POST", path: `${SA}/proposals/{proposal_id}/approve` },
  update_search_agent: { method: "PATCH", path: `${SA}/{handle}` },
  pay_search_agent: { method: "POST", path: `${SA}/{handle}/pay` },
  list_search_agents: { method: "GET", path: SA },
  read_search_agent_first_run: { method: "GET", path: `${SA}/{handle}/first-run` },
  find_research_agents: { method: "GET", path: `${SA}/market` },
  read_research_agent_example: { method: "GET", path: `${SA}/market/{handle}/example` },
  read_search_agent: { method: "GET", path: `${SA}/{handle}` },
  subscribe_research_agent: { method: "POST", path: `${SA}/{handle}/subscriptions` },
  list_subscriptions: { method: "GET", path: `${SA}/subscriptions` },
  change_research_agent_subscription: { method: "PATCH", path: `${SA}/subscriptions/{subscription_id}` },
  unsubscribe_research_agent: { method: "DELETE", path: `${SA}/subscriptions/{subscription_id}` },
  list_research_agent_reports: { method: "GET", path: `${SA}/{handle}/reports` },
  set_research_agent_reports: { method: "PUT", path: `${SA}/{handle}/reports` },
  run_research_agent_once: { method: "POST", path: `${SA}/{handle}/runs` },
  read_research_agent_run: { method: "GET", path: `${SA}/{handle}/runs/{run_id}` },
};

const camel = (name) => name.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

async function json(path, init) {
  const res = await fetch(BASE + path, { ...init, headers: { "User-Agent": "quorumz-js-sync/1", ...init?.headers } });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  const text = await res.text();
  return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));  // plain JSON or one SSE event
}

const mcp = await json("/mcp", {
  method: "POST",
  headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
});
const tools = mcp.result.tools;
const openapi = await json("/openapi.json");
const names = new Set(tools.map((t) => t.name));

const problems = [];
for (const t of tools) if (!HAND_WRITTEN.has(t.name) && !ROUTES[t.name]) problems.push(`MCP tool ${t.name} has no route`);
for (const name of Object.keys(ROUTES)) if (!names.has(name)) problems.push(`routed tool ${name} is not on the MCP server`);

function restInputs(method, path) {
  const op = openapi.paths[path]?.[method.toLowerCase()];
  if (!op) return null;
  const params = Object.fromEntries((op.parameters || []).filter((p) => p.in !== "header").map((p) => [p.name, p.in]));
  let schema = op.requestBody?.content?.["application/json"]?.schema;
  if (schema?.$ref) schema = openapi.components.schemas[schema.$ref.split("/").pop()];
  for (const name of Object.keys(schema?.properties || {})) params[name] = "body";
  return params;
}

// The MCP tool names in descriptions, the schema's included, become this package's camelCase
// names: a model that follows "from list_search_agents" literally must find the tool.
function renameTools(value) {
  if (typeof value === "string") {
    let text = value;
    for (const other of names) text = text.replace(new RegExp(`\\b${other}\\b`, "g"), camel(other));
    return text;
  }
  if (Array.isArray(value)) return value.map(renameTools);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === "pattern" || k === "enum" ? v : renameTools(v)]));
  }
  return value;
}

const specs = [];
for (const t of tools) {
  const route = ROUTES[t.name];
  if (!route) continue;
  const rest = restInputs(route.method, route.path);
  if (!rest) { problems.push(`${t.name}: ${route.method} ${route.path} is not in the OpenAPI`); continue; }
  const args = {};
  for (const arg of Object.keys(t.inputSchema.properties || {})) {
    const restName = route.rename?.[arg] ?? arg;
    const where = rest[restName];
    if (!where) problems.push(`${t.name}: argument ${arg} has no place in ${route.method} ${route.path}`);
    else args[arg] = { name: restName, in: where };
  }
  specs.push({
    name: camel(t.name),
    mcpName: t.name,
    description: renameTools(t.description),
    inputSchema: renameTools(t.inputSchema),
    readOnly: !!t.annotations?.readOnlyHint,
    method: route.method,
    path: route.path,
    fixed: route.fixed || {},
    args,
  });
}

if (problems.length) {
  console.error(`Not written; fix ROUTES or the server first:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}

const header = `// Generated by scripts/sync-agent-tools.mjs from ${BASE}/mcp and ${BASE}/openapi.json. Do not edit by hand.
// MCP server ${mcp.result.serverInfo?.version ?? "(version not stated)"}; ${specs.length} tools.

export interface AgentToolSpec {
  /** The AI SDK tool name (camelCase); \`mcpName\` is the same tool on the MCP server. */
  readonly name: string;
  readonly mcpName: string;
  readonly description: string;
  /** The MCP tool's input JSON Schema, unchanged. */
  readonly inputSchema: Record<string, unknown>;
  readonly readOnly: boolean;
  readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  readonly path: string;
  /** Query values the route always sends. */
  readonly fixed: Readonly<Record<string, string>>;
  /** Each input argument: its REST name and where it goes. */
  readonly args: Readonly<Record<string, { readonly name: string; readonly in: "path" | "query" | "body" }>>;
}

`;
const body = `export const AGENT_TOOL_SPECS = ${JSON.stringify(specs, null, 2)} as const satisfies readonly AgentToolSpec[];

export type AgentToolName = (typeof AGENT_TOOL_SPECS)[number]["name"];
`;
writeFileSync(OUT, header + body);
console.log(`wrote ${specs.length} tools to src/agent-tools.generated.ts`);
