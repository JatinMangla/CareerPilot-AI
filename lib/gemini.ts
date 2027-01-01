/**
 * Google Gemini provider — the only AI provider in this app.
 *
 * Reliability first. The free tier's newest models are heavily contended: at the
 * time of writing gemini-3.7-flash answered 0 of 3 requests (503 "experiencing
 * high demand", then 429), which took every "deep" task down with it. So each
 * tier is a CHAIN of models: on an overload or quota error we walk to the next
 * one instead of surfacing a failure. Quality steps down; the feature still works
 * — and the caller is told which model answered, so a step down is never silent.
 *
 * Also fixed here, because earlier versions got them wrong:
 *  - streaming genuinely streams (SSE) rather than blocking then dumping
 *  - JSON tasks enforce `responseSchema` instead of asking nicely in the prompt
 *  - thinking is bounded, so reasoning cannot consume the whole output budget
 *  - a stream that stops early (token limit, safety block, dropped connection)
 *    says so, instead of ending as if the text were complete
 *  - every call has a timeout, and stops when the browser that asked goes away
 *  - the key travels in a header, not the URL, where proxies and logs keep it
 */

import { getString, incrWithExpiry, kvConfigured } from "./kv";

const BASE = "https://generativelanguage.googleapis.com/v1beta/models";

/**
 * One non-streaming call may not take longer than this, and a stream may not go
 * this long without a token. The route's maxDuration is 300s. It has to be a gap
 * for streams, not a total: a long rewrite at high thinking can legitimately run
 * past 90s, and a total limit cut it off while tokens were still arriving.
 */
const CALL_TIMEOUT_MS = 90_000;
/**
 * A whole JSON answer at high thinking, which has no tokens to measure a gap by.
 * At 90s a slow but healthy deep model was cut off, the wait wasted, and the
 * answer written by a weaker model instead.
 */
const DEEP_CALL_TIMEOUT_MS = 150_000;
/**
 * For the whole chain. Four models at 90s each is longer than the route may run,
 * so in a bad spell the platform killed the request at 300s and the user got a
 * bare 504 rather than a message.
 */
const CHAIN_BUDGET_MS = 270_000;
/** Not worth starting another model with less than this left. */
const MIN_CALL_MS = 10_000;

export type Tier = "fast" | "standard" | "deep";

interface ModelSpec {
  id: string;
  /**
   * Not every model accepts `thinkingLevel` — the 2.5 era rejected it outright with
   * 400 INVALID_ARGUMENT. Nothing in the chains below is 2.5-era any more, but the
   * flag stays: it is the only safe way to pin an older model back into a chain.
   */
  thinkingLevel: boolean;
}

/**
 * Ordered fallback chains, verified against the live free tier.
 *   fast     — classification, judging, short interview turns
 *   standard — most work
 *   deep     — text that reaches an employer
 *
 * Chosen per requirement, not by version number:
 *
 *  - `deep` leads with gemini-4-hydrogen, the only Gemini 4 model with a free tier
 *    (carbon and neon are paid). It is the strongest model this app can reach, and
 *    deep is the lowest-volume tier — resume rewrites, cover letters, outreach — so
 *    it is where a small daily quota buys the most. It is deliberately absent from
 *    `standard`: spending a Gemini 4 quota on bulk work would starve the text that
 *    actually reaches an employer.
 *  - `standard` leads with gemini-3.8-flash, the newest stable Flash.
 *  - `fast` stays on Flash-Lite. A lite model is the right tool for bucketing an
 *    inbox 27 times a sync and for one-line interview turns; a larger model would be
 *    slower without being better at them.
 *  - gemini-3.5-flash is gone: Google now routes that id to gemini-3.6-flash, so
 *    naming both only bought a duplicate round trip on the way down.
 *  - gemini-3.1-flash-lite is still the terminal link of every chain. It is the least
 *    contended thing on the free tier, so it is the one most likely to answer when
 *    nothing else will. Its announced shutdown is 2027-05-07 and gemini-3.5-flash-lite
 *    is the named replacement, which is why that one now sits above it.
 *  - The terminal link used to be gemini-2.5-flash, which is retired: it still appears
 *    in ListModels, but generateContent answers 404 "no longer available to new users".
 *    That made every chain end in a non-transient error the moment the newer models
 *    were contended — the exact case the chain exists to survive.
 *
 * On 2026-11-01 gemini-3.8-flash timed out on 2 of 3 trial calls, which is why it was
 * not the lead model then. Contention on a new model eases, and what makes leading
 * with it affordable now is the cooldown below: one slow call parks a model for ten
 * minutes instead of every call paying for it. Re-trial with
 * `node scripts/gemini-models.mjs --probe` before reordering any of this.
 */
