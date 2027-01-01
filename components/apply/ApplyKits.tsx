"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { store } from "@/lib/store";
import { jsonTask } from "@/lib/aiClient";
import { mapPool, AI_CONCURRENCY } from "@/lib/pool";
import { isVerifiedSource } from "@/lib/ats";
import { fingerprint, isBlockedListing, spreadCompanies } from "@/lib/jobFilters";
import { openTabs, blockedHint, TAB_BATCH } from "@/lib/openTabs";
import { safeHref } from "@/lib/safeUrl";
import { appliedJobs, applicationStamp, withOutcome } from "@/lib/outcomes";
import { offerUndo } from "@/lib/undo";
import { copyText } from "@/lib/clipboard";
import { useCancellable } from "@/lib/useCancellable";
import RunProgress from "@/components/RunProgress";
import ConfirmSubmitted from "@/components/apply/ConfirmSubmitted";
import { kitStage, stageInfo } from "@/lib/applyStatus";
import { Pager, usePaged } from "@/components/Pager";
import { OUTCOME_STAGES, type Job, type OutcomeStage, type PreparedApplication, type Profile } from "@/lib/types";

const PAGE_SIZE = 15;

const ALL_PORTALS = [
  "Y Combinator",
  "LinkedIn",
  "Naukri",
  "Indeed",
  "Wellfound",
  "Instahyre",
  "Cutshort",
];

function portalSearchUrl(portal: string, job: Pick<Job, "title" | "company" | "url">): string {
  const q = encodeURIComponent(`${job.title} ${job.company}`);
  switch (portal) {
    case "Y Combinator":
      return `https://www.workatastartup.com/jobs?query=${encodeURIComponent(job.title)}`;
    case "LinkedIn":
      return `https://www.linkedin.com/jobs/search/?keywords=${q}`;
    case "Naukri":
      return `https://www.naukri.com/${job.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-jobs?k=${q}`;
    case "Indeed":
      return `https://in.indeed.com/jobs?q=${q}`;
    case "Wellfound":
      return `https://wellfound.com/jobs?q=${q}`;
    case "Instahyre":
      return `https://www.instahyre.com/search-jobs/?q=${q}`;
    case "Cutshort":
      return `https://cutshort.io/jobs?q=${q}`;
    default:
      return job.url;
  }
}

