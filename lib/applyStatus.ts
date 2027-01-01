/**
 * One plain-English answer to "what has actually been applied to?".
 *
 * Applications live in two lists with two different vocabularies: Auto-Pilot's
 * queue (`cp_queue`, QueueStatus: planning/needs_approval/approved/exported/
 * opened/submitted/failed) and Apply Kits (`cp_apps`, status prepared/applied
 * plus an `openedAt` stamp). Both were shown with their internal words, in
 * separate tabs, with no total anywhere — so the honest question "which of
 * these did the AI send, and which still need me?" had no answer on screen.
 * That is what made the pipeline feel like it might be submitting by itself.
 *
 * This module is the single mapping both tabs render from. It is pure so the
 * wording and the counts are covered by tests/applyStatus.test.mjs: the
 * promise "nothing is submitted for you" is only credible if the status next
 * to each job is right, every time.
 *
 * `submitted` means exactly one thing everywhere: the user told us they
 * pressed Submit. Nothing else in the app can set it.
 */

import type { PreparedApplication, QueuedApplication } from "./types";

export type ApplyStage =
  /** An AI call is still running for it. */
  | "preparing"
  /** Blocked on a human answer — a claim the resume does not support yet. */
  | "needs_you"
  /** Fully prepared. The next move is the user opening it and submitting. */
  | "ready"
  /** Handed to the user in a browser tab; we do not know if they sent it. */
  | "opened"
  /** The user confirmed they pressed Submit. */
  | "submitted"
  /** Preparation failed; the job is selectable again. */
  | "failed";

export interface StageInfo {
  stage: ApplyStage;
  /** Badge text. Says who acts, never just a state name. */
  label: string;
  /** Maps to the badge-* classes in globals.css. */
  tone: "amber" | "green" | "blue" | "red";
  /** The one thing to do about this item now. */
  next: string;
}

const STAGES: Record<ApplyStage, Omit<StageInfo, "stage">> = {
  preparing: {
    label: "AI is preparing it",
    tone: "blue",
    next: "Nothing to do — the tailoring pass is still running.",
  },
  needs_you: {
    label: "Needs your yes/no",
    tone: "amber",
    next: "Answer the questions below. It cannot be applied for until you do.",
  },
  ready: {
    label: "Ready — you submit",
    tone: "blue",
    next: "Open it in a tab, read it, and press Submit on the employer's own site.",
  },
  opened: {
    label: "Opened — did you submit it?",
    tone: "amber",
    next: "Confirm whether you pressed Submit, so this list stays true.",
  },
  submitted: {
    label: "✓ You submitted it",
    tone: "green",
    next: "Watch for the reply in Job Inbox and set what happened.",
  },
  failed: {
    label: "Couldn't prepare it",
    tone: "red",
    next: "Pick the job again and retry — nothing was sent.",
  },
};

export function stageInfo(stage: ApplyStage): StageInfo {
  return { stage, ...STAGES[stage] };
}

/** Auto-Pilot queue item → stage. `exported` is still just "ready to open". */
export function queueStage(item: Pick<QueuedApplication, "status">): ApplyStage {
  switch (item.status) {
    case "planning":
      return "preparing";
    case "needs_approval":
      return "needs_you";
    case "approved":
    case "exported":
      return "ready";
    case "opened":
      return "opened";
    case "submitted":
      return "submitted";
    default:
      return "failed";
  }
}

/**
 * Apply Kit → stage. A kit has no "opened" status of its own; being handed to
 * the user in a tab is recorded as `openedAt`, and that is the difference
 * between "ready" and "we don't know if you sent it".
 */
export function kitStage(
  item: Pick<PreparedApplication, "status" | "openedAt">
): ApplyStage {
  if (item.status === "applied") return "submitted";
  return item.openedAt ? "opened" : "ready";
}

export interface ApplySummary {
  preparing: number;
  needsYou: number;
  ready: number;
  opened: number;
  submitted: number;
  failed: number;
  /** Everything prepared, in either list. */
  total: number;
}

const EMPTY: ApplySummary = {
  preparing: 0,
  needsYou: 0,
  ready: 0,
  opened: 0,
  submitted: 0,
  failed: 0,
  total: 0,
};

const FIELD: Record<ApplyStage, keyof Omit<ApplySummary, "total">> = {
  preparing: "preparing",
  needs_you: "needsYou",
  ready: "ready",
  opened: "opened",
  submitted: "submitted",
  failed: "failed",
};

/** Both lists counted together — the number the user actually wants. */
export function applySummary(
  queue: Pick<QueuedApplication, "status">[],
  apps: Pick<PreparedApplication, "status" | "openedAt">[]
): ApplySummary {
  const out = { ...EMPTY };
  for (const q of queue) out[FIELD[queueStage(q)]]++;
  for (const a of apps) out[FIELD[kitStage(a)]]++;
  out.total = queue.length + apps.length;
  return out;
}

export interface NextAction {
  /** The single next move, in the imperative. */
  headline: string;
  detail: string;
  /** Which Apply tab to do it on, when it matters. */
  href: string;
  cta: string;
}

/**
 * What to do next, in priority order.
 *
 * The page used to present five equal-looking steps (pick, tailor, approve,
 * export, open) and let the user work out which one they were on. The order
 * here is "unblock the AI, then confirm reality, then send, then feed the
 * machine more jobs" — confirming comes before opening more tabs, because an
 * unconfirmed batch is what makes the whole record untrustworthy.
 */
export function nextApplyAction(
  s: ApplySummary,
  jobsWaiting: number,
  /** Auto-Pilot's own share, so the link opens the tab that has the work. */
  pilot: ApplySummary = s
): NextAction {
  if (s.needsYou > 0)
    return {
      headline: `Answer the questions on ${s.needsYou} job${s.needsYou === 1 ? "" : "s"} below`,
      detail:
        "The AI found something it would have to claim that your resume does not say yet. " +
        "It will not write it without your yes.",
      href: "/apply?tab=pilot#prepared",
      cta: "Review them",
    };
  if (s.opened > 0)
    return {
      headline: `Confirm the ${s.opened} you opened`,
      detail:
        "These were opened in tabs for you. Tick the ones you actually pressed Submit on — " +
        "until you do, they are not counted as applications anywhere.",
      href: `/apply?tab=${pilot.opened > 0 ? "pilot" : "kits"}#confirm`,
      cta: "Confirm now",
    };
  if (s.ready > 0)
    return {
      headline: `Open ${s.ready} ready application${s.ready === 1 ? "" : "s"}`,
      detail:
        "Each opens in its own tab with the tailored resume, cover letter and answers beside it. " +
        "You read it and press Submit.",
      href: `/apply?tab=${pilot.ready > 0 ? "pilot" : "kits"}#prepared`,
      cta: "Open them",
    };
  if (jobsWaiting > 0)
    return {
      headline: `Prepare applications for ${jobsWaiting} matched job${jobsWaiting === 1 ? "" : "s"}`,
      detail:
        "Pick the ones worth applying for. The AI tailors each one, then hands it back to you to send.",
      href: "/apply?tab=pilot#pick",
      cta: "Pick jobs",
    };
  return {
    headline: "Find jobs to apply for",
    detail: "Nothing is prepared and no matches are waiting. Run a search first.",
    href: "/jobs",
    cta: "Find matches",
  };
}
