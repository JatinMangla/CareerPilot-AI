"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { store } from "@/lib/store";
import { jsonTask, streamTask } from "@/lib/aiClient";
import { mapPool, AI_CONCURRENCY } from "@/lib/pool";
import { detectAts, isVerifiedSource } from "@/lib/ats";
import { openTabs, blockedHint, TAB_BATCH } from "@/lib/openTabs";
import { safeHref } from "@/lib/safeUrl";
import { fingerprint, isBlockedListing } from "@/lib/jobFilters";
import { Pager, usePaged } from "@/components/Pager";
import { OUTCOME_STAGES, type AutoTailorPlan, type Job, type OutcomeStage, type QueuedApplication } from "@/lib/types";
import { appliedJobs, applicationStamp, withOutcome } from "@/lib/outcomes";
import { confirmMarkers, describeClaims, newClaims } from "@/lib/claimCheck";
import { offerUndo } from "@/lib/undo";
import CopyButton from "@/components/CopyButton";
import { useCancellable } from "@/lib/useCancellable";
import RunProgress from "@/components/RunProgress";
import ConfirmSubmitted from "@/components/apply/ConfirmSubmitted";
import { queueStage, stageInfo } from "@/lib/applyStatus";

const PAGE_SIZE = 15;

/** The Auto-Pilot tab of /apply: per-job tailored resume, approval gate, open in tabs. */
export default function AutoPilot() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [queue, setQueue] = useState<QueuedApplication[]>([]);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const run = useCancellable();
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);

  /** The job "Prepare application" was pressed on in Job Matches. */
  const [wanted, setWanted] = useState("");

  useEffect(() => {
    const saved = store.getJobs();
    setJobs(saved);
    setQueue(store.getQueue());
    const id = new URLSearchParams(window.location.search).get("job");
    if (id && saved.some((j) => j.id === id)) {
      setWanted(id);
      setSelected({ [id]: true });
    }
  }, []);

  function saveQueue(q: QueuedApplication[]) {
    store.setQueue(q);
    setQueue([...q]);
  }

  /**
   * Read-modify-write against the stored queue, not the render's copy. A batch
   * run awaits for minutes; writing back the copy it started with undid every
   * Discard, Mark submitted or Open made in the meantime.
   */
  function updateQueue(fn: (q: QueuedApplication[]) => QueuedApplication[]) {
    saveQueue(fn(store.getQueue()));
  }

  /** Step 1 — AI tailors each selected job, splitting safe vs new claims. */
  async function prepareSelected() {
    const resume = store.getResume();
    if (!resume?.text) return setError("Add your resume first on the My Resume page.");
    const picked = jobs.filter((j) => selected[j.id] && !isQueued(j.id));
    if (!picked.length) return setError("Select at least one job that isn't queued yet.");

    // AI-researched leads are plausible-looking guesses — the company, the role
    // and the URL may not exist. They're fine to read as leads; they must not
    // reach the apply queue, where they'd cost a deep tailoring pass each and
    // send you to a page that isn't there.
    const unverified = picked.filter((j) => !isVerifiedSource(j.source));
    if (unverified.length) {
      return setError(
        `${unverified.length} of these are AI-researched leads, not verified listings ` +
          `(${unverified.slice(0, 3).map((j) => j.company).join(", ")}${unverified.length > 3 ? "…" : ""}). ` +
          `Their URLs may not exist, so Auto-Pilot won't prepare them. ` +
          `Use the "Company boards" or "Y Combinator" source on the Job Matches page for real, applyable roles.`
      );
    }

    // Each job is one deep-tier AI call. The cap exists so a stray click can't
    // burn the day's free quota in one go — not to limit how much you apply
    // for, which is why it asks rather than silently truncating.
    const MAX_PER_RUN = 25;
    let targets = picked;
    if (picked.length > MAX_PER_RUN) {
      const ok = window.confirm(
        `You selected ${picked.length} jobs. Each one is a full AI tailoring pass.\n\n` +
          `Continue with the first ${MAX_PER_RUN}? (Run again for the rest.)`
      );
      if (!ok) return;
      targets = picked.slice(0, MAX_PER_RUN);
    }

    setError("");
    setBusy(true);
    // Saved as each job finishes. They were all written at the end, so closing the
    // tab on the last of 25 threw away 24 finished ones.
    const addToQueue = (item: QueuedApplication) =>
      updateQueue((q) => [...q.filter((x) => x.jobId !== item.jobId), item]);
    const baseOf = (job: Job) => {
      const ats = detectAts(job.url);
      return {
        jobId: job.id,
        title: job.title,
        company: job.company,
        url: job.url,
        atsKind: ats.kind,
        atsLabel: ats.label,
        autoSubmit: ats.autoSubmit,
        approvedClaimIds: [],
        at: Date.now(),
        // Recorded now: by the time it is sent the job may have left the list,
        // and the channel and score with it.
        source: job.source,
        matchScore: job.matchScore,
      };
    };
    // Once every model is rate-limited the remaining jobs would each walk the
    // whole chain to hear the same answer.
    let outOfQuota: Error | null = null;
    try {
      // Ten independent deep-tier passes ran back to back here, so the wait was
      // the sum of all ten. Overlap them; the per-job failure handling below is
      // unchanged, since mapPool reports errors per item instead of throwing.
      const profile = store.getProfile();
      const signal = run.start();
      const outcomes = await mapPool(
        targets,
        AI_CONCURRENCY,
        async (job, _i, sig) => {
          if (outOfQuota) throw outOfQuota;
          let plan: AutoTailorPlan;
          try {
            plan = await jsonTask<AutoTailorPlan>(
              "auto_tailor",
              { resume: resume.text, job, profile },
              { signal: sig }
            );
          } catch (err: any) {
            if (/rate-limited|quota/i.test(err?.message || "")) outOfQuota = err;
            throw err;
          }
          const needsApproval = (plan.newClaims?.length || 0) > 0;
          addToQueue({
            ...baseOf(job),
            status: needsApproval ? "needs_approval" : "approved",
            plan,
            finalResume: plan.tailoredResume,
            claimNote: describeClaims(newClaims(resume.text, plan.tailoredResume)),
          });
          return true;
        },
        (done, total) => setProgress(`Tailoring… ${done}/${total} done`),
        signal
      );

      let quotaError = "";
      let stopped = 0;
      for (const { item: job, value: done, error, skipped } of outcomes) {
        if (done) continue;
        // Cancelled before it ran: it stays selectable rather than becoming a
        // "failed" card.
        if (skipped) {
          stopped++;
          continue;
        }
        // Out of free quota is not this job's fault either: leave it selectable
        // for the next run instead of parking it behind a dead card.
        if (/rate-limited|quota/i.test(error?.message || "")) {
          quotaError = error!.message;
          continue;
        }
        addToQueue({
          ...baseOf(job),
          status: "failed",
          plan: null,
          finalResume: "",
          error: error?.message || "Tailoring failed",
        });
      }
      if (quotaError) setError(quotaError);
      else if (stopped) setError(`Stopped — ${stopped} job${stopped === 1 ? "" : "s"} not tailored; they are still selectable.`);
    } finally {
      setBusy(false);
      setProgress("");
      setSelected({});
    }
  }

  /** Step 2 — you approve/reject each new claim, then AI merges approved ones. */
  async function applyApprovals(item: QueuedApplication, approvedIds: string[], answers: string) {
    setError("");
    setBusy(true);
    setProgress(`Finalizing resume for ${item.company}…`);
    const signal = run.start();
    try {
      const approvedClaims = (item.plan?.newClaims || []).filter((c) =>
        approvedIds.includes(c.id)
      );
      let finalResume = item.plan!.tailoredResume;
      if (approvedClaims.length > 0) {
        finalResume = await streamTask(
          "merge_claims",
          {
            resume: item.plan!.tailoredResume,
            approvedClaims,
            answers,
            profile: store.getProfile(),
          },
          () => {},
          { signal }
        );
      }
      // Checked again after the merge, against everything you have vouched for.
      // The note was from before it, so anything extra the merge wrote went out
      // unflagged.
      const vouched = [
        store.getResume()?.text || "",
        ...approvedClaims.map((c) => c.after),
        answers,
      ].join("\n");
      updateQueue((all) => all.map((q) =>
        q.jobId === item.jobId
          ? {
              ...q,
              claimNote: describeClaims(newClaims(vouched, finalResume)),
              status: "approved" as const,
              approvedClaimIds: approvedIds,
              finalResume: finalResume.trim(),
            }
          : q
      ));
    } catch (err: any) {
      if (err.name !== "AbortError") setError(err.message);
    } finally {
      setBusy(false);
      setProgress("");
    }
  }

  function hideJob(job: Job) {
    setJobs(store.dismissJob(job));
    offerUndo(`Hidden: ${job.title}`, () => setJobs(store.undoDismiss(job, job)));
  }

  /** A failed attempt is not a prepared application: the job can be picked again. */
  function isQueued(jobId: string) {
    return queue.some((q) => q.jobId === jobId && q.status !== "failed");
  }

  function removeItem(jobId: string, alsoHideJob: boolean) {
    const item = queue.find((q) => q.jobId === jobId);
    const listed = jobs.find((j) => j.id === jobId);
    // This is the only record that it was sent. Without it the job is offered
    // again and the reply rate is wrong.
    if (
      item?.status === "submitted" &&
      !window.confirm(`You submitted this application to ${item.company}. Delete the record of it?`)
    )
      return;
    // Removing a queued application used to leave the job sitting in the match
    // list, so the very next visit offered it again — which is what made it
    // look like removals did nothing.
    if (alsoHideJob) {
      const job = jobs.find((j) => j.id === jobId);
      const q = queue.find((x) => x.jobId === jobId);
      const target = job || (q && { title: q.title, company: q.company });
      if (target) setJobs(store.dismissJob(target));
    }
    updateQueue((all) => all.filter((q) => q.jobId !== jobId));
    if (item) {
      offerUndo(`Removed: ${item.title}`, () => {
        if (alsoHideJob) setJobs(store.undoDismiss(listed || item, listed));
        updateQueue((all) => [...all.filter((q) => q.jobId !== jobId), item]);
      });
    }
  }

  function markSubmitted(jobId: string) {
    // Recorded as an application, so Auto-Pilot sends reach the funnel — before,
    // "Mark submitted" set no outcome and the dashboard never counted them.
    const job = jobs.find((j) => j.id === jobId);
    updateQueue((all) =>
      all.map((q) =>
        q.jobId === jobId
          ? {
              ...q,
              status: "submitted" as const,
              outcome: q.outcome ?? ("applied" as const),
              outcomeAt: q.outcomeAt ?? Date.now(),
              ...applicationStamp(job),
            }
          : q
      )
    );
  }

  /**
   * The other half of the confirmation: it was opened but not sent. Without
   * this the only way to clear the "did you submit?" prompt is to claim a send
   * that never happened, which would poison the funnel it feeds.
   */
  function markNotSubmitted(jobId: string) {
    updateQueue((all) =>
      all.map((q) => (q.jobId === jobId ? { ...q, status: "approved" as const } : q))
    );
  }

  /** Confirm a whole opened batch at once — ten separate clicks is why nobody did. */
  function markAllSubmitted() {
    const jobById = new Map(jobs.map((j) => [j.id, j]));
    updateQueue((all) =>
      all.map((q) =>
        q.status === "opened"
          ? {
              ...q,
              status: "submitted" as const,
              outcome: q.outcome ?? ("applied" as const),
              outcomeAt: q.outcomeAt ?? Date.now(),
              ...applicationStamp(jobById.get(q.jobId)),
            }
          : q
      )
    );
  }

  function setOutcome(jobId: string, outcome: OutcomeStage) {
    updateQueue((all) =>
      all.map((q) => (q.jobId === jobId ? withOutcome(q, outcome) : q))
    );
  }

  /**
   * Step 4 — open every ready application in its own tab.
   *
   * This replaced automated submission. The agent used to click Submit for you
   * on Greenhouse/Lever/Ashby; now nothing is ever sent without you seeing it.
   * Everything up to the final button is still done for you — tailored resume,
   * cover letter, screening answers — so each tab is a review and one click.
   */
  function openReady() {
    const ready = queue.filter(
      (q) =>
        (q.status === "approved" || q.status === "exported") &&
        q.url &&
        !isBlockedListing(q.url, q.company)
    );
    if (!ready.length) return setError("Nothing approved to open yet.");

    const batch = ready.slice(0, TAB_BATCH);
    const result = openTabs(batch.map((q) => q.url));
    const hint = blockedHint(result);
    setError(hint);

    if (result.opened) {
      const ids = new Set(batch.slice(0, result.opened).map((q) => q.jobId));
      updateQueue((all) =>
        all.map((q) => (ids.has(q.jobId) ? { ...q, status: "opened" as const } : q))
      );
    }
    if (!hint) {
      const left = ready.length - batch.length;
      const msg =
        `Opened ${result.opened} application${result.opened === 1 ? "" : "s"} in new tabs. ` +
        `Press Submit on each one yourself, then come back and confirm which you sent. ` +
        `${left > 0 ? `${left} still waiting: click again for the next batch.` : ""}`;
      setProgress(msg);
      // Clears only its own message — a run started within the 8s kept losing
      // its progress line to this timer.
      setTimeout(() => setProgress((p) => (p === msg ? "" : p)), 8000);
    }
  }

  /** Step 3 — export the approved queue (with PDFs) for the local agent. */
  async function exportQueue() {
    const approved = queue.filter((q) => q.status === "approved");
    if (!approved.length) return setError("Nothing approved to export yet.");
    setError("");
    setExporting(true);
    try {
      const { buildResumePdf, downloadBlob } = await import("@/lib/pdf/resumeDoc");
      const profile = store.getProfile();
      const tplRaw = window.localStorage.getItem("cp_pdf_template");
      const tpl = tplRaw === "modern" ? "modern" : "classic";

      const applications = [];
      for (const item of approved) {
        const blob = await buildResumePdf(item.finalResume, profile.name, tpl);
        const buf = await blob.arrayBuffer();
        let binary = "";
        const bytes = new Uint8Array(buf);
        for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
        applications.push({
          jobId: item.jobId,
          title: item.title,
          company: item.company,
          url: item.url,
          ats: item.atsKind,
          autoSubmit: item.autoSubmit,
          coverLetter: item.plan?.coverLetter || "",
          screeningAnswers: item.plan?.screeningAnswers || [],
          resumePdfBase64: btoa(binary),
          resumeFileName: `${profile.name.replace(/\s+/g, "_")}_Resume_${item.company.replace(
            /[^A-Za-z0-9]+/g,
            "_"
          )}.pdf`,
        });
      }

      const payload = {
        generatedAt: new Date().toISOString(),
        profile: {
          name: profile.name,
          email: profile.email,
          phone: profile.phone || "",
          location: profile.locations,
          linkedin: profile.linkedin || "",
          github: profile.github || "",
          portfolio: profile.portfolio || "",
          noticePeriod: profile.noticePeriod || "",
          expectedCtc: profile.expectedCtc || "",
        },
        applications,
      };
      downloadBlob(
        new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }),
        "apply-queue.json"
      );
      const exportedIds = new Set(approved.map((q) => q.jobId));
      updateQueue((all) =>
        all.map((q) =>
          q.status === "approved" && exportedIds.has(q.jobId)
            ? { ...q, status: "exported" as const }
            : q
        )
      );
    } catch (err: any) {
      setError(`Export failed: ${err.message}`);
    } finally {
      setExporting(false);
    }
  }

  // Applied through Apply Kits counts too, by company and title rather than id: it
  // kept offering jobs already sent, which is how the same application goes twice.
  // Memoised: this parsed both stored lists again on every tick of a checkbox.
  const unqueued = useMemo(() => {
    const applied = appliedJobs();
    const queued = new Set(queue.filter((q) => q.status !== "failed").map((q) => q.jobId));
    return jobs
      .filter(
        (j) => !queued.has(j.id) && !isBlockedListing(j.url, j.company) && !applied.has(fingerprint(j))
      )
      .sort(
        (a, b) => Number(b.id === wanted) - Number(a.id === wanted) || b.matchScore - a.matchScore
      );
  }, [jobs, queue, wanted]);
  // Rendering is paged; selection and "queue top N" still span the whole list.
  const unqueuedPage = usePaged(unqueued, PAGE_SIZE, null);
  const queueList = useMemo(() => queue.slice().reverse(), [queue]);
  const queuePage = usePaged(queueList, PAGE_SIZE, null);

  const counts = {
    needs: queue.filter((q) => q.status === "needs_approval").length,
    approved: queue.filter((q) => q.status === "approved").length,
    exported: queue.filter((q) => q.status === "exported").length,
    opened: queue.filter((q) => q.status === "opened").length,
    submitted: queue.filter((q) => q.status === "submitted").length,
  };
  const readyToOpen = queue.filter(
    (q) => q.status === "approved" || q.status === "exported"
  ).length;
  // Opened in a tab, never confirmed either way. These are the only items whose
  // real state the app cannot know, so they are asked about explicitly.
  const pendingConfirm = useMemo(
    () =>
      queue
        .filter((q) => q.status === "opened")
        .map((q) => ({ id: q.jobId, title: q.title, company: q.company, url: q.url })),
    [queue]
  );
  const selectedCount = unqueued.filter((j) => selected[j.id]).length;

  /**
   * Selects the n best-matching jobs that Auto-Pilot can actually prepare.
   *
   * AI-researched leads are skipped: they fail the verified-source gate in
   * `prepareSelected`, so including them would only produce an error telling
   * you to deselect them again.
   */
  function selectTop(n: number) {
    const picks = unqueued
      .filter((j) => isVerifiedSource(j.source))
      .slice()
      .sort((a, b) => b.matchScore - a.matchScore)
      .slice(0, n);
    setSelected(Object.fromEntries(picks.map((j) => [j.id, true])));
  }

  return (
    <div className="space-y-6">
      {/*
        The four steps, named by who does each one. They used to read "Tailor /
        Approve / Export / Open & apply", which put a download the user does not
        need in the critical path and never said that the last step is theirs.
      */}
      <div className="grid sm:grid-cols-4 gap-3">
        {[
          {
            n: "1",
            who: "You",
            t: "Pick the jobs",
            d: "Tick the roles worth applying for. The AI never chooses or applies on its own.",
          },
          {
            n: "2",
            who: "AI",
            t: "Tailors each one",
            d: "Rewrites your resume for that job from your real experience, plus cover letter and form answers.",
          },
          {
            n: "3",
            who: "You",
            t: "Answer if asked",
            d: "If a job needs a claim your resume does not support, it asks instead of writing it.",
          },
          {
            n: "4",
            who: "You",
            t: "Submit",
            d: "Each form opens in its own tab. Attach the tailored PDF, paste the prepared answers, and press Submit.",
          },
        ].map((s) => (
          <div key={s.n} className="card p-4">
            <div className="flex items-center gap-2">
              <span className="grid place-items-center w-6 h-6 rounded-full bg-neon-500/15 text-neon-400 text-xs font-bold border border-neon-500/30">
                {s.n}
              </span>
              <span
                className={
                  s.who === "You" ? "badge-green text-[10px]" : "badge-blue text-[10px]"
                }
              >
                {s.who}
              </span>
            </div>
            <div className="font-semibold text-sm mt-2 text-ink-100">{s.t}</div>
            <p className="text-xs text-ink-400 mt-1 leading-relaxed">{s.d}</p>
          </div>
        ))}
      </div>

      <div className="alert-info">
        <b className="text-sky2-400">Why this beats a portal.</b> These are the
        employer&apos;s own application forms, so you land straight in their system
        instead of{" "}
        <Link href="/apply?tab=kits" className="underline">
          a portal queue behind ten thousand others
        </Link>
        . Far fewer applicants, and no account of yours is ever automated against.
      </div>

      {error && (
        <div role="alert" className="alert-error">
          {error}
        </div>
      )}
      <RunProgress text={progress} onStop={busy ? run.cancel : undefined} />

      {/* Queue jobs */}
      <div id="pick" className="card-pad space-y-3 scroll-mt-20">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h2 className="h2">
              Step 1 — pick the jobs you want to apply for
              <span className="text-ink-400 font-normal text-sm ml-2">
                ({selectedCount} of {unqueued.length} selected)
              </span>
            </h2>
            <p className="text-xs text-ink-400 mt-1">
              Nothing happens to a job until you tick it and press the button.
            </p>
          </div>
          <button className="btn-primary" onClick={prepareSelected} disabled={busy}>
            {busy ? "Working…" : `✦ Prepare ${selectedCount || "selected"} for me to submit`}
          </button>
        </div>
        {/* Ticking eighty boxes by hand is what stopped this being used at
            volume — the whole point is applying to a lot of jobs. */}
        {unqueued.length > 0 && (
          <div className="flex flex-wrap gap-2 text-xs">
            <button className="btn-secondary text-xs px-3 py-1.5" onClick={() => selectTop(10)}>
              Top 10 matches
            </button>
            <button className="btn-secondary text-xs px-3 py-1.5" onClick={() => selectTop(25)}>
              Top 25
            </button>
            <button
              className="btn-secondary text-xs px-3 py-1.5"
              onClick={() => selectTop(unqueued.length)}
            >
              Select all applyable
            </button>
            <button
              className="btn-secondary text-xs px-3 py-1.5"
              onClick={() => setSelected({})}
            >
              Clear
            </button>
          </div>
        )}
        {unqueued.length === 0 ? (
          <p className="text-sm text-ink-400">
            No new jobs.{" "}
            <Link href="/jobs" className="text-neon-400 underline">
              Find matches first →
            </Link>
          </p>
        ) : (
          unqueuedPage.pageItems.map((job) => {
            const ats = detectAts(job.url);
            return (
              <label
                key={job.id}
                className="flex items-center gap-3 rounded-xl px-3 py-2.5 bg-ink-850 hover:bg-ink-800 cursor-pointer"
              >
                <input
                  type="checkbox"
                  className="accent-[#17c996] w-5 h-5 shrink-0"
                  checked={!!selected[job.id]}
                  onChange={(e) => setSelected({ ...selected, [job.id]: e.target.checked })}
                />
                <span className="min-w-0 flex-1 flex items-center gap-x-3 gap-y-1 flex-wrap">
                <span className="text-sm text-ink-100">{job.title}</span>
                <span className="text-xs text-ink-400">@ {job.company}</span>
                <span className="sm:ml-auto flex items-center gap-2">
                  {!isVerifiedSource(job.source) ? (
                    <span className="badge-red" title="AI-researched lead — the URL may not exist, so Auto-Pilot won't prepare it">
                      ⚠ unverified
                    </span>
                  ) : (
                    <span
                      className={
                        ats.autoSubmit ? "badge-green" : ats.autoFill ? "badge-amber" : "badge-red"
                      }
                      title={ats.note}
                    >
                      {ats.label}
                    </span>
                  )}
                  <span className="badge-blue">{job.aiScored === false ? `~${job.matchScore}` : `${job.matchScore}%`}</span>
                </span>
                </span>
                <button
                  className="grid place-items-center w-8 h-8 -mr-1.5 shrink-0 rounded-lg text-xs text-coral-400 hover:bg-ink-700"
                  title="Not interested: hide this job"
                  aria-label={`Hide ${job.title} at ${job.company}`}
                  onClick={(e) => {
                    e.preventDefault();
                    hideJob(job);
                  }}
                >
                  ✕
                </button>
              </label>
            );
          })
        )}
        <Pager
          page={unqueuedPage.page}
          pageCount={unqueuedPage.pageCount}
          total={unqueued.length}
          unit="jobs"
          onPage={unqueuedPage.setPage}
        />
      </div>

      {/* Opened but unconfirmed — asked before anything else in the queue. */}
      <ConfirmSubmitted
        items={pendingConfirm}
        onSubmitted={markSubmitted}
        onNotYet={markNotSubmitted}
        onAll={markAllSubmitted}
      />

      {/* Queue */}
      {queue.length > 0 && (
        <div id="prepared" className="space-y-4 scroll-mt-20">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div>
              <h2 className="h2">Prepared applications</h2>
              <p className="text-xs text-ink-400 mt-1">
                {counts.needs} waiting on your answer · {counts.approved + counts.exported}{" "}
                ready for you to submit · {counts.opened} opened but unconfirmed ·{" "}
                {counts.submitted} you submitted
              </p>
            </div>
            <div className="flex gap-2 flex-wrap">
              <button
                className="btn-secondary"
                onClick={exportQueue}
                disabled={exporting || counts.approved === 0}
                title="Optional: downloads tailored PDFs and answers for the local form-filler. You do not need this to apply."
              >
                {exporting ? "Building PDFs…" : `⬇ Download ${counts.approved} as files`}
              </button>
              <button className="btn-primary" onClick={openReady} disabled={readyToOpen === 0}>
                ↗ Open {Math.min(readyToOpen, TAB_BATCH)} for me to submit
              </button>
            </div>
          </div>

          {queuePage.pageItems.map((item) => (
            <QueueCard
              key={item.jobId}
              item={item}
              busy={busy}
              onApprove={applyApprovals}
              onRemove={(hideJob) => removeItem(item.jobId, hideJob)}
              onSubmitted={() => markSubmitted(item.jobId)}
              onOutcome={(o) => setOutcome(item.jobId, o)}
            />
          ))}
          <Pager
            page={queuePage.page}
            pageCount={queuePage.pageCount}
            total={queueList.length}
            unit="queued"
            onPage={queuePage.setPage}
          />
        </div>
      )}

      {/* Optional local agent */}
      <div className="card-pad">
        <h2 className="h2 mb-3">Optional: the local form-filler</h2>
        <p className="text-sm text-ink-300 leading-relaxed">
          You don&apos;t need this — <b className="text-ink-100">Open in tabs</b> above is
          the normal route. The local agent is for when you&apos;d rather not retype the
          same answers into twenty forms: it opens each application in a real browser on
          your machine and fills every field it recognizes, then stops and hands you the
          keyboard. <b className="text-ink-100">It never submits anything.</b>
        </p>
        <ol className="text-sm text-ink-300 space-y-2 list-decimal list-inside leading-relaxed mt-3">
          <li>
            In your project folder run:{" "}
            <code className="text-neon-400 text-xs">cd agent &amp;&amp; npm install</code>
          </li>
          <li>
            Move the downloaded <code className="text-xs">apply-queue.json</code> into the{" "}
            <code className="text-xs">agent/</code> folder.
          </li>
          <li>
            Open every application in its own tab, nothing filled:{" "}
            <code className="text-neon-400 text-xs">npm run apply -- --open</code>
          </li>
          <li>
            Or open and auto-fill each one for you to check and submit:{" "}
            <code className="text-neon-400 text-xs">npm run apply</code>
          </li>
        </ol>
        <p className="text-xs text-ink-400 mt-3 leading-relaxed">
          The agent runs on your machine in a visible browser so you can watch every step.
          It pauses for CAPTCHAs and any question it isn&apos;t confident about, and writes{" "}
          <code className="text-xs">results.json</code> when finished.
        </p>
      </div>
    </div>
  );
}

