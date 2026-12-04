// Metered OpenAI Responses client for the pipeline.
// - Prices every reply from its own `usage` and `service_tier`, appends to LEDGER.
// - Refuses any call once BUDGET_USD is reached (hard cap across the whole run).
// - Caches replies on disk by request hash (data/cache/openai), so reruns are free.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const CACHE = path.join(ROOT, "data/cache/openai");

// USD per 1M tokens [input, cached input, output]; copied from kehilot's meter
// (developers.openai.com/api/docs/pricing, read 2026-12-02).
export const PRICES = {
  standard: {
    "gpt-6-luna": [0.1, 0.01, 0.5],
    "gpt-6.1-terra": [1, 0.05, 5],
    "gpt-6.1-sol": [2, 0.1, 10],
    "gpt-5.6-luna": [0.2, 0.02, 1.2],
    "gpt-5.6-terra": [2, 0.2, 12],
    "text-embedding-3-small": [0.02, 0, 0]
  },
  flex: {
    "gpt-6-luna": [0.05, 0.005, 0.25],
    "gpt-6.1-terra": [0.5, 0.025, 2.5],
    "gpt-6.1-sol": [1, 0.05, 5],
    "gpt-5.6-luna": [0.1, 0.01, 0.6],
    "gpt-5.6-terra": [1, 0.1, 6]
  }
};
const baseModel = (m) => Object.keys(PRICES.standard).filter((k) => m === k || m?.startsWith(`${k}-`)).sort((a, b) => b.length - a.length)[0];

export function price(model, tier, usage) {
  const base = baseModel(model);
  const table = (tier === "flex" && PRICES.flex[base]) || PRICES.standard[base];
  const input = usage?.input_tokens ?? usage?.prompt_tokens ?? 0;
  const cached = usage?.input_tokens_details?.cached_tokens ?? 0;
  const output = usage?.output_tokens ?? 0;
  const reasoning = usage?.output_tokens_details?.reasoning_tokens ?? 0;
  return { input, cached, output, reasoning, usd: ((input - cached) * table[0] + cached * table[1] + output * table[2]) / 1e6 };
}

const LEDGER = process.env.LEDGER ? path.resolve(process.env.LEDGER) : null;
const BUDGET = Number(process.env.BUDGET_USD || 0);
export function spent() {
  if (!LEDGER || !fs.existsSync(LEDGER)) return 0;
  return fs.readFileSync(LEDGER, "utf8").split("\n").filter(Boolean).reduce((a, l) => a + (JSON.parse(l).usd || 0), 0);
}
function record(row) {
  if (!LEDGER) return;
  fs.mkdirSync(path.dirname(LEDGER), { recursive: true });
  fs.appendFileSync(LEDGER, JSON.stringify({ at: new Date().toISOString(), ...row }) + "\n");
}

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
// With no OPENAI_API_KEY the request goes without Authorization and the session proxy adds it.
const headers = () => ({ "content-type": "application/json", ...(process.env.OPENAI_API_KEY ? { authorization: `Bearer ${process.env.OPENAI_API_KEY}` } : {}) });

/**
 * Structured call. Returns { output, usage, cached: boolean }.
 * opts: { model, tier, effort, instructions, input, schema, name, cacheKey, maxOutputTokens, label, verbosity }
 */
export async function callJson(opts) {
  if (!baseModel(opts.model)) throw new Error(`refused: model ${opts.model} has no known price`);
  const body = {
    model: opts.model,
    service_tier: opts.tier || "flex",
    store: false,
    reasoning: { effort: opts.effort || "none" },
    prompt_cache_key: opts.cacheKey,
    max_output_tokens: opts.maxOutputTokens || 16000,
    instructions: opts.instructions,
    input: opts.input,
    text: { verbosity: opts.verbosity || "low", format: { type: "json_schema", name: opts.name, strict: true, schema: opts.schema } }
  };
  const hash = crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");
  const cacheFile = path.join(CACHE, `${hash}.json`);
  if (fs.existsSync(cacheFile)) {
    const hit = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
    return { ...hit, cached: true };
  }
  let lastError;
  for (let attempt = 1; attempt <= 8; attempt++) {
    if (BUDGET > 0 && spent() >= BUDGET) throw new Error(`refused: budget $${BUDGET} reached ($${spent().toFixed(4)} spent)`);
    try {
      const res = await fetch("https://api.openai.com/v1/responses", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15 * 60 * 1000)
      });
      const text = await res.text();
      if (!res.ok) {
        record({ label: opts.label, model: opts.model, tier: body.service_tier, status: res.status, usd: 0, error: text.slice(0, 300) });
        if (![408, 409, 429, 500, 502, 503, 504].includes(res.status)) throw Object.assign(new Error(`OpenAI ${res.status}: ${text.slice(0, 500)}`), { fatal: true });
        lastError = new Error(`OpenAI ${res.status}: ${text.slice(0, 300)}`);
        await sleep(2000 * 2 ** attempt);
        continue;
      }
      const data = JSON.parse(text);
      const cost = price(data.model || opts.model, data.service_tier || body.service_tier, data.usage);
      record({ label: opts.label, model: data.model, tier: data.service_tier, status: res.status, ...cost });
      const out = data.output_text || data.output?.flatMap((i) => i.content || []).map((c) => c.text || "").join("");
      if (!out) { lastError = new Error(`empty output (${data.status}, ${data.incomplete_details?.reason || "-"})`); continue; }
      const result = { output: JSON.parse(out), usage: cost, model: data.model, tier: data.service_tier };
      fs.mkdirSync(CACHE, { recursive: true });
      fs.writeFileSync(cacheFile, JSON.stringify(result));
      return { ...result, cached: false };
    } catch (error) {
      if (error.fatal || String(error.message).startsWith("refused")) throw error;
      lastError = error;
      await sleep(2000 * 2 ** attempt);
    }
  }
  throw lastError;
}

export async function embed(texts, { model = "text-embedding-3-small", label } = {}) {
  if (BUDGET > 0 && spent() >= BUDGET) throw new Error(`refused: budget $${BUDGET} reached`);
  const res = await fetch("https://api.openai.com/v1/embeddings", {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ model, input: texts })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`embeddings ${res.status}: ${JSON.stringify(data).slice(0, 300)}`);
  const tokens = data.usage?.prompt_tokens || 0;
  record({ label, model, tier: "default", status: 200, input: tokens, cached: 0, output: 0, reasoning: 0, usd: (tokens * PRICES.standard[model][0]) / 1e6 });
  return data.data.map((d) => d.embedding);
}

export async function mapConcurrent(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }));
  return results;
}
