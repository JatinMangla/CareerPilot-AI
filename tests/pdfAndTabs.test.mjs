import { test } from "node:test";
import assert from "node:assert/strict";
import { lib } from "./helpers.mjs";

const { pdfSafe, stripMarkdown } = lib("pdfText");
const { openTabs } = lib("openTabs");

test("characters the PDF fonts would garble become plain text", () => {
  assert.equal(pdfSafe("₹12 LPA → ≥ 90% ✓"), "INR 12 LPA -> >= 90% ");
  assert.equal(pdfSafe("₹ 12"), "INR 12");
  assert.equal(pdfSafe("non\u2011breaking\u00a0space\u200b"), "non-breaking space");
  assert.equal(pdfSafe("Łódź 🚀"), "Lódz ");
});

test("characters the fonts do have are left alone", () => {
  const ok = "José – “quoted” • 5€ — naïve…\nnext line";
  assert.equal(pdfSafe(ok), ok);
});

test("markdown markers are removed, other asterisks and underscores kept", () => {
  assert.equal(stripMarkdown("**React** and `Redux`"), "React and Redux");
  assert.equal(stripMarkdown("snake_case__name 5 * 3"), "snake_case__name 5 * 3");
});

test("an opened tab is counted as opened, with its opener cut", (t) => {
  const tabs = [{ opener: 1 }, null];
  const calls = [];
  globalThis.window = { open: (...args) => (calls.push(args), tabs.shift()) };
  t.after(() => delete globalThis.window);
  const first = tabs[0];
  assert.deepEqual(openTabs(["https://a.example/1", "https://a.example/2", "javascript:alert(1)"]), {
    opened: 1,
    blocked: 1,
  });
  assert.equal(first.opener, null);
  // "noopener" in the features makes the browser return null for a tab that opened.
  assert.ok(calls.every((c) => !/noopener|noreferrer/.test(c[2] || "")));
});
