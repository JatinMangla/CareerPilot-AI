import { test } from "node:test";
import assert from "node:assert/strict";
import { lib } from "./helpers.mjs";

const { funnelOf, medianDaysToReply, withOutcome } = lib("outcomes");
const { nextApplyAction, applySummary } = lib("applyStatus");
const { keepVersions } = lib("store");

const DAY = 86_400_000;
const sent = { outcome: "applied", appliedAt: 0 };

test("an interview that ends in a rejection still counts as a reply and an interview", () => {
  let a = withOutcome(sent, "replied", 2 * DAY);
  a = withOutcome(a, "interview", 9 * DAY);
  a = withOutcome(a, "rejected", 20 * DAY);
  const f = funnelOf([a]);
  assert.deepEqual([f.replied, f.interview, f.rejected], [1, 1, 1]);
  assert.equal(medianDaysToReply([a]), 2);
});

test("a plain rejection is not a reply", () => {
  const f = funnelOf([withOutcome(sent, "rejected", DAY)]);
  assert.deepEqual([f.applied, f.replied, f.rejected], [1, 0, 1]);
});

test("a stage picked by mistake can be corrected", () => {
  const a = withOutcome(withOutcome(sent, "offer", DAY), "applied", DAY);
  assert.deepEqual([funnelOf([a]).offer, funnelOf([a]).replied], [0, 0]);
  assert.equal(medianDaysToReply([a]), null);
});

test("applications recorded before history existed are still counted", () => {
  const old = { outcome: "interview", appliedAt: 0, outcomeAt: 4 * DAY };
  assert.equal(funnelOf([old]).interview, 1);
  assert.equal(medianDaysToReply([old]), 4);
});

test("the next step links to the tab that has the work", () => {
  const kits = [{ jobId: "1", status: "prepared", openedAt: 5 }];
  assert.equal(nextApplyAction(applySummary([], kits), 0, applySummary([], [])).href, "/apply?tab=kits#confirm");
});

test("the resume history keeps the original", () => {
  const all = Array.from({ length: 20 }, (_, i) => i);
  const kept = keepVersions(all);
  assert.equal(kept.length, 15);
  assert.equal(kept[0], 0);
  assert.equal(kept.at(-1), 19);
});
