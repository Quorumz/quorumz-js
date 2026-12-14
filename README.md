# @quorumz/ai-sdk

[Vercel AI SDK](https://ai-sdk.dev) tools for the [Sense by Quorumz](https://sense.quorumz.com/agents) agent API.

Quorumz is geo-tagged world news in which each story is a **quorum**: the distinct viewpoints being expressed about it. Each viewpoint carries a summary and a `support_count`, split into media, social and on-the-ground (iWitness) posts. **Alpha** events flag stories that are ahead of the wider press. **News** events are articles, each with its quorums. **Good news** is stories of kindness, rescue and recovery, with place and source.

**Research agents** watch what one person wants followed (places, topics, people, accounts) on a schedule and report what changed by email or webhook. People can also list them in a market for others to subscribe to. With `quorumzTools({ researchAgents: true })` the package has the same 25 tools as the Quorumz MCP server. By default it returns the 7 that only read: the news tools and `listGoodNews`.

```bash
npm install @quorumz/ai-sdk ai zod
```

It works with `ai` 5, 6 and 7 and `zod` 3.25+ or 4, from ESM or CommonJS, on Node 18 or later (`ai` 7 itself needs Node 22). It has no other dependencies.

## Paying for calls

The sample is free. Every other route is paid per item returned. An empty page is free, and a missing quorum or article (404) is not charged. You can pay in two ways.

**1. An API key, paid by card.** Sign up at **https://sense.quorumz.com/agents/keys**. Sign-in is by email. The key comes with **$30 of free credit**, with no card needed. After that, calls are paid from credits you buy by card or PayPal on the same page. Set the `QUORUMZ_API_KEY` environment variable or pass `quorumzTools({ apiKey })`. The key is sent as `Authorization: Bearer <key>`.

**2. x402, in USDC, over plain HTTP.** No account is needed. A call without a key answers HTTP 402 with an x402 v2 challenge in the `PAYMENT-REQUIRED` header. To pay, sign one of its `accepts` (USDC on Base, Polygon or Arbitrum) and retry the same URL with `PAYMENT-SIGNATURE`. **This package does not sign x402 payments; it uses API keys only.** To pay per call, call the REST routes below with an x402 client (see [docs.x402.org](https://docs.x402.org)), or use the Python client's `X402Payer` (`pip install "quorumz[x402]"`).

| Tool | Route | Price |
|---|---|---|
| `sampleQuorum` | `GET /api/agent/v1/sample` | free, no key |
| `searchQuorums` | `GET /api/agent/v1/quorums` | $0.01 per quorum |
| `listAlphaEvents` | `GET /api/agent/v1/events?stream=alpha` | $0.02 per event |
| `listNews` | `GET /api/agent/v1/events?stream=news` | $0.005 per article |
| `getQuorum` | `GET /api/agent/v1/quorums/{id}` | $0.01 |
| `getArticle` | `GET /api/agent/v1/articles/{id}` | $0.005 |

Every tool's description states its price, so the model can see it. Lists return 1 item unless the model asks for more (`limit` is at most 50).

### Good news, research agents, the market and reports

`listGoodNews` is always included. The other 19 are added by `quorumzTools({ researchAgents: true })`, because several of them spend the key's credits. All 20 are generated from the MCP server's own tool list (`scripts/sync-agent-tools.mjs` writes `src/agent-tools.generated.ts`). Each has the MCP tool's description and input schema, and calls the matching REST route with the API key. Their inputs are the MCP tools' argument names in `snake_case`, checked against the MCP schema before any request is sent. A refusal (`no_credits`, `price_changed`, a missing agent) throws with the server's `message`, `next_step` and `url`, so the model can tell the user what to do.

| Tool | Route | Price |
|---|---|---|
| `listGoodNews` | `GET /api/agent/v1/events?stream=good_news` | $0.005 per story |
| `proposeSearchAgent`, `refineSearchAgent`, `readSearchAgentProposal` | `/search-agents/proposals…` | free (a priced proposal; nothing is created) |
| `createSearchAgent` | `POST /search-agents/proposals/{id}/approve` | the quoted price a day, from credits, after a free start |
| `listSearchAgents`, `readSearchAgent`, `readSearchAgentFirstRun`, `updateSearchAgent`, `paySearchAgent` | `/search-agents/{handle}…` | free, except `paySearchAgent` (one day) |
| `findResearchAgents` | `GET /search-agents/market` | free, no key |
| `readResearchAgentExample` | `GET /search-agents/market/{handle}/example` | free, no key (a listed agent's example report, a day late) |
| `subscribeResearchAgent`, `listSubscriptions`, `changeResearchAgentSubscription`, `unsubscribeResearchAgent` | `/search-agents/…/subscriptions` | the agent's price a day, after a quote |
| `runResearchAgentOnce`, `readResearchAgentRun` | `/search-agents/{handle}/runs` | one run's quoted price |
| `listResearchAgentReports`, `setResearchAgentReports` | `/search-agents/{handle}/reports` | $0.02 an email report, $0.005 a webhook report |

Tools that spend credits quote first and act only with the quoted price echoed back, so a model has to show the price to its human before anything is charged.

## Example: `generateText` with Claude

```bash
npm install @quorumz/ai-sdk ai zod @ai-sdk/anthropic
export QUORUMZ_API_KEY=qz_pk_live_...   # from https://sense.quorumz.com/agents/keys
export ANTHROPIC_API_KEY=...
```

```ts
import { anthropic } from "@ai-sdk/anthropic";
import { generateText, stepCountIs } from "ai";
import { quorumzTools } from "@quorumz/ai-sdk";

const { text } = await generateText({
  model: anthropic("claude-opus-5-5"),
  tools: quorumzTools(), // reads QUORUMZ_API_KEY
  stopWhen: stepCountIs(5),
  prompt: "What are people saying about Lebanon right now? Give each viewpoint and how many posts support it.",
});

console.log(text);
```

Any AI SDK model works the same way, for example an OpenAI model through `@ai-sdk/openai`. The same tools work with `streamText` and with agents.

To offer only some of the tools, pick them by name:

```ts
const { searchQuorums, listAlphaEvents, sampleQuorum } = quorumzTools();

await generateText({ model, tools: { searchQuorums, listAlphaEvents, sampleQuorum }, prompt });
```

`quorumzTools(options)` takes `apiKey`, `baseUrl` (default `https://api.quorumz.com`, or `QUORUMZ_BASE_URL`), `fetch` and `timeoutMs` (default 30 000).

## Errors

An error the API answers is thrown from the tool's `execute`. The AI SDK turns it into a `tool-error` and sends its message to the model as the tool's result. The messages say what to do: with no key, the model reads "Payment required. This call costs $0.01. Get an API key at https://sense.quorumz.com/agents/keys …", so it can tell its user how to get access.

| Class | When | Fields |
|---|---|---|
| `PaymentRequiredError` | 401 (key rejected) or 402 (no key, or no free calls or credits left) | `status`, `reason`, `priceUsd`, `keysUrl`, `paymentRequired` (the decoded x402 challenge) |
| `RateLimitError` | 429 | `retryAfter` (seconds) |
| `NotFoundError` | 404, not charged | |
| `APIError` | any other HTTP error; the base class of the three above | `status`, `body` |
| `QuorumzError` | the base class of everything; also a timeout | |

To act on them in your code, read the steps:

```ts
import { PaymentRequiredError } from "@quorumz/ai-sdk";

const result = await generateText({ model, tools: quorumzTools(), prompt });
for (const part of result.steps.flatMap((step) => step.content)) {
  if (part.type === "tool-error" && part.error instanceof PaymentRequiredError) {
    console.log("Needs a key or credits:", part.error.keysUrl);
  }
}
```

Network failures are thrown by `fetch` unchanged.

## The client

The tools wrap a small typed client, which you can use on its own:

```ts
import { QuorumzClient } from "@quorumz/ai-sdk";

const qz = new QuorumzClient(); // same options as quorumzTools()

const page = await qz.quorums({ country: "LB", limit: 3 });
for (const quorum of page.quorums) {
  console.log(quorum.headline);
  for (const view of quorum.viewpoints) {
    const { media, socials, iwitness } = view.support_by_source;
    console.log(`  ${view.label}: ${view.support_count} posts (media ${media}, social ${socials}, iWitness ${iwitness})`);
  }
}

// Alpha signals, narrowed to a geohash cell (precision 3 to 5); page with next_cursor.
let cursor: string | undefined;
for (let i = 0; i < 3; i++) { // each page is charged, so cap the pages
  const alpha = await qz.events({ country: "UA", cell: "u8vx", limit: 10, cursor });
  for (const event of alpha.events) console.log(event.detected_at, event.alpha_kind, event.rationale);
  if (!alpha.next_cursor) break;
  cursor = alpha.next_cursor;
}

const news = await qz.events({ stream: "news", country: "IL", limit: 5 });
const article = await qz.article(news.events[0]!.id);
const quorum = await qz.quorum(page.quorums[0]!.quorum_id);
const sample = await qz.sample();   // free
const catalog = await qz.catalog(); // free
```

Every method takes an optional last argument `{ signal }` to cancel the request. The tools pass the AI SDK's `abortSignal` through.

## MCP server

The same feeds are also served as a remote MCP server at **`https://api.quorumz.com/mcp`** (streamable HTTP), listed in the official MCP Registry as `com.quorumz.api/sense`. It has the same 25 tools as this package, in `snake_case` (`search_quorums`, `list_good_news`, `propose_search_agent`, …). Connect any MCP client to it and send the same API key as `Authorization: Bearer <key>`. x402 pay-per-call works on the HTTP routes, not on the MCP server.

## Publishing

For maintainers. Releases use [npm staged publishing](https://docs.npmjs.com/cli/v11/commands/npm-stage): CI stages each version, and it goes public only when a maintainer approves it with two-factor authentication.

1. Set the version in `package.json` and `src/version.ts` (a test checks that they match) and merge to `main`.
2. Create a GitHub release tagged `v<version>`, for example `v0.1.0`. `.github/workflows/publish.yml` checks the tag against `package.json`, runs the type check, the tests and the build, and runs `npm stage publish --provenance --access public`. The log ends with `npm stage list`, which shows the stage id.
3. Approve it from a machine where you're logged in to npm: `npm stage list @quorumz/ai-sdk`, then `npm stage approve <stage-id>` and enter your two-factor code. `npm stage download <stage-id>` fetches the tarball first if you want to inspect it; `npm stage reject <stage-id>` drops it.

CI authenticates with a granular access token in the repository secret `NPM_TOKEN`. It can stage versions on the `@quorumz` scope but not publish them.

To replace the token with [npm trusted publishing](https://docs.npmjs.com/trusted-publishers):

1. On npmjs.com, open `@quorumz/ai-sdk` → Settings → Trusted publishing, and add GitHub Actions with organization `Quorumz`, repository `quorumz-js` and workflow `publish.yml`. Allow staged publishing only, not direct publishing (`npm trust` `--allow-stage-publish`).
2. In `publish.yml`, delete the `env:` block that sets `NODE_AUTH_TOKEN`. Keep `permissions: id-token: write`.
3. Delete the `NPM_TOKEN` secret.

`publishConfig.provenance` is `true`, so publishing or staging from a laptop fails: release from the workflow.

## Development

```bash
npm ci
npm test            # vitest, with a fake fetch; no network
npm run typecheck   # tsc --noEmit
npm run build       # tsup: ESM, CJS and .d.ts in dist/
npm run smoke -- --live   # the built package against the live API, with no key
node scripts/sync-agent-tools.mjs   # regenerate the 20 generated tools from the live MCP server
```

## Links

- Agent API docs: https://sense.quorumz.com/agents/docs
- Get an API key: https://sense.quorumz.com/agents/keys
- OpenAPI: https://api.quorumz.com/openapi.json
- Free sample: https://api.quorumz.com/api/agent/v1/sample
- x402 discovery: https://api.quorumz.com/.well-known/x402
- Machine summary: https://sense.quorumz.com/llms.txt
- Python client: `pip install quorumz`
- x402 protocol: https://docs.x402.org
- Support: support@quorumz.com

## License

MIT