const CHAINS: Record<Tier, { thinking: "low" | "high"; models: ModelSpec[] }> = {
  fast: {
    thinking: "low",
    models: [
      { id: "gemini-3.5-flash-lite", thinkingLevel: true },
      { id: "gemini-3.1-flash-lite", thinkingLevel: true },
    ],
  },
  standard: {
    thinking: "low",
    models: [
      { id: "gemini-3.8-flash", thinkingLevel: true },
      { id: "gemini-3.6-flash", thinkingLevel: true },
      { id: "gemini-3.5-flash-lite", thinkingLevel: true },
      { id: "gemini-3.1-flash-lite", thinkingLevel: true },
    ],
  },
  deep: {
    thinking: "high",
    models: [
      { id: "gemini-4-hydrogen", thinkingLevel: true },
      { id: "gemini-3.8-flash", thinkingLevel: true },
      { id: "gemini-3.6-flash", thinkingLevel: true },
      { id: "gemini-3.1-flash-lite", thinkingLevel: true },
    ],
  },
};

/**
 * Free-tier quota is per project and per minute as well as per day, so a 429 or a
 * timeout from one model repeats for a while. Remembering that in-process is what
 * makes it affordable to lead a chain with a newer, more contended model: the first
 * call pays the wasted round trip, the next ten minutes of calls do not.
 *
 * A cooling model is moved to the BACK of its chain, never dropped — if everything
 * is cooling, the chain still runs as written. Instances are short-lived on Vercel,
 * so this only ever helps a warm one; nothing depends on it being durable.
 */
const COOLDOWN_MS = 10 * 60_000;
const cooling = new Map<string, number>();

function markCooling(id: string, status: number): void {
  // 404 is how Google retires a model, not a blip — park it for much longer.
  const ms = status === 404 ? 60 * 60_000 : COOLDOWN_MS;
  cooling.set(id, Date.now() + ms);
}

function isCooling(id: string): boolean {
  const until = cooling.get(id);
  if (until === undefined) return false;
  if (until > Date.now()) return true;
  cooling.delete(id);
  return false;
}

/** The chain with any cooling model moved to the back. Same models, new order. */
function order(models: ModelSpec[]): ModelSpec[] {
  const ready = models.filter((m) => !isCooling(m.id));
  if (!ready.length || ready.length === models.length) return models;
  return [...ready, ...models.filter((m) => isCooling(m.id))];
}

/**
 * Models that answered 400 INVALID_ARGUMENT on `thinkingConfig`. The per-model
 * `thinkingLevel` flag covers the models we already know about; this covers the one
 * we do not — a model newly added to a chain whose thinking levels are not the two
 * this app sends. Without it a single 400 took the whole tier down, because a 400 is
 * neither transient nor the next model's problem, so the chain stops on it.
 */
const noThinking = new Set<string>();

/** A 400 that is about thinking, and so worth one retry without it. */
function rejectedThinking(status: number, body: string): boolean {
  return status === 400 && /thinking/i.test(body);
}

/**
 * Clears the in-process model health above. The tests need it: they share one
 * module instance, so a cooldown left by one test would reorder another's chain and
 * the suite would depend on its own order.
 */
export function resetModelHealth(): void {
  cooling.clear();
  noThinking.clear();
}

function chainFor(tier: Tier = "standard") {
  const c = CHAINS[tier] ?? CHAINS.standard;
  const override = process.env.GEMINI_MODEL;
  if (override) {
    return { thinking: c.thinking, models: [{ id: override, thinkingLevel: true }] };
  }
  return c;
}

/* ---------- usage counting ---------- */

