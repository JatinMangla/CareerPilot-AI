#!/usr/bin/env node
/**
 * Which Gemini models can this API key actually use, and how do they behave?
 *
 * The model chains in lib/gemini.ts are "verified against the live free tier",
 * which means someone has to verify them. ListModels is not enough on its own:
 * a retired model still appears there and only fails at generateContent (that is
 * how gemini-2.5-flash went away), and a model can be listed yet answer 429
 * "limit 0" because the free tier does not include it at all.
 *
 * So this does both:
 *   node scripts/gemini-models.mjs            list what ListModels reports
 *   node scripts/gemini-models.mjs --probe    also send one tiny real request to
 *                                             each candidate: JSON schema +
 *                                             thinkingLevel, the exact shape the
 *                                             app sends, and report status,
 *                                             latency and whether thinking stuck
 *
 * The key is read from .env.local and never printed.
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASE = "https://generativelanguage.googleapis.com/v1beta/models";

/** Same .env.local parse as scripts/doctor.mjs — no dotenv dependency. */
function loadKey() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY;
  const file = join(ROOT, ".env.local");
  if (!existsSync(file)) return null;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (m && m[1] === "GEMINI_API_KEY") return m[2].trim().replace(/^["']|["']$/g, "");
  }
  return null;
}

const key = loadKey();
if (!key) {
  console.error("GEMINI_API_KEY is not set (checked the environment and .env.local).");
  process.exit(1);
}
const headers = { "Content-Type": "application/json", "x-goog-api-key": key };

/* ---------- ListModels ---------- */

const res = await fetch(`${BASE}?pageSize=1000`, { headers });
if (!res.ok) {
  console.error(`ListModels failed: HTTP ${res.status}`);
  console.error((await res.text()).slice(0, 500));
  process.exit(1);
}
const listed = ((await res.json()).models ?? [])
  .filter((m) => (m.supportedGenerationMethods ?? []).includes("generateContent"))
  .map((m) => ({
    id: m.name.replace(/^models\//, ""),
    input: m.inputTokenLimit,
    output: m.outputTokenLimit,
  }));

console.log(`ListModels: ${listed.length} models support generateContent\n`);
for (const m of listed) {
  console.log(`  ${m.id.padEnd(40)} in ${String(m.input).padStart(9)}  out ${String(m.output).padStart(7)}`);
}

if (!process.argv.includes("--probe")) {
  console.log("\nRe-run with --probe to send one real request to each candidate.");
  process.exit(0);
}

/* ---------- probe ---------- */

/**
 * Only the models worth putting in a chain. Pro-class models are listed on the
 * free tier but answer 429 with a zero quota, and the embedding / image / TTS
 * variants are not text generators.
 */
const candidates = listed
  .map((m) => m.id)
  .filter((id) => /flash|lite/.test(id))
  .filter((id) => !/image|tts|audio|native|embedding|live|thinking-exp/.test(id));

const schema = {
  type: "object",
  properties: { ok: { type: "boolean" }, word: { type: "string" } },
  required: ["ok", "word"],
};

async function probe(id) {
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: "Answer in JSON." }] },
    contents: [{ role: "user", parts: [{ text: 'Set ok true and word to "pong".' }] }],
    generationConfig: {
      maxOutputTokens: 512,
      thinkingConfig: { thinkingLevel: "low" },
      responseMimeType: "application/json",
      responseSchema: schema,
    },
  });
  const started = Date.now();
  let r;
  try {
    r = await fetch(`${BASE}/${id}:generateContent`, {
      method: "POST",
      headers,
      body,
      signal: AbortSignal.timeout(60_000),
    });
  } catch (e) {
    return { id, status: "ERR", ms: Date.now() - started, note: String(e.message || e).slice(0, 80) };
  }
  const ms = Date.now() - started;
  const text = await r.text();
  if (!r.ok) {
    let note = "";
    try {
      note = JSON.parse(text)?.error?.message ?? "";
    } catch {
      note = text;
    }
    // A model that rejects thinkingLevel is still usable with thinkingLevel: false.
    const thinkingRejected = /thinking/i.test(note) && r.status === 400;
    return { id, status: String(r.status), ms, note: (thinkingRejected ? "rejects thinkingLevel: " : "") + note.slice(0, 90) };
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { id, status: "200", ms, note: "unparseable envelope" };
  }
  const cand = parsed.candidates?.[0];
  const out = cand?.content?.parts?.map((p) => p.text).join("") ?? "";
  const usage = parsed.usageMetadata ?? {};
  const thought = usage.thoughtsTokenCount ?? 0;
  const ok = (() => {
    try {
      return JSON.parse(out)?.word === "pong";
    } catch {
      return false;
    }
  })();
  return {
    id,
    status: "200",
    ms,
    note: `${ok ? "json ok" : `finish=${cand?.finishReason ?? "?"}`}, thinking ${thought}t, out ${usage.candidatesTokenCount ?? 0}t`,
  };
}

console.log(`\nProbing ${candidates.length} candidates, one request each...\n`);
for (const id of candidates) {
  const r = await probe(id);
  console.log(`  ${r.id.padEnd(40)} ${r.status.padEnd(4)} ${String(r.ms).padStart(6)}ms  ${r.note}`);
  // Serial, with a pause: the free tier's per-minute limit is small, and a probe
  // that trips it would report 429 for healthy models.
  await new Promise((r2) => setTimeout(r2, 1500));
}
