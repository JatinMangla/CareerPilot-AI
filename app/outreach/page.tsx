"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { store } from "@/lib/store";
import { jsonTask } from "@/lib/aiClient";
import { confirmMarkers } from "@/lib/claimCheck";
import { Pager, usePaged } from "@/components/Pager";
import type { SentEmail } from "@/lib/types";
import CopyButton from "@/components/CopyButton";

type Mode = "new" | "reply";

const PAGE_SIZE = 15;

export default function OutreachPage() {
  const [mode, setMode] = useState<Mode>("new");
  const [to, setTo] = useState("");
  const [cc, setCc] = useState("");
  const [role, setRole] = useState("React Developer");
  const [company, setCompany] = useState("");
  const [context, setContext] = useState("");
  const [tone, setTone] = useState("professional and direct");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [note, setNote] = useState("");
  const [attachResume, setAttachResume] = useState(true);
  const [shareCompensation, setShareCompensation] = useState(false);
  const [busy, setBusy] = useState<"" | "compose" | "send">("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [sent, setSent] = useState<SentEmail[]>([]);
  const [hasResume, setHasResume] = useState(true);
  /** The inbox mail being answered, so the reply threads and the mail gets closed. */
  const [replyOf, setReplyOf] = useState<{ messageId?: string; subject?: string; uid?: string } | null>(null);
  /** The sent email a follow-up is for, whose reminder ends once this goes out. */
  const [followUpOf, setFollowUpOf] = useState<string | null>(null);

  // Newest first — the list is stored in send order.
  const sentList = useMemo(() => sent.slice().reverse(), [sent]);
  const sentPage = usePaged(sentList, PAGE_SIZE, null);

  useEffect(() => {
    setSent(store.getEmails());
    setHasResume(!!store.getResume()?.text);

    // Picked "Reply with AI" in the Job Inbox? Prefill everything.
    const draft = store.takeDraft();
    if (draft) {
      setMode(draft.mode);
      setTo(draft.to);
      if (draft.role) setRole(draft.role);
      if (draft.company) setCompany(draft.company);
      if (draft.context) setContext(draft.context);
      if (draft.inboxUid) {
        setReplyOf({ messageId: draft.inReplyTo, subject: draft.replySubject, uid: draft.inboxUid });
      }
    }
  }, []);

  function startFollowUp(e: SentEmail) {
    setMode("reply");
    setTo(e.to);
    setRole(e.role);
    setCompany(e.company || "");
    setReplyOf(null);
    setFollowUpOf(e.id);
    // Whatever was being written was for someone else, and Send would be live.
    setSubject("");
    setBody("");
    setNote("");
    setCc("");
    setContext(
      `I sent this on ${new Date(e.at).toLocaleDateString()} and haven't heard back. Write a short, polite follow-up that adds one new reason I'm a fit — do not repeat the original email.\n\nOriginal:\n${e.body}`
    );
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /**
   * A new recipient or mode means this is no longer that reply or follow-up.
   * Left set, the email threaded into the wrong conversation and closed the
   * wrong inbox mail and reminder.
   */
  function unlink() {
    setReplyOf(null);
    setFollowUpOf(null);
  }

  /** Ends a reminder: they replied elsewhere, or it isn't worth chasing. */
  function clearFollowUp(id: string) {
    const next = store.getEmails().map((e) => (e.id === id ? { ...e, followUpDue: undefined } : e));
    store.setEmails(next);
    setSent(next);
  }

  async function compose() {
    const resume = store.getResume();
    if (!resume?.text) return setError("Add your resume first — the email quotes it.");
    setError("");
    setSuccess("");
    setBusy("compose");
    try {
      const out = await jsonTask<{ subject: string; body: string; note: string }>(
        "compose_email",
        {
          mode,
          role: role || "React Developer",
          company,
          toEmail: to,
          context,
          tone,
          resume: resume.text,
          profile: store.getProfile(),
          shareCompensation,
        }
      );
      // Mail clients thread on the subject as well as the headers, so a reply keeps
      // theirs rather than taking the AI's fresh one.
      const original = replyOf?.subject;
      setSubject(original ? (/^re:/i.test(original) ? original : `Re: ${original}`) : out.subject);
      setBody(out.body);
      setNote(out.note);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }

  async function send() {
    if (!to.trim()) return setError("Who should this go to? Add the HR email.");
    if (!subject.trim() || !body.trim()) return setError("Generate or write the email first.");
    const resumeText = attachResume ? store.getResume()?.text : "";
    if (attachResume && !resumeText) {
      return setError("There is no resume to attach. Add one, or untick \"Attach resume\".");
    }
    const open = confirmMarkers(`${subject}\n${body}\n${resumeText}`);
    if (
      open &&
      !window.confirm(
        `${open} "[confirm …]" note${open > 1 ? "s are" : " is"} still in this email or the attached resume. Send anyway?`
      )
    ) {
      return;
    }
    setError("");
    setSuccess("");
    setBusy("send");
    try {
      const profile = store.getProfile();
      let attachment: { base64: string; filename: string } | undefined;

      if (attachResume) {
        const resume = store.getResume();
        if (resume?.text) {
          const { buildResumePdf } = await import("@/lib/pdf/resumeDoc");
          const tplRaw = window.localStorage.getItem("cp_pdf_template");
          const blob = await buildResumePdf(
            resume.text,
            profile.name,
            tplRaw === "modern" ? "modern" : "classic"
          );
          const bytes = new Uint8Array(await blob.arrayBuffer());
          let binary = "";
          for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
          attachment = {
            base64: btoa(binary),
            filename: `${profile.name.replace(/\s+/g, "_")}_Resume.pdf`,
          };
        }
      }

      const res = await fetch("/api/email/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          to: to.trim(),
          cc: cc.trim() || undefined,
          subject: subject.trim(),
          text: body.trim(),
          fromName: profile.name,
          attachment,
          inReplyTo: replyOf?.messageId,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || `Send failed (${res.status})`);
        return;
      }

      const record: SentEmail = {
        id: `${Date.now()}`,
        to: to.trim(),
        cc: cc.trim() || undefined,
        subject: subject.trim(),
        body: body.trim(),
        role,
        company: company || undefined,
        hadAttachment: !!attachment,
        at: Date.now(),
        // One nudge per email. A follow-up does not start another reminder, and it
        // ends the one it answers: that stayed overdue for good, so the banner
        // kept asking about mail already chased.
        followUpDue: followUpOf ? undefined : Date.now() + 5 * 24 * 60 * 60 * 1000,
      };
      const next = [
        ...store.getEmails().map((e) => (e.id === followUpOf ? { ...e, followUpDue: undefined } : e)),
        record,
      ];
      store.setEmails(next);
      setSent(next);
      if (replyOf?.uid) {
        store.setInbox(store.getInbox().map((m) => (m.uid === replyOf.uid ? { ...m, handled: true } : m)));
      }
      setReplyOf(null);
      setFollowUpOf(null);
      setSuccess(`✅ Sent to ${record.to} from your Gmail — a copy is in your Sent folder.`);
      setSubject("");
      setBody("");
      setNote("");
      setTo("");
      setContext("");
      setCompany("");
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }

  const dueFollowUps = sent.filter(
    (e) => e.followUpDue && Date.now() > e.followUpDue
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="h1">HR Outreach</h1>
        <p className="muted mt-1">
          Write to a hiring contact — or reply to one — and send it{" "}
          <b className="text-ink-100">from your own Gmail</b>, resume attached. Replies
          come straight back to your inbox.
        </p>
      </div>

      {!hasResume && (
        <div className="card-pad text-sm text-ink-300">
          <Link href="/resume" className="text-neon-400 underline">
            Add your resume
          </Link>{" "}
          first — the email is written from it and attached to it.
        </div>
      )}

      {dueFollowUps.length > 0 && (
        <div className="alert-warn">
          ⏰ {dueFollowUps.length} email{dueFollowUps.length > 1 ? "s" : ""} sent 5+ days
          ago with no follow-up — scroll down to nudge them.
        </div>
      )}

      {error && (
        <div role="alert" className="alert-error whitespace-pre-wrap">
          {error}
        </div>
      )}
      {success && (
        <div className="alert-success">
          {success}
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-5">
        {/* Inputs */}
        <div className="card-pad space-y-4">
          <div className="flex gap-2">
            {(["new", "reply"] as Mode[]).map((m) => (
              <button
                key={m}
                onClick={() => {
                  if (m !== mode) unlink();
                  setMode(m);
                }}
                aria-pressed={mode === m}
                className={`flex-1 rounded-xl px-3 py-2 text-xs font-semibold border transition ${
                  mode === m
                    ? "chip-on"
                    : "chip-off"
                }`}
              >
                {m === "new" ? "✉ New application email" : "↩ Reply to HR"}
              </button>
            ))}
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="label" htmlFor="outreach-hr-hiring-manager-email">HR / hiring manager email *</label>
              <input id="outreach-hr-hiring-manager-email"
                className="input"
                type="email"
                placeholder="hr@company.com"
                value={to}
                onChange={(e) => {
                  setTo(e.target.value);
                  unlink();
                }}
              />
            </div>
            <div>
              <label className="label" htmlFor="outreach-role-post">Role (post)</label>
              <input id="outreach-role-post"
                className="input"
                value={role}
                onChange={(e) => setRole(e.target.value)}
                placeholder="React Developer"
              />
            </div>
            <div>
              <label className="label" htmlFor="outreach-company-optional">Company (optional)</label>
              <input id="outreach-company-optional"
                className="input"
                value={company}
                onChange={(e) => setCompany(e.target.value)}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="label" htmlFor="outreach-cc-optional">CC (optional)</label>
              <input id="outreach-cc-optional"
                className="input"
                type="email"
                value={cc}
                onChange={(e) => setCc(e.target.value)}
              />
            </div>
          </div>

          <div>
            <label className="label">
              {mode === "reply"
                ? "Paste HR's message (so the AI answers everything they asked)"
                : "Job description or any context (optional)"}
            </label>
            <textarea aria-label="Context: job description or their email"
              className="input min-h-[150px] resize-y"
              placeholder={
                mode === "reply"
                  ? "Paste the email you received…"
                  : "Paste the JD, or leave empty for a strong general application."
              }
              value={context}
              onChange={(e) => setContext(e.target.value)}
            />
          </div>

          <div>
            <label className="label" htmlFor="outreach-tone">Tone</label>
            <select id="outreach-tone" className="input" value={tone} onChange={(e) => setTone(e.target.value)}>
              <option>professional and direct</option>
              <option>warm and personable</option>
              <option>confident and senior</option>
              <option>brief — under 100 words</option>
            </select>
          </div>

          <label className="flex items-start gap-2.5 text-xs text-ink-300 cursor-pointer">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={shareCompensation}
              onChange={(e) => setShareCompensation(e.target.checked)}
            />
            <span>
              Include my notice period and expected CTC if they ask. Off by default, so a
              reply never hands those to a sender you haven&apos;t checked.
            </span>
          </label>

          <button
            className="btn-primary w-full"
            onClick={compose}
            disabled={!!busy || !hasResume}
          >
            {busy === "compose" ? "Writing…" : "✦ Write my email"}
          </button>
        </div>

        {/* Draft + send */}
        <div className="card-pad space-y-4">
          <h2 className="h2">Draft</h2>
          {replyOf?.messageId && (
            <p className="text-xs text-ink-400">Goes out as a reply in their email thread.</p>
          )}
          <div>
            <label className="label" htmlFor="outreach-subject">Subject</label>
            <input id="outreach-subject"
              className="input"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Generated subject appears here — editable"
            />
          </div>
          <div>
            <label className="label" htmlFor="outreach-body-edit-anything-before-sendin">Body — edit anything before sending</label>
            <textarea id="outreach-body-edit-anything-before-sendin"
              className="input min-h-[300px] resize-y text-[13px] leading-relaxed"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Your email will appear here, ready to edit and send."
            />
          </div>

          {note && (
            <p className="text-xs text-ink-400 bg-ink-850 rounded-xl px-3 py-2 leading-relaxed">
              💡 {note}
            </p>
          )}

          <label className="flex items-center gap-2.5 text-sm text-ink-200 cursor-pointer">
            <input
              type="checkbox"
              className="accent-[#17c996] w-4 h-4"
              checked={attachResume}
              onChange={(e) => setAttachResume(e.target.checked)}
            />
            Attach my resume as PDF
          </label>

          <div className="flex gap-2 flex-wrap">
            <button
              className="btn-primary"
              onClick={send}
              disabled={!!busy || !subject.trim() || !body.trim()}
            >
              {busy === "send" ? "Sending…" : "➤ Send from my Gmail"}
            </button>
            <CopyButton text={`${subject}\n\n${body}`} disabled={!body.trim()} />
          </div>
          <p className="text-[11px] text-ink-400 leading-relaxed">
            Sends via Gmail SMTP as{" "}
            <b className="text-ink-200">{store.getProfile().email}</b> — HR sees your real
            address, replies reach your inbox, and Gmail keeps a copy in Sent.
          </p>
        </div>
      </div>

      {/* History */}
      {sent.length > 0 && (
        <div className="card-pad">
          <h2 className="h2 mb-4">Sent ({sent.length})</h2>
          <div className="space-y-3">
            {sentPage.pageItems.map((e) => {
                const overdue = e.followUpDue && Date.now() > e.followUpDue;
                return (
                  <div key={e.id} className="bg-ink-850 rounded-xl p-3">
                    <div className="flex items-start justify-between gap-3 flex-wrap">
                      <div className="min-w-0">
                        <p className="text-sm text-ink-100 font-semibold truncate">
                          {e.subject}
                        </p>
                        <p className="text-xs text-ink-400">
                          to {e.to} · {e.role}
                          {e.company ? ` @ ${e.company}` : ""} ·{" "}
                          {new Date(e.at).toLocaleDateString()}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {e.hadAttachment && <span className="badge-blue">📎 resume</span>}
                        {overdue ? (
                          <>
                            <button className="badge-amber hover:opacity-80" onClick={() => startFollowUp(e)}>
                              ⏰ follow up
                            </button>
                            <button
                              className="text-[11px] text-ink-400 hover:text-ink-200"
                              onClick={() => clearFollowUp(e.id)}
                            >
                              No need
                            </button>
                          </>
                        ) : (
                          <span className="badge-green">sent</span>
                        )}
                      </div>
                    </div>
                  </div>
                );
            })}
          </div>
          <Pager
            page={sentPage.page}
            pageCount={sentPage.pageCount}
            total={sentList.length}
            unit="emails"
            onPage={sentPage.setPage}
          />
        </div>
      )}
    </div>
  );
}