/** Gemini's free-tier daily quotas reset at midnight Pacific time, not local time. */
export function pacificDay(d = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(d);
}

const usageKey = () => `cp:usage:gemini:${pacificDay()}`;

/**
 * Counts every request actually sent to Gemini — fallbacks and retries included,
 * which the old per-device, per-click counter could not see. Fails open.
 */
async function countCall(): Promise<void> {
  if (!kvConfigured()) return;
  try {
    await incrWithExpiry(usageKey(), 60 * 60 * 48);
  } catch {
    /* counting must never break a call */
  }
}

/** Today's count, for the response header. Null when there is no Redis to ask. */
export async function usageToday(): Promise<number | null> {
  if (!kvConfigured()) return null;
  try {
    return Number(await getString(usageKey())) || 0;
  } catch {
    return null;
  }
}

/* ---------- requests ---------- */

/**
 * Gemini's responseSchema is an OpenAPI subset — it rejects JSON Schema keywords
 * like `additionalProperties`. Strip what it will not accept.
 */
function toGeminiSchema(schema: any): any {
  if (Array.isArray(schema)) return schema.map(toGeminiSchema);
  if (!schema || typeof schema !== "object") return schema;
  const out: any = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === "additionalProperties" || k === "$schema") continue;
    if (k === "properties" && v && typeof v === "object") {
      out.properties = Object.fromEntries(
        Object.entries(v as Record<string, any>).map(([pk, pv]) => [pk, toGeminiSchema(pv)])
      );
    } else if (k === "items") {
      out.items = toGeminiSchema(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function requestBody(
  spec: ModelSpec,
  system: string,
  user: string,
  maxTokens: number,
  thinking: "low" | "high",
  schema?: Record<string, any>
) {
  const generationConfig: Record<string, any> = { maxOutputTokens: maxTokens };
  // Thinking tokens count against maxOutputTokens; leaving this unbounded is how
  // the old build returned empty candidates with finishReason MAX_TOKENS.
  if (spec.thinkingLevel && !noThinking.has(spec.id)) {
    generationConfig.thinkingConfig = { thinkingLevel: thinking };
  }
  if (schema) {
    generationConfig.responseMimeType = "application/json";
    generationConfig.responseSchema = toGeminiSchema(schema);
  }
  return JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts: [{ text: user }] }],
    generationConfig,
  });
}

function headers(key: string) {
  return { "Content-Type": "application/json", "x-goog-api-key": key };
}

