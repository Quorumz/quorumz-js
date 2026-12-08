// Smoke test of the built package, as a user installs it.
//
//   node scripts/smoke.mjs          # offline: ESM and CJS entry points agree, a tool runs
//   node scripts/smoke.mjs --live   # also calls https://api.quorumz.com with no key
//
// It imports "@quorumz/ai-sdk" by name, so it runs against dist/ in this repo
// (package self-reference) or against an installed tarball when copied into a
// project that depends on it (see .github/workflows/test.yml).
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const esm = await import("@quorumz/ai-sdk");
const cjs = createRequire(import.meta.url)("@quorumz/ai-sdk");

const EXPORTS = ["quorumzTools", "QuorumzClient", "PaymentRequiredError", "RateLimitError", "NotFoundError", "APIError", "QuorumzError", "VERSION"];
for (const name of EXPORTS) {
  assert.ok(esm[name], `ESM export ${name}`);
  assert.ok(cjs[name], `CJS export ${name}`);
}
assert.equal(esm.VERSION, cjs.VERSION);

const TOOLS = ["searchQuorums", "listAlphaEvents", "listNews", "getQuorum", "getArticle", "sampleQuorum", "listGoodNews"];
for (const mod of [esm, cjs]) {
  const fetch = async () => new Response(JSON.stringify({ stream: "quorum", quorums: [], next_cursor: null }));
  const tools = mod.quorumzTools({ apiKey: "", fetch });
  assert.deepEqual(Object.keys(tools).sort(), [...TOOLS].sort());
  const all = mod.quorumzTools({ apiKey: "", fetch, researchAgents: true });
  assert.equal(Object.keys(all).length, TOOLS.length + mod.AGENT_TOOL_SPECS.length - 1, "research-agent tools on request");
  const page = await tools.sampleQuorum.execute({});
  assert.deepEqual(page.quorums, []);
}
console.log(`ok: ESM and CJS entry points (v${esm.VERSION}, node ${process.versions.node})`);

if (process.argv.includes("--live")) {
  // apiKey "" means no key, even when QUORUMZ_API_KEY is set.
  const tools = esm.quorumzTools({ apiKey: "" });

  const sample = await tools.sampleQuorum.execute({});
  assert.equal(sample.stream, "quorum");
  assert.ok(sample.quorums.length > 0, "the free sample returns a quorum");
  const quorum = sample.quorums[0];
  console.log(`ok: sampleQuorum (no key): "${quorum.headline}", ${quorum.viewpoints.length} viewpoints`);

  const error = await tools.searchQuorums.execute({ limit: 1 }).then(
    () => assert.fail("a keyless searchQuorums should need payment"),
    (e) => e,
  );
  assert.ok(error instanceof esm.PaymentRequiredError, `got ${error?.name}: ${error?.message}`);
  assert.equal(error.status, 402);
  assert.match(error.message, /https:\/\/sense\.quorumz\.com\/agents\/keys/);
  assert.match(error.message, /x402 over plain HTTP/);
  console.log(`ok: searchQuorums (no key) -> ${error.name} ${error.status}, $${error.priceUsd}:\n    ${error.message}`);
}
