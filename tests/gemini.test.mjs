import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { lib } from "./helpers.mjs";

const { geminiJson, geminiStream, STREAM_META, resetModelHealth } = lib("gemini");

const realFetch = globalThis.fetch;
const schema = { type: "object", properties: { ok: { type: "boolean" } } };

beforeEach(() => {
  process.env.GEMINI_API_KEY = "test";
  delete process.env.GEMINI_MODEL;
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.KV_REST_API_URL;
  // The chain logs each fallback; that is expected noise here.
  console.error = () => {};
  // Cooldowns and thinking-support findings live for the life of the module, so one
  // test's failing model would reorder the next test's chain.
  resetModelHealth();
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Answers each call in turn, recording which model it asked for. */
function script(...answers) {
  const models = [];
  globalThis.fetch = async (url) => {
    models.push(/models\/([^:]+):/.exec(String(url))?.[1]);
    const next = answers[Math.min(models.length - 1, answers.length - 1)];
    if (next instanceof Error) throw next;
    return typeof next === "function" ? next() : next;
  };
  return models;
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const answer = (text, finishReason = "STOP") =>
  json({ candidates: [{ content: { parts: [{ text }] }, finishReason }] });

function sse(frames, end = "\n\n") {
  return new Response(frames.map((f) => `data: ${JSON.stringify(f)}`).join("\n\n") + end, { status: 200 });
}
const token = (text, finishReason) => ({
  candidates: [{ content: { parts: [{ text }] }, ...(finishReason ? { finishReason } : {}) }],
});

async function readAll(stream) {
  return new Response(stream).text();
}

test("a retired model does not end the chain", async () => {
  const models = script(json({ error: { message: "no longer available" } }, 404), answer('{"ok":true}'));
  const out = await geminiJson("s", "u", 100, schema, "standard");
  assert.equal(out.json, '{"ok":true}');
  assert.equal(out.fallback, true);
  assert.equal(models.length, 2);
  assert.notEqual(models[0], models[1]);
});

test("a real request error stops at once", async () => {
  const models = script(json({ error: { message: "bad schema" } }, 400));
  await assert.rejects(geminiJson("s", "u", 100, schema, "standard"), /could not process this request/);
  assert.equal(models.length, 1);
});

test("truncated JSON tries the next model instead of failing as malformed", async () => {
  const models = script(answer('{"ok":tr', "MAX_TOKENS"), answer('{"ok":true}'));
  const out = await geminiJson("s", "u", 100, schema, "standard");
  assert.equal(out.json, '{"ok":true}');
  assert.equal(models.length, 2);
});

test("every model truncating says so plainly", async () => {
  script(() => answer('{"ok":tr', "MAX_TOKENS"));
  await assert.rejects(geminiJson("s", "u", 100, schema, "standard"), /ran out of room/);
});

test("every model timing out reads as a timeout, not a status code", async () => {
  script(new DOMException("timed out", "TimeoutError"));
  await assert.rejects(geminiJson("s", "u", 100, schema, "standard"), /took too long/);
});

test("the chain stops with a message before the platform would kill the request", async (t) => {
  const start = Date.now();
  let clock = start;
  t.mock.method(Date, "now", () => clock);
  let calls = 0;
  script(() => {
    calls++;
    clock += 140_000; // each model takes over two minutes, then times out
    throw new DOMException("timed out", "TimeoutError");
  });
  await assert.rejects(geminiJson("s", "u", 100, { type: "object" }, "deep"), /took too long/);
  assert.equal(calls, 2);
});

test("a finished stream ends with a STOP trailer", async () => {
  script(sse([token("Hello "), token("world", "STOP")]));
  const out = await readAll(geminiStream("s", "u", 100, "deep"));
  assert.match(out, /^Hello world\n/);
  assert.match(out, /"finish":"STOP"/);
});

test("an upstream that ends without a finishReason is not marked complete", async () => {
  script(sse([token("Half a resu")]));
  const out = await readAll(geminiStream("s", "u", 100, "deep"));
  assert.ok(out.includes(STREAM_META));
  assert.match(out, /"finish":"DROPPED"/);
});

test("the final frame counts even with no trailing blank line", async () => {
  script(sse([token("Done", "STOP")], ""));
  const out = await readAll(geminiStream("s", "u", 100, "deep"));
  assert.match(out, /"finish":"STOP"/);
});

test("a stream that fails before its first token tries the next model", async () => {
  const models = script(new TypeError("fetch failed"), sse([token("Hi", "STOP")]));
  const out = await readAll(geminiStream("s", "u", 100, "deep"));
  assert.match(out, /^Hi\n/);
  assert.equal(models.length, 2);
});

test("a stream on a retired model falls through too", async () => {
  const models = script(json({}, 404), sse([token("Hi", "STOP")]));
  const out = await readAll(geminiStream("s", "u", 100, "deep"));
  assert.match(out, /^Hi\n/);
  assert.equal(models.length, 2);
});

test("a model that rejects thinkingLevel is retried without it, not abandoned", async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({
      model: /models\/([^:]+):/.exec(String(url))?.[1],
      body: JSON.parse(init.body),
    });
    return calls.length === 1
      ? json({ error: { message: "thinkingLevel is not supported by this model" } }, 400)
      : answer('{"ok":true}');
  };
  const out = await geminiJson("s", "u", 100, schema, "deep");
  assert.equal(out.json, '{"ok":true}');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].model, calls[1].model); // the same model, asked differently
  assert.ok(calls[0].body.generationConfig.thinkingConfig);
  assert.equal(calls[1].body.generationConfig.thinkingConfig, undefined);
  assert.equal(out.fallback, false); // still the tier's first choice
});

test("a model that has just failed is moved to the back of the chain", async () => {
  const first = script(json({ error: { message: "quota" } }, 429), answer('{"ok":true}'));
  await geminiJson("s", "u", 100, schema, "standard");
  assert.equal(first.length, 2);

  // The next call should not pay for that 429 again.
  const second = script(answer('{"ok":true}'));
  const out = await geminiJson("s", "u", 100, schema, "standard");
  assert.equal(second.length, 1);
  assert.equal(second[0], first[1]);
  assert.equal(out.fallback, true); // not the tier's first choice, and says so
});

test("when every model is cooling the chain still runs in order", async () => {
  script(json({ error: { message: "quota" } }, 429));
  await assert.rejects(geminiJson("s", "u", 100, schema, "fast"), /rate-limited/);

  const again = script(answer('{"ok":true}'));
  const out = await geminiJson("s", "u", 100, schema, "fast");
  assert.equal(again.length, 1);
  assert.equal(out.fallback, false); // nothing is healthier, so nothing is reordered
});
