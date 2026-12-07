"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { store } from "@/lib/store";
import { applySummary, nextApplyAction, type ApplySummary } from "@/lib/applyStatus";
import { isBlockedListing } from "@/lib/jobFilters";

/**
 * The top of /apply: who does what, and where every application stands.
 *
 * The page it sits above prepares applications and never sends them, but you
 * could not tell that from the screen: the flows are called "Auto-Pilot" and
 * "auto-apply", the per-job states were internal words ("exported",
 * "approved"), and the two tabs each showed half the picture. So the honest
 * questions — is the AI applying for me? which ones went out? what do I do
 * next? — had no answer anywhere, and the reassuring sentence was muted body
 * text three paragraphs in.
 *
 * This answers all three before anything else renders, and it counts both
 * lists, so the numbers do not change when you switch tabs.
 */
export default function ApplyStatusBoard() {
  const [summary, setSummary] = useState<ApplySummary | null>(null);
  const [jobsWaiting, setJobsWaiting] = useState(0);

  /**
   * Re-read on every focus and storage event. The counts move because of what
   * happens in the tabs below (and on the other tab of this page), so a value
   * read once at mount goes stale and quietly contradicts the list under it.
   */
  useEffect(() => {
    const read = () => {
      const queue = store.getQueue();
      const apps = store.getApps();
      setSummary(applySummary(queue, apps));
      const taken = new Set([...queue.map((q) => q.jobId), ...apps.map((a) => a.jobId)]);
      setJobsWaiting(
        store.getJobs().filter((j) => !taken.has(j.id) && !isBlockedListing(j.url, j.company))
          .length
      );
    };
    read();
    window.addEventListener("focus", read);
    window.addEventListener("storage", read);
    const t = setInterval(read, 2000);
    return () => {
      window.removeEventListener("focus", read);
      window.removeEventListener("storage", read);
      clearInterval(t);
    };
  }, []);

  if (!summary) return null;
  const next = nextApplyAction(summary, jobsWaiting);

  const tiles: { n: number; label: string; hint: string; tone: string }[] = [
    {
      n: summary.needsYou,
      label: "Waiting on your answer",
      hint: "The AI will not claim something new without your yes.",
      tone: summary.needsYou ? "text-amberx-400" : "text-ink-500",
    },
    {
      n: summary.ready,
      label: "Ready for you to submit",
      hint: "Prepared in full. Not sent — opening it is up to you.",
      tone: summary.ready ? "text-sky2-400" : "text-ink-500",
    },
    {
      n: summary.opened,
      label: "Opened, not confirmed",
      hint: "Handed to you in a tab. We cannot tell whether you pressed Submit.",
      tone: summary.opened ? "text-amberx-400" : "text-ink-500",
    },
    {
      n: summary.submitted,
      label: "You submitted",
      hint: "The only applications that exist. Each one you confirmed yourself.",
      tone: summary.submitted ? "text-neon-400" : "text-ink-500",
    },
  ];

  return (
    <div className="space-y-4">
      {/* The question this page kept failing to answer, answered first. */}
      <div className="alert-info">
        <b className="text-sky2-400">No, the AI is not applying for you.</b> It does every
        step except the last one — picks nothing on its own, tailors your resume, writes the
        cover letter and the screening answers, then opens each application in a tab.{" "}
        <b className="text-ink-100">You read it and press Submit on the employer&apos;s own
        site.</b>{" "}
        That is deliberate: a sent application cannot be recalled, so one mis-filled field
        would be permanent. An application counts here only when you say you sent it.
      </div>

      <p className="text-[11px] text-ink-500 -mb-1">
        Counted across both tabs. Each tab below shows only its own share, so its numbers are
        smaller than these.
      </p>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {tiles.map((t) => (
          <div key={t.label} className="card p-4" title={t.hint}>
            <div className={`font-display font-bold text-2xl ${t.tone}`}>{t.n}</div>
            <div className="text-xs font-semibold text-ink-200 mt-0.5">{t.label}</div>
            <p className="text-[11px] text-ink-500 mt-1 leading-snug">{t.hint}</p>
          </div>
        ))}
      </div>

      {/* One next step, not five equal-looking ones. */}
      <div className="card-pad flex items-start justify-between gap-4 flex-wrap">
        <div className="min-w-[14rem] flex-1">
          <div className="text-[11px] font-bold uppercase tracking-wider text-neon-400">
            Do this next
          </div>
          <div className="font-display font-bold text-ink-100 mt-1">{next.headline}</div>
          <p className="text-xs text-ink-400 mt-1 leading-relaxed">{next.detail}</p>
        </div>
        <Link href={next.href} className="btn-primary shrink-0">
          {next.cta} →
        </Link>
      </div>
    </div>
  );
}
