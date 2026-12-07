import { test } from "node:test";
import assert from "node:assert/strict";
import { lib } from "./helpers.mjs";

const { queueStage, kitStage, stageInfo, applySummary, nextApplyAction } =
  lib("applyStatus");

test("every Auto-Pilot status maps to a stage", () => {
  assert.equal(queueStage({ status: "planning" }), "preparing");
  assert.equal(queueStage({ status: "needs_approval" }), "needs_you");
  assert.equal(queueStage({ status: "approved" }), "ready");
  // Exported is a side-channel download, not progress toward being sent.
  assert.equal(queueStage({ status: "exported" }), "ready");
  assert.equal(queueStage({ status: "opened" }), "opened");
  assert.equal(queueStage({ status: "submitted" }), "submitted");
  assert.equal(queueStage({ status: "failed" }), "failed");
});

test("a kit is only 'opened' once it has been handed over", () => {
  assert.equal(kitStage({ status: "prepared" }), "ready");
  assert.equal(kitStage({ status: "prepared", openedAt: 123 }), "opened");
  assert.equal(kitStage({ status: "applied" }), "submitted");
  // Still submitted even though it was also opened.
  assert.equal(kitStage({ status: "applied", openedAt: 123 }), "submitted");
});

test("only a human-confirmed send reads as submitted", () => {
  const sent = stageInfo("submitted").label.toLowerCase();
  assert.match(sent, /you submitted/);
  // No stage may claim the app sent something.
  for (const s of ["preparing", "needs_you", "ready", "opened", "failed"]) {
    assert.doesNotMatch(stageInfo(s).label.toLowerCase(), /submitted/);
  }
});

test("no stage label or next step suggests automatic submission", () => {
  for (const s of ["preparing", "needs_you", "ready", "opened", "submitted", "failed"]) {
    const info = stageInfo(s);
    assert.equal(info.stage, s);
    assert.ok(info.label.length > 0 && info.next.length > 0);
    assert.doesNotMatch(`${info.label} ${info.next}`, /applied for you|submitted for you|auto-submit/i);
  }
});

test("the summary counts both lists together", () => {
  const s = applySummary(
    [
      { status: "needs_approval" },
      { status: "approved" },
      { status: "exported" },
      { status: "submitted" },
      { status: "failed" },
    ],
    [
      { status: "prepared" },
      { status: "prepared", openedAt: 1 },
      { status: "applied" },
    ]
  );
  assert.deepEqual(s, {
    preparing: 0,
    needsYou: 1,
    ready: 3,
    opened: 1,
    submitted: 2,
    failed: 1,
    total: 8,
  });
});

test("an empty pipeline counts nothing", () => {
  assert.deepEqual(applySummary([], []), {
    preparing: 0,
    needsYou: 0,
    ready: 0,
    opened: 0,
    submitted: 0,
    failed: 0,
    total: 0,
  });
});

const summary = (over = {}) => applySummary([], []) && { ...applySummary([], []), ...over };

test("next action puts your answer first, then confirming, then opening", () => {
  assert.match(
    nextApplyAction(summary({ needsYou: 2, opened: 3, ready: 4 }), 10).headline,
    /^Answer the questions on 2 jobs below$/
  );
  // Singular, because "Answer 1 question set below" was the plural bug's twin.
  assert.match(
    nextApplyAction(summary({ needsYou: 1 }), 0).headline,
    /^Answer the questions on 1 job below$/
  );
  // Confirming beats opening more: an unconfirmed batch is what makes the
  // record untrustworthy.
  assert.match(nextApplyAction(summary({ opened: 3, ready: 4 }), 10).headline, /Confirm the 3/);
  assert.match(nextApplyAction(summary({ ready: 4 }), 10).headline, /Open 4/);
  assert.match(nextApplyAction(summary(), 10).headline, /Prepare applications for 10/);
});

test("with nothing anywhere it sends you to find jobs", () => {
  const next = nextApplyAction(summary(), 0);
  assert.equal(next.href, "/jobs");
  assert.match(next.headline, /Find jobs/);
});

test("singular and plural both read correctly", () => {
  assert.match(nextApplyAction(summary({ ready: 1 }), 0).headline, /Open 1 ready application$/);
  assert.match(nextApplyAction(summary({ ready: 2 }), 0).headline, /applications$/);
  assert.match(nextApplyAction(summary(), 1).headline, /1 matched job$/);
});