function QueueCard({
  item,
  busy,
  onApprove,
  onRemove,
  onSubmitted,
  onOutcome,
}: {
  item: QueuedApplication;
  busy: boolean;
  onApprove: (item: QueuedApplication, ids: string[], answers: string) => void;
  onRemove: (hideJob: boolean) => void;
  onSubmitted: () => void;
  onOutcome: (outcome: OutcomeStage) => void;
}) {
  const [open, setOpen] = useState(item.status === "needs_approval");
  const [approved, setApproved] = useState<Record<string, boolean>>({});
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [pdfError, setPdfError] = useState("");

  /** The file this form asks for. It was only obtainable inside the agent's export. */
  async function downloadResume() {
    const markers = confirmMarkers(item.finalResume);
    if (
      markers &&
      !window.confirm(`This resume still has ${markers} unverified [confirm] note${markers === 1 ? "" : "s"}. Download anyway?`)
    )
      return;
    setPdfError("");
    try {
      const { buildResumePdf, downloadBlob } = await import("@/lib/pdf/resumeDoc");
      const name = store.getProfile().name;
      const tpl = window.localStorage.getItem("cp_pdf_template") === "modern" ? "modern" : "classic";
      const file = `${name} Resume ${item.company}`.replace(/[^A-Za-z0-9]+/g, "_");
      downloadBlob(await buildResumePdf(item.finalResume, name, tpl), `${file}.pdf`);
    } catch (err: any) {
      setPdfError(`The PDF could not be made: ${err.message}`);
    }
  }

  // Both Apply tabs render the same wording from lib/applyStatus.ts, so a job
  // cannot read as "exported" here and "prepared" there for the same state.
  const stage = stageInfo(queueStage(item));

  return (
    <div className="card p-5">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h3 className="font-display font-bold text-ink-100">{item.title}</h3>
          <p className="text-sm text-ink-300">
            {item.company} · <span className="text-ink-400">{item.atsLabel}</span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className={`badge-${stage.tone}`}>{stage.label}</span>
          {item.autoSubmit && (
            <span
              className="badge-green"
              title="A standard single-page form. Everything it asks for is prepared, so your part is a read and one click on Submit."
            >
              you just click Submit
            </span>
          )}
        </div>
      </div>

      {/* The one thing to do about this job, spelled out per state. */}
      <p className="text-xs text-ink-400 mt-2">{stage.next}</p>

      {item.error && <p className="text-xs text-coral-400 mt-2">{item.error}</p>}
      {item.plan && <p className="text-xs text-ink-300 mt-2 leading-relaxed">{item.plan.summary}</p>}
      {item.claimNote && item.status !== "submitted" && (
        <p className="alert-warn mt-2 py-2">
          Not in your resume: {item.claimNote}. Check each is true in the preview below before
          sending this version.
        </p>
      )}

      {/* What the employer's form asks for, one click each. */}
      {item.plan && item.status !== "needs_approval" && item.status !== "submitted" && (
        <div className="flex gap-2 mt-3 flex-wrap">
          <button className="btn-secondary text-xs px-3 py-1.5" onClick={downloadResume}>
            ⬇ Resume PDF
          </button>
          {item.plan.coverLetter && (
            <CopyButton
              text={item.plan.coverLetter}
              label="Copy cover letter"
              className="btn-secondary text-xs px-3 py-1.5"
            />
          )}
        </div>
      )}
      {pdfError && <p role="alert" className="text-xs text-coral-400 mt-2">{pdfError}</p>}

      <div className="flex gap-x-4 gap-y-1 mt-2 flex-wrap items-center [&>a]:py-1.5 [&>button]:py-1.5">
        <button className="text-xs text-neon-400 hover:underline" onClick={() => setOpen(!open)}>
          {open ? "Hide details ▲" : "Review details ▼"}
        </button>
        {safeHref(item.url) && (
          <a
            href={safeHref(item.url)}
            target="_blank"
            rel="noreferrer"
            className="text-xs text-ink-400 hover:text-ink-200"
          >
            Open listing ↗
          </a>
        )}
        {item.status !== "submitted" && item.status !== "failed" && (
          <button className="text-xs text-neon-400 hover:underline" onClick={onSubmitted}>
            I submitted this
          </button>
        )}
        {item.status === "submitted" && (
          <label className="text-xs text-ink-400 flex items-center gap-1.5">
            What happened:
            <select aria-label="Outcome of this application"
              className="bg-ink-850 border border-ink-700 rounded-md px-1.5 py-0.5 text-ink-200"
              value={item.outcome || "applied"}
              onChange={(e) => onOutcome(e.target.value as OutcomeStage)}
            >
              {OUTCOME_STAGES.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          </label>
        )}
        <button className="text-xs text-ink-400 hover:text-ink-200" onClick={() => onRemove(false)}>
          Discard kit
        </button>
        {/* "Not interested" also hides the job itself, so the match list stops
            offering it back on every visit. */}
        <button className="text-xs text-coral-400 hover:underline" onClick={() => onRemove(true)}>
          Not interested
        </button>
      </div>

      {open && item.plan && (
        <div className="mt-4 space-y-4">
          {/* Safe changes */}
          {item.plan.safeChanges.length > 0 && (
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-neon-400 mb-2">
                Applied automatically ({item.plan.safeChanges.length}) — reframed from your
                real experience
              </h4>
              <div className="space-y-2">
                {item.plan.safeChanges.map((c) => (
                  <div key={c.id} className="bg-ink-850 rounded-xl p-3">
                    <span className="badge-blue text-[10px]">{c.section}</span>
                    {c.before !== "NEW" && (
                      <p className="text-xs text-ink-400 line-through mt-1.5">{c.before}</p>
                    )}
                    <p className="text-xs text-neon-400 mt-1">{c.after}</p>
                    <p className="text-[11px] text-ink-500 italic mt-1">{c.reason}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* New claims — approval gate */}
          {item.status === "needs_approval" && item.plan.newClaims.length > 0 && (
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-amberx-400 mb-2">
                The AI needs your OK ({item.plan.newClaims.length}) — these aren&apos;t in
                your resume yet
              </h4>
              <div className="space-y-3">
                {item.plan.newClaims.map((c) => (
                  <div
                    key={c.id}
                    className={`rounded-xl p-3 border transition ${
                      approved[c.id]
                        ? "border-neon-500/40 bg-neon-500/5"
                        : "border-ink-700 bg-ink-850"
                    }`}
                  >
                    <p className="text-sm text-ink-100 font-semibold">{c.question}</p>
                    <p className="text-xs text-neon-400 mt-2">Would add: {c.after}</p>
                    <p className="text-[11px] text-ink-500 italic mt-1">{c.reason}</p>
                    <div className="flex items-center gap-2 mt-2.5">
                      <button
                        className={
                          approved[c.id]
                            ? "btn-primary text-xs px-3 py-1.5"
                            : "btn-secondary text-xs px-3 py-1.5"
                        }
                        onClick={() => setApproved({ ...approved, [c.id]: true })}
                      >
                        Yes, true
                      </button>
                      <button
                        className={
                          approved[c.id] === false
                            ? "btn-danger text-xs px-3 py-1.5"
                            : "btn-secondary text-xs px-3 py-1.5"
                        }
                        onClick={() => setApproved({ ...approved, [c.id]: false })}
                      >
                        No, skip
                      </button>
                      {approved[c.id] && (
                        <input
                          className="input text-xs py-1.5 flex-1 min-w-[140px]"
                          placeholder="Optional detail (e.g. 8 months, at Mera Monitor)"
                          value={answers[c.id] || ""}
                          onChange={(e) =>
                            setAnswers({ ...answers, [c.id]: e.target.value })
                          }
                        />
                      )}
                    </div>
                  </div>
                ))}
              </div>
              <button
                className="btn-primary mt-3"
                disabled={busy}
                onClick={() =>
                  onApprove(
                    item,
                    Object.keys(approved).filter((k) => approved[k]),
                    item.plan!.newClaims
                      .filter((c) => approved[c.id])
                      .map((c) => `${c.question} → YES. ${answers[c.id] || ""}`)
                      .join("\n")
                  )
                }
              >
                ✓ Confirm and finalize resume
              </button>
            </div>
          )}

          {/* Screening answers */}
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-ink-300 mb-2">
              Answers prepared for the form
            </h4>
            <div className="space-y-1.5">
              {item.plan.screeningAnswers.map((qa, i) => (
                <div key={i} className="bg-ink-850 rounded-lg p-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-semibold text-ink-100">{qa.question}</p>
                    <span
                      className={
                        qa.confidence === "high" ? "badge-green text-[10px]" : "badge-amber text-[10px]"
                      }
                    >
                      {qa.confidence === "high" ? "ready to use" : "check this one"}
                    </span>
                  </div>
                  <div className="flex items-end justify-between gap-2 mt-1">
                    <p className="text-xs text-ink-300 min-w-0">{qa.answer}</p>
                    <CopyButton text={qa.answer} className="btn-secondary text-[11px] px-2.5 py-1 shrink-0" />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {item.plan.coverLetter && (
            <details>
              <summary className="text-xs text-ink-300 cursor-pointer hover:text-ink-100">
                Read the cover letter
              </summary>
              <pre className="prose-out card p-3 mt-2 max-h-72 overflow-auto text-[11px]">
                {item.plan.coverLetter}
              </pre>
            </details>
          )}

          {/* Final resume preview */}
          {item.finalResume && (
            <details>
              <summary className="text-xs text-ink-300 cursor-pointer hover:text-ink-100">
                Preview final resume for this job
              </summary>
              <pre className="prose-out card p-3 mt-2 max-h-72 overflow-auto text-[11px]">
                {item.finalResume}
              </pre>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