/** The Apply Kits tab of /apply: cover letter + screening answers for any job, portals included. */
export default function ApplyKits() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [apps, setApps] = useState<PreparedApplication[]>([]);

  /**
   * Read-modify-write against the stored list, not the render's copy: a batch
   * run awaits for minutes, and writing back its starting copy undid every
   * outcome, removal or "applied" made in the meantime.
   */
  function updateApps(fn: (a: PreparedApplication[]) => PreparedApplication[]) {
    const next = fn(store.getApps());
    store.setApps(next);
    setApps(next);
  }
  const [profile, setProfile] = useState<Profile | null>(null);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const run = useCancellable();
  const [error, setError] = useState("");

  useEffect(() => {
    setJobs(store.getJobs());
    setApps(store.getApps());
    setProfile(store.getProfile());
  }, []);

  function togglePortal(p: string) {
    // From the store: saving this page's own copy put back whatever another
    // device had changed in the profile since the page opened.
    const latest = store.getProfile();
    const portals = latest.portals.includes(p)
      ? latest.portals.filter((x) => x !== p)
      : [...latest.portals, p];
    const next = { ...latest, portals };
    setProfile(next);
    store.setProfile(next);
  }

  async function prepareSelected() {
    const resume = store.getResume();
    if (!resume?.text) return setError("Add your resume first.");
    const picked = jobs.filter((j) => selected[j.id] && !apps.some((a) => a.jobId === j.id));
    if (picked.length === 0) return setError("Select at least one job (not already prepared).");

    // The same gate as Auto-Pilot. This tab predates the rule and never had it, so
    // a guessed listing could be given a cover letter and opened as an application.
    const unverified = picked.filter((j) => !isVerifiedSource(j.source));
    if (unverified.length) {
      return setError(
        `${unverified.length} of these are AI-researched leads, not verified listings ` +
          `(${unverified.slice(0, 3).map((j) => j.company).join(", ")}${unverified.length > 3 ? "…" : ""}). ` +
          `The role and link may not exist, so no kit is prepared for them. Find the real posting first.`
      );
    }

    const MAX_PER_RUN = 25;
    let targets = picked;
    if (picked.length > MAX_PER_RUN) {
      const ok = window.confirm(
        `You selected ${picked.length} jobs, each a separate AI call.\n\n` +
          `Continue with the first ${MAX_PER_RUN}? (Run again for the rest.)`
      );
      if (!ok) return;
      targets = picked.slice(0, MAX_PER_RUN);
    }
    setError("");
    setBusy(true);
    const portal = profile?.portals[0] || "LinkedIn";
    let outOfQuota: Error | null = null;
    try {
      /*
       * These were prepared one at a time, so ten jobs meant ten deep-tier round
       * trips end to end — minutes of spinner. They are independent, so overlap
       * them. A failure no longer abandons the rest either: mapPool collects
       * per-job errors instead of throwing out of the loop.
       */
      const signal = run.start();
      const outcomes = await mapPool(
        targets,
        AI_CONCURRENCY,
        async (job, _i, sig) => {
          // Every model is rate-limited: the rest would only hear the same answer.
          if (outOfQuota) throw outOfQuota;
          let prep: {
            coverLetter: string;
            tailoredHighlights: string[];
            screeningAnswers: { question: string; answer: string }[];
          };
          try {
            prep = await jsonTask("prepare_application", { resume: resume.text, job, portal, profile }, { signal: sig });
          } catch (err: any) {
            if (/rate-limited|quota/i.test(err?.message || "")) outOfQuota = err;
            throw err;
          }
          // Saved as it lands, so closing the tab keeps every finished kit.
          updateApps((all) => [
            ...all.filter((a) => a.jobId !== job.id),
            {
              jobId: job.id,
              jobTitle: job.title,
              company: job.company,
              portal,
              url: job.url || portalSearchUrl(portal, job),
              status: "prepared",
              coverLetter: prep.coverLetter,
              tailoredHighlights: prep.tailoredHighlights,
              screeningAnswers: prep.screeningAnswers,
              at: Date.now(),
              // Recorded now: by the time it is sent the job may have left the list,
              // and the channel and score with it.
              source: job.source,
              matchScore: job.matchScore,
            },
          ]);
          store.bumpStat("applicationsPrepared");
        },
        (done, total) => setProgress(`Preparing applications… ${done}/${total} done`),
        signal
      );

      const failed = outcomes.filter((o) => o.error);
      if (failed.length) {
        setError(
          `${failed.length} of ${targets.length} could not be prepared (${failed[0].error!.message}). ` +
            `The rest are ready — select the failed ones and run again.`
        );
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
      setProgress("");
    }
  }

  function markApplied(jobId: string) {
    const job = jobs.find((j) => j.id === jobId);
    updateApps((all) =>
      all.map((a) =>
        a.jobId === jobId
          ? {
              ...a,
              status: "applied" as const,
              outcome: "applied" as const,
              outcomeAt: Date.now(),
              // What went out, so replies can be compared by channel, fit and
              // resume version rather than only counted.
              ...applicationStamp(job),
            }
          : a
      )
    );
  }

  /**
   * Opened in a tab but not sent. Clearing `openedAt` returns it to "ready",
   * so the "did you submit?" prompt has an honest answer other than yes.
   */
  function markNotApplied(jobId: string) {
    updateApps((all) =>
      all.map((a) => (a.jobId === jobId ? { ...a, openedAt: undefined } : a))
    );
  }

  /** Confirm a whole opened batch at once. */
  function markAllApplied() {
    const jobById = new Map(jobs.map((j) => [j.id, j]));
    updateApps((all) =>
      all.map((a) =>
        a.status !== "applied" && a.openedAt
          ? {
              ...a,
              status: "applied" as const,
              outcome: "applied" as const,
              outcomeAt: Date.now(),
              ...applicationStamp(jobById.get(a.jobId)),
            }
          : a
      )
    );
  }

  /** What happened after applying — this is what makes the funnel meaningful. */
  function setOutcome(jobId: string, outcome: OutcomeStage) {
    updateApps((all) =>
      all.map((a) => (a.jobId === jobId ? withOutcome(a, outcome) : a))
    );
  }

  /**
   * `hideJob` is the fix for "I removed it and it came back".
   *
   * Removing only the prepared kit left the job in the match list, so the
   * "Queue jobs" list below offered it again immediately — and because job ids
   * are minted per search, a job-level removal keyed by id stopped matching as
   * soon as the next search ran. Dismissals are stored by company + title.
   */
  function removeApp(jobId: string, hideJob: boolean) {
    const app = apps.find((a) => a.jobId === jobId);
    const listed = jobs.find((j) => j.id === jobId);
    if (
      app?.status === "applied" &&
      !window.confirm(`You submitted this application to ${app.company}. Delete the record of it?`)
    )
      return;
    if (hideJob) {
      const job = jobs.find((j) => j.id === jobId);
      const target = job || (app && { title: app.jobTitle, company: app.company });
      if (target) setJobs(store.dismissJob(target));
    }
    updateApps((all) => all.filter((a) => a.jobId !== jobId));
    if (app) {
      offerUndo(`Removed: ${app.jobTitle}`, () => {
        if (hideJob) setJobs(store.undoDismiss(listed || { title: app.jobTitle, company: app.company }, listed));
        updateApps((all) => [...all.filter((a) => a.jobId !== jobId), app]);
      });
    }
  }

  function dismissJob(job: Job) {
    setJobs(store.dismissJob(job));
    offerUndo(`Hidden: ${job.title}`, () => setJobs(store.undoDismiss(job, job)));
  }

  /** Open the applications you haven't submitted yet, one tab each. */
  function openPending() {
    // Never-opened first, then least recently opened. Without the stamp every
    // click reopened the same first ten and the rest were unreachable.
    const pending = apps
      .filter(
        (a) =>
          a.status !== "applied" &&
          a.url &&
          !isBlockedListing(a.url, a.company) &&
          // Kits from before the gate have no source and stay openable.
          (!a.source || isVerifiedSource(a.source))
      )
      .sort((a, b) => (a.openedAt ?? 0) - (b.openedAt ?? 0));
    if (!pending.length) return setError("Nothing left to open — everything is marked applied.");
    const batch = pending.slice(0, TAB_BATCH);
    const result = openTabs(batch.map((a) => a.url));
    setError(blockedHint(result));
    if (result.opened) {
      const now = Date.now();
      const ids = new Set(batch.slice(0, result.opened).map((a) => a.jobId));
      updateApps((all) => all.map((a) => (ids.has(a.jobId) ? { ...a, openedAt: now } : a)));
    }
  }

  // Sent through Auto-Pilot counts too, by company and title rather than id.
  const unprepared = useMemo(() => {
    const applied = appliedJobs();
    const prepared = new Set(apps.map((a) => a.jobId));
    return spreadCompanies(
      jobs
        .filter(
          (j) => !prepared.has(j.id) && !isBlockedListing(j.url, j.company) && !applied.has(fingerprint(j))
        )
        .sort((a, b) => b.matchScore - a.matchScore)
    );
  }, [jobs, apps]);
  const selectedCount = unprepared.filter((j) => selected[j.id]).length;

  // Paged for rendering only. Selection and "select top N" stay over the whole
  // list — the point of those buttons is to reach past what is on screen.
  const queuePage = usePaged(unprepared, PAGE_SIZE, null);
  const appsList = useMemo(() => apps.slice().reverse(), [apps]);
  const appsPage = usePaged(appsList, PAGE_SIZE, null);
  // Opened in a tab, never confirmed either way: the only items whose real
  // state the app cannot know, so they are asked about rather than guessed.
  const pendingConfirm = useMemo(
    () =>
      apps
        .filter((a) => a.status !== "applied" && a.openedAt)
        .map((a) => ({ id: a.jobId, title: a.jobTitle, company: a.company, url: a.url })),
    [apps]
  );

  /** Tick the n best matches at once — this list can be a hundred jobs long. */
  function selectTop(n: number) {
    const picks = unprepared.filter((j) => isVerifiedSource(j.source)).slice(0, n);
    setSelected(Object.fromEntries(picks.map((j) => [j.id, true])));
  }

  return (
    <div className="space-y-6">
      <div className="grid sm:grid-cols-3 gap-3">
        {[
          {
            n: "1",
            who: "You",
            t: "Pick the jobs",
            d: "Tick the roles you want a kit for. Nothing is prepared or sent on its own.",
          },
          {
            n: "2",
            who: "AI",
            t: "Writes the kit",
            d: "Cover letter, resume highlights and an answer for each screening question.",
          },
          {
            n: "3",
            who: "You",
            t: "Paste and submit",
            d: "Open the listing, paste the kit into the form, press Submit. Then confirm it here.",
          },
        ].map((x) => (
          <div key={x.n} className="card p-4">
            <div className="flex items-center gap-2">
              <span className="grid place-items-center w-6 h-6 rounded-full bg-neon-500/15 text-neon-400 text-xs font-bold border border-neon-500/30">
                {x.n}
              </span>
              <span
                className={
                  x.who === "You" ? "badge-green text-[10px]" : "badge-blue text-[10px]"
                }
              >
                {x.who}
              </span>
            </div>
            <div className="font-semibold text-sm mt-2 text-ink-100">{x.t}</div>
            <p className="text-xs text-ink-400 mt-1 leading-relaxed">{x.d}</p>
          </div>
        ))}
      </div>

      <div className="alert-info">
        <b className="text-sky2-400">Why you fill these in by hand.</b> Bot-submitting on
        LinkedIn or Naukri breaks their terms and gets accounts banned, so this app never
        touches them. It writes everything the form asks for; the typing and the Submit
        click are yours.
      </div>

      {/* Portal preferences */}
      <div className="card-pad">
        <h2 className="h2 mb-3">Target portals</h2>
        <div className="flex flex-wrap gap-2">
          {ALL_PORTALS.map((p) => {
            const on = profile?.portals.includes(p);
            return (
              <button
                key={p}
                onClick={() => togglePortal(p)}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold border transition ${
                  on
                    ? "chip-on"
                    : "chip-off"
                }`}
              >
                {on ? "✓ " : ""}
                {p}
              </button>
            );
          })}
        </div>
        <p className="text-[11px] text-ink-400 mt-2">
          Each prepared application includes direct search links for your selected portals.
        </p>
      </div>

      {error && (
        <div role="alert" className="alert-error">
          {error}
        </div>
      )}

      {/* Select jobs to prepare */}
      <div className="card-pad space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h2 className="h2">
              Step 1 — pick the jobs you want a kit for
              <span className="text-ink-400 font-normal text-sm ml-2">
                ({selectedCount} of {unprepared.length} selected)
              </span>
            </h2>
            <p className="text-xs text-ink-400 mt-1">
              Nothing happens to a job until you tick it and press the button.
            </p>
          </div>
          <button className="btn-primary" onClick={prepareSelected} disabled={busy}>
            {busy ? "Preparing…" : `➤ Write ${selectedCount || "selected"} kit(s)`}
          </button>
        </div>
        {unprepared.length > 0 && (
          <div className="flex flex-wrap gap-2 text-xs">
            <button className="btn-secondary text-xs px-3 py-1.5" onClick={() => selectTop(10)}>
              Top 10 matches
            </button>
            <button className="btn-secondary text-xs px-3 py-1.5" onClick={() => selectTop(25)}>
              Top 25
            </button>
            <button
              className="btn-secondary text-xs px-3 py-1.5"
              onClick={() => selectTop(unprepared.length)}
            >
              Select all
            </button>
            <button className="btn-secondary text-xs px-3 py-1.5" onClick={() => setSelected({})}>
              Clear
            </button>
          </div>
        )}
        <RunProgress text={progress} onStop={busy ? run.cancel : undefined} />
        {unprepared.length === 0 && (
          <p className="text-sm text-ink-400">
            No unprepared jobs in your list.{" "}
            <Link href="/jobs" className="text-neon-400 underline">
              Find matches first →
            </Link>
          </p>
        )}
        {queuePage.pageItems.map((job) => (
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
              {!isVerifiedSource(job.source) && (
                <span className="badge-red" title="AI-researched lead: the role and link may not exist, so no kit is prepared for it">
                  ⚠ unverified
                </span>
              )}
              <span className="badge-green">{job.aiScored === false ? `~${job.matchScore}` : `${job.matchScore}%`}</span>
            </span>
            </span>
            <button
              className="grid place-items-center w-8 h-8 -mr-1.5 shrink-0 rounded-lg text-xs text-coral-400 hover:bg-ink-700"
              title="Not interested: hide this job"
              aria-label={`Hide ${job.title} at ${job.company}`}
              onClick={(e) => {
                e.preventDefault();
                dismissJob(job);
              }}
            >
              ✕
            </button>
          </label>
        ))}
        <Pager
          page={queuePage.page}
          pageCount={queuePage.pageCount}
          total={unprepared.length}
          unit="jobs"
          onPage={queuePage.setPage}
        />
      </div>

      {/* Opened but unconfirmed, asked before the rest of the list. */}
      <ConfirmSubmitted
        items={pendingConfirm}
        onSubmitted={markApplied}
        onNotYet={markNotApplied}
        onAll={markAllApplied}
      />

      {/* Prepared applications */}
      {apps.length > 0 && (
        <div id="prepared" className="space-y-4 scroll-mt-20">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h2 className="h2">Your kits</h2>
              <p className="text-xs text-ink-400 mt-1">
                {apps.filter((a) => a.status === "applied").length} you submitted ·{" "}
                {apps.filter((a) => a.status !== "applied").length} still waiting on you
              </p>
            </div>
            <button className="btn-secondary text-xs" onClick={openPending}>
              ↗ Open next {TAB_BATCH} for me to submit
            </button>
          </div>
          {appsPage.pageItems.map((app) => (
            <AppCard
              key={app.jobId}
              app={app}
              portals={profile?.portals || []}
              onApplied={() => markApplied(app.jobId)}
              onOutcome={(o) => setOutcome(app.jobId, o)}
              onRemove={(hideJob) => removeApp(app.jobId, hideJob)}
            />
          ))}
          <Pager
            page={appsPage.page}
            pageCount={appsPage.pageCount}
            total={appsList.length}
            unit="applications"
            onPage={appsPage.setPage}
          />
        </div>
      )}
    </div>
  );
}

function AppCard({
  app,
  portals,
  onApplied,
  onOutcome,
  onRemove,
}: {
  app: PreparedApplication;
  portals: string[];
  onApplied: () => void;
  onOutcome: (o: OutcomeStage) => void;
  onRemove: (hideJob: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState("");
  // Same wording as the Auto-Pilot tab — see lib/applyStatus.ts.
  const stage = stageInfo(kitStage(app));
  // Built from the kit, which keeps working after the job has left the match list.
  const job = { title: app.jobTitle, company: app.company, url: app.url };

  async function downloadLetter() {
    try {
      const { buildLetterPdf, downloadBlob } = await import("@/lib/pdf/resumeDoc");
      const name = store.getProfile().name || "Candidate";
      downloadBlob(
        await buildLetterPdf(name, `Cover Letter — ${app.jobTitle}, ${app.company}`, app.coverLetter),
        `${name.replace(/\s+/g, "_")}_CoverLetter_${app.company.replace(/\s+/g, "_")}.pdf`
      );
    } catch {
      setCopied("failed:pdf");
      setTimeout(() => setCopied(""), 3000);
    }
  }

  async function copy(label: string, text: string) {
    // Reports a failed copy instead of claiming success: an empty paste into an
    // application form is worse than a visible error.
    const ok = await copyText(text);
    setCopied(ok ? label : `failed:${label}`);
    setTimeout(() => setCopied(""), ok ? 1500 : 3000);
  }

  return (
    <div className="card p-5">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h3 className="font-display font-bold text-ink-100">{app.jobTitle}</h3>
          <p className="text-sm text-ink-300">{app.company}</p>
        </div>
        <div className="flex items-center gap-2">
          <span className={`badge-${stage.tone}`}>{stage.label}</span>
        </div>
      </div>

      <p className="text-xs text-ink-400 mt-2">{stage.next}</p>

      <div className="flex flex-wrap gap-2 mt-3">
        {portals.map((p) => (
          <a
            key={p}
            href={safeHref(portalSearchUrl(p, job))}
            target="_blank"
            rel="noreferrer"
            className="btn-secondary text-xs px-3 py-1.5"
          >
            Apply on {p} ↗
          </a>
        ))}
        {safeHref(app.url) && (
          <a href={safeHref(app.url)} target="_blank" rel="noreferrer" className="btn-secondary text-xs px-3 py-1.5">
            Direct listing ↗
          </a>
        )}
        {app.status !== "applied" && (
          <button className="btn-primary text-xs px-3 py-1.5" onClick={onApplied}>
            I submitted this
          </button>
        )}
        <button className="btn-secondary text-xs px-3 py-1.5" onClick={() => onRemove(false)}>
          Discard kit
        </button>
        <button
          className="btn-danger text-xs px-3 py-1.5"
          title="Removes the kit and hides this job for good"
          onClick={() => onRemove(true)}
        >
          Not interested
        </button>
      </div>

      {app.status === "applied" && (
        <div className="mt-3 pt-3 border-t border-ink-800">
          <p className="text-[11px] uppercase tracking-wider text-ink-400 font-semibold mb-2">
            What happened?
          </p>
          <div className="flex gap-1.5 flex-wrap">
            {OUTCOME_STAGES.map((o) => (
              <button
                key={o}
                onClick={() => onOutcome(o)}
                aria-pressed={app.outcome === o}
                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold border capitalize transition ${
                  app.outcome === o
                    ? o === "offer"
                      ? "chip-on"
                      : o === "rejected" || o === "ghosted"
                      ? "bg-coral-500/15 text-coral-400 border-coral-500/40"
                      : "bg-sky2-500/15 text-sky2-400 border-sky2-500/40"
                    : "chip-off"
                }`}
              >
                {o}
              </button>
            ))}
          </div>
        </div>
      )}

      <button className="text-xs text-neon-400 mt-3 hover:underline" onClick={() => setOpen(!open)}>
        {open ? "Hide application kit ▲" : "Open application kit ▼"}
      </button>

      {open && (
        <div className="mt-4 space-y-4">
          <div>
            <div className="flex items-center justify-between mb-1.5 gap-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-ink-300">
                Cover letter
              </h4>
              <div className="flex gap-3">
                <button className="text-xs text-neon-400 hover:underline" onClick={downloadLetter}>
                  {copied === "failed:pdf" ? "PDF failed" : "⬇ PDF"}
                </button>
                <button
                  className="text-xs text-neon-400 hover:underline"
                  onClick={() => copy("cover", app.coverLetter)}
                >
                  {copied === "cover" ? "Copied ✓" : copied === "failed:cover" ? "Copy failed" : "Copy"}
                </button>
              </div>
            </div>
            <p className="text-xs text-ink-200 leading-relaxed bg-ink-850 rounded-xl p-3 whitespace-pre-wrap">
              {app.coverLetter}
            </p>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <h4 className="text-xs font-bold uppercase tracking-wider text-ink-300">
                Tailored resume bullets
              </h4>
              <button
                className="text-xs text-neon-400 hover:underline"
                onClick={() => copy("bullets", app.tailoredHighlights.join("\n"))}
              >
                {copied === "bullets" ? "Copied ✓" : copied === "failed:bullets" ? "Copy failed" : "Copy all"}
              </button>
            </div>
            <ul className="space-y-1.5 bg-ink-850 rounded-xl p-3">
              {app.tailoredHighlights.map((h, i) => (
                <li key={i} className="text-xs text-ink-200 flex gap-2">
                  <span className="text-neon-400">▸</span> {h}
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-ink-300 mb-1.5">
              Screening answers
            </h4>
            <div className="space-y-2">
              {app.screeningAnswers.map((qa, i) => (
                <div key={i} className="bg-ink-850 rounded-xl p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-ink-100">{qa.question}</p>
                    <button
                      className="text-xs text-neon-400 hover:underline shrink-0"
                      onClick={() => copy(`qa${i}`, qa.answer)}
                    >
                      {copied === `qa${i}` ? "✓" : copied === `failed:qa${i}` ? "failed" : "Copy"}
                    </button>
                  </div>
                  <p className="text-xs text-ink-300 mt-1 leading-relaxed">{qa.answer}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
