"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { store } from "@/lib/store";
import { offerUndo } from "@/lib/undo";
import { jsonTask } from "@/lib/aiClient";
import { isVerifiedSource } from "@/lib/ats";
import { isBlockedListing } from "@/lib/jobFilters";
import { Pager, usePaged } from "@/components/Pager";
import PeopleYouKnow from "@/components/PeopleYouKnow";
import { askPlan } from "@/lib/connections";
import type { Contact, Job, ReferralPlan, ReferralRecord, ReferralStage } from "@/lib/types";
import CopyButton from "@/components/CopyButton";

const STAGES: { key: ReferralStage; label: string; tone: string }[] = [
  { key: "planned", label: "Planned", tone: "badge-blue" },
  { key: "asked", label: "Asked", tone: "badge-amber" },
  { key: "accepted", label: "Connected", tone: "badge-amber" },
  { key: "referred", label: "✓ Referred", tone: "badge-green" },
  { key: "declined", label: "Declined", tone: "badge-red" },
];

const PAGE_SIZE = 10;

export default function ReferralsPage() {
  const router = useRouter();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [records, setRecords] = useState<ReferralRecord[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [busyJob, setBusyJob] = useState("");
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);

  // Newest plan first; stored in creation order.
  const recordsList = useMemo(() => records.slice().reverse(), [records]);
  const recordsPage = usePaged(recordsList, PAGE_SIZE, null);

  useEffect(() => {
    setJobs(store.getJobs());
    setRecords(store.getReferrals());
    setContacts(store.getContacts());
  }, []);

  function addPlan(job: Job, plan: ReferralPlan, contact?: string) {
    const rec: ReferralRecord = {
      id: `${Date.now()}`,
      jobId: job.id,
      jobTitle: job.title,
      company: job.company,
      contact,
      stage: "planned",
      plan,
      at: Date.now(),
      updatedAt: Date.now(),
    };
    save([...store.getReferrals(), rec]);
    setOpenId(rec.id);
    return rec.id;
  }

  /** Someone you know: written here from your profile, with no AI call. */
  function askContact(job: Job, contact: Contact) {
    const id = addPlan(job, askPlan(contact, job, store.getProfile()), contact.name);
    recordsPage.setPage(1); // newest first
    setTimeout(() => document.getElementById(`plan-${id}`)?.scrollIntoView({ behavior: "smooth" }), 50);
  }

  function save(next: ReferralRecord[]) {
    store.setReferrals(next);
    setRecords([...next]);
  }

  async function planFor(job: Job) {
    const resume = store.getResume();
    if (!resume?.text) return setError("Add your resume first — the ask is built from it.");
    setError("");
    setBusyJob(job.id);
    try {
      const plan = await jsonTask<ReferralPlan>("referral_plan", {
        job,
        resume: resume.text,
        profile: store.getProfile(),
      });
      addPlan(job, plan);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusyJob("");
    }
  }

  function setStage(id: string, stage: ReferralStage) {
    save(
      store.getReferrals().map((r) =>
        r.id === id ? { ...r, stage, updatedAt: Date.now() } : r
      )
    );
  }

  function remove(id: string) {
    const rec = store.getReferrals().find((r) => r.id === id);
    save(store.getReferrals().filter((r) => r.id !== id));
    if (rec) offerUndo(`Removed: ${rec.company} referral plan`, () => save([...store.getReferrals(), rec]));
  }

  function emailIt(rec: ReferralRecord) {
    store.setDraft({
      mode: "new",
      to: "",
      role: rec.jobTitle,
      company: rec.company,
      context:
        `I'm asking for a referral (not applying cold) to ${rec.jobTitle} at ${rec.company}. ` +
        `Use this as the basis and keep it short and forwardable:\n\n${rec.plan.coldEmail.body}`,
    });
    router.push("/outreach");
  }

  // Best matches first. This took the first twelve in the order they were found,
  // and anything after them could not be reached at all.
  const withoutPlan = useMemo(
    () =>
      jobs
        .filter(
          (j) =>
            !records.some((r) => r.jobId === j.id) &&
            isVerifiedSource(j.source) &&
            !isBlockedListing(j.url, j.company)
        )
        .sort((a, b) => b.matchScore - a.matchScore),
    [jobs, records]
  );
  const pickPage = usePaged(withoutPlan, PAGE_SIZE, null);
  const referred = records.filter((r) => r.stage === "referred").length;
  const asked = records.filter((r) => r.stage !== "planned").length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="h1">Referrals</h1>
        <p className="muted mt-1">
          In the hiring software company Ashby&apos;s own data, about{" "}
          <b className="text-neon-400">40%</b> of referred applicants reached an interview, against{" "}
          <b className="text-coral-400">3%</b> of those who applied directly. Part of that is that
          stronger candidates get referred.
        </p>
      </div>

      <div className="alert-info">
        <b className="text-sky2-400">What this does and doesn&apos;t do.</b> It writes the ask
        and shows who you already know, from the file LinkedIn gives you. It never opens LinkedIn
        itself, because that breaks their terms and risks your account. Where you know nobody, it
        says who to look for and you do the searching.
      </div>

      {error && (
        <div role="alert" className="alert-error">
          {error}
        </div>
      )}

      {records.length > 0 && (
        <div className="grid grid-cols-3 gap-4">
          <Stat label="Referral asks" value={String(records.length)} tone="text-sky2-400" />
          <Stat label="Sent" value={String(asked)} tone="text-amberx-400" />
          <Stat label="Referred" value={String(referred)} tone="text-neon-400" />
        </div>
      )}

      <PeopleYouKnow jobs={withoutPlan} contacts={contacts} onContacts={setContacts} onAsk={askContact} />

      {/* Pick a job */}
      <div className="card-pad space-y-3">
        <h2 className="h2">Plan a referral</h2>
        {withoutPlan.length === 0 ? (
          <p className="text-sm text-ink-400">
            {jobs.length === 0 ? (
              <>
                No jobs yet —{" "}
                <Link href="/jobs" className="text-neon-400 underline">
                  find matches first
                </Link>
                .
              </>
            ) : (
              "Every job in your list already has a referral plan."
            )}
          </p>
        ) : (
          pickPage.pageItems.map((job) => (
            <div
              key={job.id}
              className="flex items-center gap-3 rounded-xl px-3 py-2.5 bg-ink-850"
            >
              <div className="min-w-0 flex-1">
                <p className="text-sm text-ink-100 truncate">{job.title}</p>
                <p className="text-xs text-ink-400">
                  {job.company} · {job.aiScored === false ? `~${job.matchScore} quick score` : `${job.matchScore}% match`}
                </p>
              </div>
              <button
                className="btn-primary text-xs px-3 py-1.5 shrink-0"
                onClick={() => planFor(job)}
                disabled={!!busyJob}
              >
                {busyJob === job.id ? "Writing…" : "Plan ask"}
              </button>
            </div>
          ))
        )}
        <Pager
          page={pickPage.page}
          pageCount={pickPage.pageCount}
          total={withoutPlan.length}
          unit="jobs"
          onPage={pickPage.setPage}
        />
      </div>

      {/* Plans */}
      {recordsPage.pageItems.map((rec) => {
        const open = openId === rec.id;
        const stage = STAGES.find((s) => s.key === rec.stage)!;
        return (
            <div key={rec.id} id={`plan-${rec.id}`} className="card p-5 scroll-mt-20">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <h3 className="font-display font-bold text-ink-100">{rec.jobTitle}</h3>
                  <p className="text-sm text-ink-300">
                    {rec.company}
                    {rec.contact && <span className="text-ink-400"> · ask {rec.contact}</span>}
                  </p>
                </div>
                <span className={stage.tone}>{stage.label}</span>
              </div>

              <p className="text-xs text-ink-400 mt-2 italic">{rec.plan.risk}</p>

              <div className="flex gap-2 mt-3 flex-wrap">
                {STAGES.map((s) => (
                  <button
                    key={s.key}
                    onClick={() => setStage(rec.id, s.key)}
                    aria-pressed={rec.stage === s.key}
                    className={`rounded-full px-3 py-1 text-[11px] font-semibold border transition ${
                      rec.stage === s.key
                        ? "chip-on"
                        : "chip-off"
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              <div className="flex gap-3 mt-3 flex-wrap text-xs">
                <button
                  className="text-neon-400 hover:underline"
                  onClick={() => setOpenId(open ? null : rec.id)}
                >
                  {open ? "Hide messages ▲" : "Show messages ▼"}
                </button>
                {/* Outreach rewrites it with the AI, and a contact's name must not go there. */}
                {!rec.contact && (
                  <button className="text-neon-400 hover:underline" onClick={() => emailIt(rec)}>
                    ✉ Send as email
                  </button>
                )}
                <button className="text-coral-400 hover:underline" onClick={() => remove(rec.id)}>
                  Remove
                </button>
              </div>

              {open && (
                <div className="mt-4 space-y-4">
                  <Block title="Who to ask">
                    <ul className="space-y-1.5">
                      {rec.plan.whoToAsk.map((w, i) => (
                        <li key={i} className="text-xs text-ink-300 flex gap-2">
                          <span className="text-neon-400">{i + 1}.</span> {w}
                        </li>
                      ))}
                    </ul>
                  </Block>

                  {rec.plan.searchQueries.length > 0 && <Block title="Search for them">
                    <div className="space-y-1.5">
                      {rec.plan.searchQueries.map((q, i) => (
                        <div key={i} className="flex items-center gap-2">
                          <code className="flex-1 text-[11px] text-ink-200 bg-ink-900 rounded px-2 py-1.5 break-all">
                            {q}
                          </code>
                          <a
                            href={`https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(q)}`}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[11px] text-neon-400 hover:underline shrink-0"
                          >
                            search ↗
                          </a>
                        </div>
                      ))}
                    </div>
                  </Block>}

                  {/* Empty for someone you are already connected to. */}
                  {rec.plan.connectionNote && <Copyable
                    title={`LinkedIn connection note (${rec.plan.connectionNote.length}/300${
                      rec.plan.connectionNote.length > 300 ? " — too long, LinkedIn will refuse it" : ""
                    })`}
                    text={rec.plan.connectionNote}
                  />}
                  <Copyable
                    title={rec.contact ? `Message to ${rec.contact}` : "Referral message (after they accept)"}
                    text={rec.plan.referralMessage}
                  />
                  {!rec.contact && <Copyable
                    title={`Cold email — ${rec.plan.coldEmail.subject}`}
                    text={rec.plan.coldEmail.body}
                  />}
                  {rec.plan.whyMeBullets.length > 0 && <Copyable
                    title="Bullets for their internal referral form"
                    text={rec.plan.whyMeBullets.map((b) => `• ${b}`).join("\n")}
                  />}
                </div>
              )}
          </div>
        );
      })}

      <Pager
        page={recordsPage.page}
        pageCount={recordsPage.pageCount}
        total={recordsList.length}
        unit="plans"
        onPage={recordsPage.setPage}
      />
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div className="card-pad">
      <div className="text-xs uppercase tracking-wider text-ink-400 font-semibold">{label}</div>
      <div className={`font-display text-3xl font-bold mt-1.5 ${tone}`}>{value}</div>
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h4 className="text-xs font-bold uppercase tracking-wider text-ink-300 mb-2">{title}</h4>
      {children}
    </div>
  );
}

function Copyable({ title, text }: { title: string; text: string }) {
  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <h4 className="text-xs font-bold uppercase tracking-wider text-ink-300">{title}</h4>
        <CopyButton text={text} className="text-xs text-neon-400 hover:underline shrink-0" />
      </div>
      <p className="text-xs text-ink-200 leading-relaxed bg-ink-850 rounded-xl p-3 whitespace-pre-wrap">
        {text}
      </p>
    </div>
  );
}