/** The caller's abort signal combined with a per-call timeout. */
function callSignal(ms: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(Math.max(1, ms));
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/** Overload / quota conditions worth retrying or falling back from. */
function isTransient(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

/**
 * Failures the next model in the chain may not have. 404 is not transient, but it
 * is how Google retires a model, and it must not end the chain: when 2.5-flash
 * went, every tier that still named it stopped dead even though later links were
 * healthy. It is not worth retrying on the same model, which is why this is
 * separate from isTransient.
 */
function tryNextModel(status: number): boolean {
  return isTransient(status) || status === 404;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function apiError(status: number, body: string): Error {
  if (/^truncated/.test(body)) {
    return Object.assign(
      new Error("The AI ran out of room before finishing. Try again, or shorten what you sent."),
      { status: 502 }
    );
  }
  if (status === 429) {
    return Object.assign(
      new Error(
        "Every AI model is rate-limited right now. Short limits clear in a minute or two; the daily one resets in the early afternoon, India time."
      ),
      { status }
    );
  }
  if (status === 400 && /API key/i.test(body)) {
    return Object.assign(new Error("Google rejected the AI key. Create a new one at aistudio.google.com/apikey, set it as GEMINI_API_KEY, and redeploy."), { status });
  }
  if (status === 408 || status === 504) {
    return Object.assign(new Error("The AI took too long to answer. Try again."), { status: 504 });
  }
  if (status === 503 || status === 500 || status === 502) {
    return Object.assign(new Error("Every AI model is busy right now. Try again in a moment."), { status });
  }
  if (status === 404) {
    return Object.assign(
      new Error("None of the configured AI models is available any more. They are listed in lib/gemini.ts."),
      { status: 502 }
    );
  }
  console.error("[gemini] request refused", { status, body: body.slice(0, 300) });
  return Object.assign(
    new Error(
      status === 401 || status === 403
        ? "Google refused the GEMINI_API_KEY. Check that the key is active and has access to the Gemini API."
        : `The AI could not process this request (error ${status}). Try again with less text.`
    ),
    { status }
  );
}

type CallResult =
  | { ok: true; data: any }
  | { ok: false; status: number; body: string };

/**
 * Calls one model, retrying transient failures before giving up on it. Takes a
 * builder rather than a payload because the thinking retry below has to send a
 * different body, not the same one again.
 */
async function callModel(
  spec: ModelSpec,
  build: () => string,
  key: string,
  timeoutMs: number,
  deadline: number,
  signal?: AbortSignal,
  attempts = 2
): Promise<CallResult> {
  let last: CallResult = { ok: false, status: 0, body: "" };
  let budget = attempts;
  for (let i = 1; i <= budget; i++) {
    void countCall();
    let res: Response;
    try {
      res = await fetch(`${BASE}/${spec.id}:generateContent`, {
        method: "POST",
        headers: headers(key),
        body: build(),
        signal: callSignal(Math.min(timeoutMs, deadline - Date.now()), signal),
      });
      // Inside the try: the timeout also covers reading the body, and escaping
      // from here reached the user as a raw "operation was aborted".
      if (res.ok) return { ok: true, data: await res.json() };
    } catch (err: any) {
      if (signal?.aborted) throw err; // the browser left — stop the whole chain
      // Timed out: treat as overload and move down the chain.
      last = { ok: false, status: 504, body: "timed out" };
      break;
    }

    const body = await res.text().catch(() => "");
    last = { ok: false, status: res.status, body };
    if (rejectedThinking(res.status, body) && !noThinking.has(spec.id)) {
      noThinking.add(spec.id);
      console.error("[gemini] model rejected thinkingConfig, retrying without it", {
        model: spec.id,
      });
      budget++; // a genuinely different request, so it does not spend a retry
      continue;
    }
    if (!isTransient(res.status)) break; // a real error — don't spend the chain on it
    // A 429 is a quota decision, not a blip: the same model will say no again, so
    // move to the next model instead of waiting on this one.
    if (res.status === 429) break;
    if (i < budget) await sleep(600 * i);
  }
  return last;
}

export interface Generated {
  text: string;
  model: string;
  /** True when the tier's first-choice model did not answer. */
  fallback: boolean;
}

async function generate(
  system: string,
  user: string,
  maxTokens: number,
  tier: Tier,
  schema?: Record<string, any>,
  signal?: AbortSignal
): Promise<Generated> {
  const key = process.env.GEMINI_API_KEY!;
  const { models, thinking } = chainFor(tier);
  let lastStatus = 0;
  let lastBody = "";

  // `fallback` means the tier's first-choice model did not answer, which is not the
  // same as "not the first one tried" once a cooling model has been moved back.
  const preferred = models[0]?.id;
  const deadline = Date.now() + CHAIN_BUDGET_MS;

  for (const spec of order(models)) {
    if (deadline - Date.now() < MIN_CALL_MS) throw apiError(504, "out of time");
    const result = await callModel(
      spec,
      () => requestBody(spec, system, user, maxTokens, thinking, schema),
      key,
      tier === "deep" ? DEEP_CALL_TIMEOUT_MS : CALL_TIMEOUT_MS,
      deadline,
      signal
    );

    if (!result.ok) {
      lastStatus = result.status;
      lastBody = result.body;
      if (tryNextModel(result.status)) {
        markCooling(spec.id, result.status);
        console.error("[gemini] model unavailable, falling back", {
          model: spec.id,
          status: result.status,
        });
        continue;
      }
      throw apiError(result.status, result.body);
    }
    cooling.delete(spec.id);

    const cand = result.data?.candidates?.[0];
    const text: string =
      cand?.content?.parts?.map((p: any) => p.text || "").join("") || "";
    const finish: string | undefined = cand?.finishReason;
    // Half a JSON document is worth nothing, and it used to surface as "malformed
    // data, try again" — which fails the same way every time. Plain text is left
    // to the caller, which can show what arrived.
    const truncated = !!schema && !!finish && finish !== "STOP";
    if (text && !truncated) return { text, model: spec.id, fallback: spec.id !== preferred };

    // Empty or cut off: usually the output budget was consumed by thinking, or a
    // safety block. Both are worth one attempt on the next model down.
    const reason = finish || result.data?.promptFeedback?.blockReason || "unknown";
    console.error("[gemini] unusable response, falling back", { model: spec.id, reason, truncated });
    lastStatus = 502;
    lastBody = truncated ? `truncated (${reason})` : `empty response (${reason})`;
  }

  throw apiError(lastStatus || 502, lastBody || "no model returned a response");
}

export async function geminiText(
  system: string,
  user: string,
  maxTokens: number,
  tier: Tier = "standard",
  signal?: AbortSignal
): Promise<string> {
  return (await generate(system, user, maxTokens, tier, undefined, signal)).text;
}

/** Schema-enforced JSON. Throws only once every model in the chain has failed. */
export async function geminiJson(
  system: string,
  user: string,
  maxTokens: number,
  schema: Record<string, any>,
  tier: Tier = "standard",
  signal?: AbortSignal
): Promise<{ json: string; model: string; fallback: boolean }> {
  const { text: raw, model, fallback } = await generate(
    system,
    user,
    maxTokens,
    tier,
    schema,
    signal
  );
  const cleaned = raw.replace(/^```(?:json)?/m, "").replace(/```\s*$/m, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  const candidate = start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
  try {
    JSON.parse(candidate);
  } catch {
    console.error("[gemini] unparseable JSON", { model, preview: candidate.slice(0, 200) });
    throw new Error("The AI returned malformed data. Try again.");
  }
  return { json: candidate, model, fallback };
}

/**
 * Stream trailer. Every stream ends with exactly one marker line, which
 * lib/aiClient.ts strips before the text reaches a page:
 *   [[CP_META:{"model":…,"fallback":…,"finish":"STOP"}]]   ended normally
 *   [[CP_META:{…,"finish":"MAX_TOKENS"}]]                  cut off — incomplete
 *   [[CP_ERROR:message]]                                   failed
 * A stream with no marker at all was cut off in transit, and is incomplete too.
 * Errors used to arrive as ordinary text with HTTP 200, so a page could save
 * "[AI error: …]" as your resume.
 */
export const STREAM_META = "[[CP_META:";
export const STREAM_ERROR = "[[CP_ERROR:";

/**
 * Token-by-token streaming over SSE, with the same model fallback: if the first
 * model is overloaded we switch before anything has been emitted.
 */
export function geminiStream(
  system: string,
  user: string,
  maxTokens: number,
  tier: Tier = "standard",
  signal?: AbortSignal
): ReadableStream<Uint8Array> {
  const key = process.env.GEMINI_API_KEY!;
  const { models, thinking } = chainFor(tier);
  const encoder = new TextEncoder();
  // Cancelled when the browser disconnects, so an abandoned stream stops
  // spending quota instead of running to the end for nobody.
  const upstream = new AbortController();
  signal?.addEventListener("abort", () => upstream.abort());

  return new ReadableStream({
    async start(controller) {
      let emitted = false;
      let lastStatus = 0;
      const fail = (message: string) => {
        controller.enqueue(encoder.encode(`\n\n${STREAM_ERROR}${message.replace(/\]\]/g, "]")}]]`));
        controller.close();
      };

      const preferred = models[0]?.id;
      const chain = order(models);
      const deadline = Date.now() + CHAIN_BUDGET_MS;

      for (let index = 0; index < chain.length; index++) {
        if (emitted) break;
        if (deadline - Date.now() < MIN_CALL_MS) {
          lastStatus = 504;
          break;
        }
        const spec = chain[index];
        let finish = "";
        // Fires when nothing has arrived for CALL_TIMEOUT_MS. Rearmed per read.
        const stalled = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const arm = () => {
          clearTimeout(timer);
          // Once text is flowing only the gap matters; before that, so does the chain.
          const ms = emitted ? CALL_TIMEOUT_MS : Math.min(CALL_TIMEOUT_MS, Math.max(1, deadline - Date.now()));
          timer = setTimeout(() => stalled.abort(), ms);
        };

        const readFrame = (frame: string) => {
          const line = frame.split(/\r?\n/).find((l) => l.startsWith("data:"));
          if (!line) return;
          const payload = line.slice(5).trim();
          if (!payload || payload === "[DONE]") return;
          try {
            const json = JSON.parse(payload);
            const cand = json?.candidates?.[0];
            if (cand?.finishReason) finish = cand.finishReason;
            if (json?.promptFeedback?.blockReason) finish = json.promptFeedback.blockReason;
            const chunk = cand?.content?.parts?.map((p: any) => p.text || "").join("") || "";
            if (chunk) {
              emitted = true;
              controller.enqueue(encoder.encode(chunk));
            }
          } catch {
            /* a frame cut short by a dropped connection — `finish` then stays unset */
          }
        };

        try {
          void countCall();
          arm();
          const res = await fetch(`${BASE}/${spec.id}:streamGenerateContent?alt=sse`, {
            method: "POST",
            headers: headers(key),
            body: requestBody(spec, system, user, maxTokens, thinking),
            signal: AbortSignal.any([upstream.signal, stalled.signal]),
          });

          if (!res.ok || !res.body) {
            lastStatus = res.status;
            const body = await res.text().catch(() => "");
            if (rejectedThinking(res.status, body) && !noThinking.has(spec.id)) {
              noThinking.add(spec.id);
              console.error("[gemini] stream model rejected thinkingConfig, retrying without it", {
                model: spec.id,
              });
              index--; // the same model again, now without thinkingConfig
              continue;
            }
            if (tryNextModel(res.status)) {
              markCooling(spec.id, res.status);
              console.error("[gemini] stream model unavailable, falling back", {
                model: spec.id,
                status: res.status,
              });
              continue;
            }
            throw apiError(res.status, body);
          }
          cooling.delete(spec.id);

          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";

          for (;;) {
            arm();
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });

            const frames = buffer.split(/\r?\n\r?\n/);
            buffer = frames.pop() ?? "";
            frames.forEach(readFrame);
          }
          // The last frame need not end in a blank line, and it is the one that
          // carries finishReason.
          readFrame(buffer);

          if (emitted) {
            // No finishReason means the connection ended, not the answer. This
            // used to read as STOP, so a dropped stream could be saved as a resume.
            const meta = { model: spec.id, fallback: spec.id !== preferred, finish: finish || "DROPPED" };
            controller.enqueue(encoder.encode(`\n${STREAM_META}${JSON.stringify(meta)}]]`));
            controller.close();
            return;
          }
          // Connected but produced nothing (blocked, or thinking ate the budget):
          // worth one attempt on the next model down.
          console.error("[gemini] empty stream, falling back", { model: spec.id, finish });
        } catch (err: any) {
          if (upstream.signal.aborted) {
            controller.close();
            return;
          }
          console.error("[gemini] stream failed", { model: spec.id, err: err?.message });
          if (emitted) {
            // Part of the text is already on the user's screen; mark it cut off.
            const meta = { model: spec.id, fallback: spec.id !== preferred, finish: "ERROR" };
            controller.enqueue(encoder.encode(`\n${STREAM_META}${JSON.stringify(meta)}]]`));
            controller.close();
            return;
          }
          // A real API error ends here. A timeout or a dropped connection has no
          // status, and the next model may well answer: JSON tasks already walked
          // the chain for these, streams gave up on the first.
          if (typeof err?.status === "number") return fail(err.message);
          lastStatus = 504;
          // A model that stalled mid-stream is the expensive kind of unavailable:
          // the next caller should not wait the same 90s to find that out.
          markCooling(spec.id, 504);
        } finally {
          clearTimeout(timer);
        }
      }

      fail(
        lastStatus === 429
          ? "Every AI model is rate-limited right now — the free tier resets daily. Try again shortly."
          : lastStatus === 504
          ? "The AI took too long to answer. Try again."
          : "Every AI model is busy right now. Please try again in a moment."
      );
    },
    cancel() {
      upstream.abort();
    },
  });
}
