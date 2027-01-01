"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { keepVersions, store } from "@/lib/store";
import { streamTask } from "@/lib/aiClient";
import { confirmMarkers, describeClaims, newClaims } from "@/lib/claimCheck";
import type { ImprovementBrief, ResumeData } from "@/lib/types";

/**
 * The resume part of an improvement. Matches the heading however the model spells
 * it: an exact string missed "## WHAT I CHANGED", and the commentary below it was
 * then saved as part of the resume.
 */
function resumePart(output: string): string {
  return output.split(/^[\s#*=-]*what i changed[\s#*=:-]*$/im)[0].trim();
}

/** How many individual fixes a brief carries. */
function briefCount(b: ImprovementBrief | null): number {
  if (!b) return 0;
  return b.points.length + b.keywords.length + b.weakAreas.length;
}

/**
 * Turn the findings from Validate Resume, plus anything typed by hand, into the
 * instructions the AI actually receives.
 */
function composeInstructions(brief: ImprovementBrief | null, extra: string): string {
  const lines: string[] = [];
  if (briefCount(brief) > 0) {
    lines.push(
      "These are the findings from my latest resume validation. Fix every one of them, and in the WHAT I CHANGED section state how you addressed each:"
    );
    brief!.weakAreas.forEach((w) =>
      lines.push(`- Weak area — ${w.name} scored ${w.score}/100: ${w.feedback}`)
    );
    brief!.points.forEach((p) => lines.push(`- ${p}`));
    if (brief!.keywords.length)
      lines.push(
        `- Work these missing keywords in naturally, only where they are genuinely true of my experience: ${brief!.keywords.join(
          ", "
        )}. Do not keyword-stuff and do not claim anything I have not done.`
      );
  }
  const typed = extra.trim();
  if (typed) lines.push(lines.length ? `Also: ${typed}` : typed);
  return lines.join("\n");
}

/** This device only: unsaved typing and an unaccepted rewrite. */
const DRAFT_KEY = "cp_resume_draft";

export default function ResumePage() {
  const [resume, setResume] = useState<ResumeData | null>(null);
  const [text, setText] = useState("");
  const [instructions, setInstructions] = useState("");
  const [brief, setBrief] = useState<ImprovementBrief | null>(null);
  const [aiOutput, setAiOutput] = useState("");
  /** Only a stream that finished may replace the resume; a stopped or cut-off one may not. */
  const [aiComplete, setAiComplete] = useState(false);
  const [modelNote, setModelNote] = useState("");
  const [claimNote, setClaimNote] = useState("");
  const [busy, setBusy] = useState<"" | "upload" | "improve" | "pdf">("");
  const [error, setError] = useState("");
  const [tpl, setTpl] = useState<"classic" | "modern">("classic");
  const [loaded, setLoaded] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  // Leaving the page ends the stream, instead of letting it run on unseen and
  // spend the day's free quota.
  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    const r = store.getResume();
    setResume(r);
    if (r) setText(r.text);
    // Work that was not saved when the page was left: typing in the editor, or a
    // finished rewrite still waiting for Accept. Only against the same resume.
    try {
      const draft = JSON.parse(window.localStorage.getItem(DRAFT_KEY) || "null");
      if (draft && draft.base === (r?.updatedAt ?? 0)) {
        if (draft.text) setText(draft.text);
        if (draft.aiOutput) {
          setAiOutput(draft.aiOutput);
          setAiComplete(true);
          setClaimNote(describeClaims(newClaims(draft.text || r?.text || "", resumePart(draft.aiOutput))));
        }
      }
    } catch {
      /* nothing to restore */
    }
    setLoaded(true);
    setBrief(store.getBrief());
    const saved = window.localStorage.getItem("cp_pdf_template");
    if (saved === "classic" || saved === "modern") setTpl(saved);
  }, []);

  const dirty = text !== (resume?.text ?? "");

  useEffect(() => {
    if (!loaded) return;
    const rewrite = aiComplete ? aiOutput : "";
    try {
      if (!dirty && !rewrite) window.localStorage.removeItem(DRAFT_KEY);
      else {
        window.localStorage.setItem(
          DRAFT_KEY,
          JSON.stringify({ base: resume?.updatedAt ?? 0, text: dirty ? text : "", aiOutput: rewrite })
        );
      }
    } catch {
      /* storage full: the page still works, it just won't resume */
    }
  }, [loaded, dirty, text, aiOutput, aiComplete, resume]);

  /** Before something replaces what is in the editor. */
  function mayReplace(): boolean {
    return !dirty || window.confirm("You have unsaved changes in the editor. Replace them?");
  }

  /** Keep the on-screen brief and the stored one in step. */
  function updateBrief(next: ImprovementBrief | null) {
    setBrief(next);
    if (next) store.setBrief(next);
    else store.clearBrief();
  }

  function dropPoint(p: string) {
    if (!brief) return;
    updateBrief({ ...brief, points: brief.points.filter((x) => x !== p) });
  }
  function dropKeyword(k: string) {
    if (!brief) return;
    updateBrief({ ...brief, keywords: brief.keywords.filter((x) => x !== k) });
  }
  function dropWeakArea(name: string) {
    if (!brief) return;
    updateBrief({ ...brief, weakAreas: brief.weakAreas.filter((x) => x.name !== name) });
  }

  async function downloadPdf() {
    if (!text.trim()) return setError("Nothing to download — add your resume first.");
    // A "[confirm]" is a detail nobody has verified; it must not reach an
    // employer as if it were fact.
    const markers = confirmMarkers(text);
    if (
      markers &&
      !window.confirm(
        `Your resume still has ${markers} unverified [confirm] marker${markers === 1 ? "" : "s"}. ` +
          `Each one is a detail the AI assumed. Export anyway?`
      )
    )
      return;
    setError("");
    setBusy("pdf");
    try {
      const { buildResumePdf, downloadBlob } = await import("@/lib/pdf/resumeDoc");
      const name = store.getProfile().name || "Resume";
      const blob = await buildResumePdf(text, name, tpl);
      downloadBlob(blob, `${name.replace(/\s+/g, "_")}_Resume.pdf`);
    } catch (err: any) {
      setError(`PDF failed: ${err.message}`);
    } finally {
      setBusy("");
    }
  }

  function pickTemplate(t: "classic" | "modern") {
    setTpl(t);
    window.localStorage.setItem("cp_pdf_template", t);
  }

  function save(newText: string, label: string, fileName?: string) {
    const prev = store.getResume();
    // Unchanged text is not a new version: a new timestamp split the reply rates
    // in two and told Validate its report was out of date.
    if (prev && prev.text === newText && !fileName) {
      setResume(prev);
      setText(newText);
      return;
    }
    const data: ResumeData = {
      text: newText,
      fileName: fileName ?? prev?.fileName,
      updatedAt: Date.now(),
      versions: keepVersions([
        ...(prev?.versions || []),
        ...(prev?.text && prev.text !== newText
          ? [{ text: prev.text, label: `Before: ${label}`, at: prev.updatedAt }]
          : []),
      ]),
    };
    store.setResume(data);
    setResume(data);
    setText(newText);
  }

  async function onUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    // Checked here because the platform turns away larger bodies with an HTML
    // page, which surfaced as "Unexpected token R in JSON".
    if (file.size > 4 * 1024 * 1024) {
      if (fileRef.current) fileRef.current.value = "";
      return setError("That file is over 4 MB. Upload a smaller one, or paste the text.");
    }
    if (!mayReplace()) {
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    setError("");
    setBusy("upload");
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/parse-resume", { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Upload failed (${res.status})`);
      save(data.text, "upload", data.fileName);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy("");
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function improve() {
    if (!text.trim()) return setError("Add your resume text first.");
    setError("");
    setBusy("improve");
    setAiOutput("");
    setAiComplete(false);
    setModelNote("");
    abortRef.current = new AbortController();
    try {
      const final = await streamTask(
        "improve_resume",
        {
          resume: text,
          profile: store.getProfile(),
          instructions: composeInstructions(brief, instructions),
        },
        (full) => setAiOutput(full),
        {
          signal: abortRef.current.signal,
          onMeta: (m) =>
            setModelNote(
              m.fallback
                ? `Written by ${m.model} because the stronger model was busy — worth regenerating later for a sharper version.`
                : ""
            ),
        }
      );
      setAiOutput(final);
      setAiComplete(true);
      setClaimNote(describeClaims(newClaims(text, resumePart(final))));
      store.bumpStat("improvements");
    } catch (err: any) {
      if (err.name !== "AbortError") setError(err.message);
    } finally {
      setBusy("");
    }
  }

  function acceptImproved() {
    const improved = resumePart(aiOutput);
    if (!improved || !aiComplete) return;
    save(improved, "AI improvement");
    setAiOutput("");
    // The findings have been applied — a stale brief would just re-apply them.
    updateBrief(null);
  }

  const fixes = briefCount(brief);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="h1">My Resume</h1>
        <p className="muted mt-1">
          Upload once, then improve it with AI as many times as you like. Everything is
          editable.
        </p>
      </div>

      {error && (
        <div role="alert" className="alert-error">
          {error}
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-5">
        {/* Editor */}
        <div className="card-pad space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <h2 className="h2">Resume text</h2>
            <div className="flex items-center gap-2">
              {resume?.fileName && (
                <span className="badge-blue">{resume.fileName}</span>
              )}
              <button
                className="btn-secondary text-xs"
                onClick={() => fileRef.current?.click()}
                disabled={busy === "upload"}
              >
                {busy === "upload" ? "Parsing…" : "Upload PDF / DOCX / TXT"}
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".pdf,.docx,.txt,.md"
                className="hidden"
                onChange={onUpload}
              />
            </div>
          </div>
          <textarea aria-label="Resume text"
            className="input font-mono text-[13px] leading-relaxed min-h-[420px] resize-y"
            placeholder={"Paste your resume text here, or upload a file above…"}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="flex items-center gap-2 flex-wrap">
            <button
              className="btn-primary"
              onClick={() => save(text, "manual edit")}
              disabled={!text.trim()}
            >
              Save resume
            </button>
            <select aria-label="PDF template"
              className="input w-auto py-2 text-xs"
              value={tpl}
              onChange={(e) => pickTemplate(e.target.value as "classic" | "modern")}
              title="PDF design"
            >
              <option value="classic">Classic (traditional)</option>
              <option value="modern">Modern (tech)</option>
            </select>
            <button
              className="btn-secondary"
              onClick={downloadPdf}
              // The PDF engine is 1.2MB and loads on demand; start when you reach for it.
              onPointerEnter={() => void import("@/lib/pdf/resumeDoc")}
              onFocus={() => void import("@/lib/pdf/resumeDoc")}
              disabled={!text.trim() || busy === "pdf"}
            >
              {busy === "pdf" ? "Generating…" : "⬇ Download PDF"}
            </button>
            {dirty ? (
              <span className="text-xs text-amberx-400">Unsaved changes, kept on this device</span>
            ) : (
              resume && (
                <span className="text-xs text-ink-400">
                  Last saved {new Date(resume.updatedAt).toLocaleString()}
                </span>
              )
            )}
          </div>

          {(resume?.versions?.length || 0) > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer text-ink-300 hover:text-ink-100">
                Version history ({resume!.versions.length})
              </summary>
              <div className="mt-2 space-y-1.5 max-h-40 overflow-auto">
                {[...resume!.versions].reverse().map((v, i) => (
                  <button
                    key={i}
                    className="w-full text-left rounded-lg px-3 py-2 bg-ink-850 hover:bg-ink-800 text-xs text-ink-300"
                    onClick={() => mayReplace() && setText(v.text)}
                    title="Load into editor (click Save to keep)"
                  >
                    {v.label} — {new Date(v.at).toLocaleString()}
                  </button>
                ))}
              </div>
            </details>
          )}
        </div>

        {/* AI improve */}
        <div className="card-pad space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <h2 className="h2">Improve with AI</h2>
            {fixes > 0 && (
              <span className="badge-blue">
                {fixes} fix{fixes === 1 ? "" : "es"} from validation
              </span>
            )}
          </div>

          {fixes > 0 ? (
            <div className="rounded-xl border border-neon-500/25 bg-neon-500/5 p-3 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-xs text-ink-200">
                  From your validation on {new Date(brief!.at).toLocaleDateString()} — the
                  AI will fix each of these. Remove anything you disagree with.
                </p>
                <button
                  className="text-[11px] text-ink-400 hover:text-coral-400 underline shrink-0"
                  onClick={() => updateBrief(null)}
                >
                  Clear all
                </button>
              </div>

              <ul className="space-y-1.5 max-h-52 overflow-auto pr-1">
                {brief!.weakAreas.map((w) => (
                  <BriefRow
                    key={`w-${w.name}`}
                    tone="amber"
                    label={`${w.name} (${w.score}/100) — ${w.feedback}`}
                    onRemove={() => dropWeakArea(w.name)}
                  />
                ))}
                {brief!.points.map((p) => (
                  <BriefRow
                    key={`p-${p}`}
                    tone="neon"
                    label={p}
                    onRemove={() => dropPoint(p)}
                  />
                ))}
              </ul>

              {brief!.keywords.length > 0 && (
                <div>
                  <div className="text-[11px] uppercase tracking-wide text-ink-400 mb-1.5">
                    Keywords to work in
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {brief!.keywords.map((k) => (
                      <button
                        key={k}
                        onClick={() => dropKeyword(k)}
                        title="Remove"
                        aria-label={`Remove keyword ${k}`}
                        className="text-[11px] rounded-full px-2.5 py-1 bg-ink-850 hover:bg-coral-500/15 text-ink-300 hover:text-coral-400"
                      >
                        {k} <span className="opacity-60">×</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <details className="text-[11px] text-ink-400">
                <summary className="cursor-pointer hover:text-ink-200">
                  See exactly what the AI is told
                </summary>
                <pre className="mt-2 whitespace-pre-wrap font-mono text-[11px] text-ink-300 bg-ink-900 rounded-lg p-2 max-h-40 overflow-auto">
                  {composeInstructions(brief, instructions)}
                </pre>
              </details>
            </div>
          ) : (
            <p className="text-xs text-ink-400">
              Tip:{" "}
              <Link href="/validate" className="text-neon-400 underline">
                validate your resume
              </Link>{" "}
              first and send the findings here — the AI then fixes exactly what scored
              badly instead of guessing.
            </p>
          )}

          <div>
            <label className="label">
              {fixes > 0 ? "Anything else to add" : "Optional instructions"}
            </label>
            <textarea aria-label="Instructions for the AI"
              className="input min-h-[70px] resize-y text-sm"
              placeholder='e.g. "make it one page", "emphasize React performance work"'
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
            />
          </div>
          <div className="flex gap-2">
            <button className="btn-primary" onClick={improve} disabled={busy === "improve"}>
              {busy === "improve"
                ? "Improving…"
                : fixes > 0
                ? `✦ Fix ${fixes} issue${fixes === 1 ? "" : "s"} & improve`
                : "✦ Improve my resume"}
            </button>
            {busy === "improve" && (
              <button
                className="btn-danger"
                onClick={() => abortRef.current?.abort()}
              >
                Stop
              </button>
            )}
          </div>

          {aiOutput && (
            <>
              <div className="prose-out card p-4 max-h-[420px] overflow-auto">
                {aiOutput}
              </div>
              {busy !== "improve" && (
                <div className="flex gap-2 flex-wrap items-center">
                  {!aiComplete && (
                    <p className="w-full text-xs text-amberx-400">
                      This version is incomplete (stopped or cut off), so it can&apos;t replace your resume. Run it again.
                    </p>
                  )}
                  {aiComplete && modelNote && <p className="w-full text-xs text-ink-400">{modelNote}</p>}
                  {aiComplete && claimNote && (
                    <p className="w-full text-xs text-amberx-400">
                      Not in your current resume: {claimNote}. Confirm each is true before accepting —
                      an invented metric is the first thing an interviewer asks about.
                    </p>
                  )}
                  <button className="btn-primary" onClick={acceptImproved} disabled={!aiComplete}>
                    ✓ Accept — replace my resume
                  </button>
                  <button className="btn-secondary" onClick={() => setAiOutput("")}>
                    Discard
                  </button>
                  <Link href="/validate" className="text-xs text-ink-400 underline hover:text-ink-200">
                    Re-validate after accepting →
                  </Link>
                </div>
              )}
            </>
          )}
          {!aiOutput && busy !== "improve" && (
            <p className="text-sm text-ink-400">
              The AI rewrites your resume to industry standard — stronger verbs,
              quantified impact, ATS keywords — and explains every change. You decide
              whether to accept it. Anything it assumed is marked{" "}
              <code className="text-amberx-400">[confirm]</code>.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function BriefRow({
  label,
  tone,
  onRemove,
}: {
  label: string;
  tone: "neon" | "amber";
  onRemove: () => void;
}) {
  return (
    <li className="flex gap-2 text-xs text-ink-300 leading-relaxed group">
      <span className={tone === "amber" ? "text-amberx-400" : "text-neon-400"}>●</span>
      <span className="flex-1">{label}</span>
      <button
        onClick={onRemove}
        aria-label={`Remove from the brief: ${label}`}
        className="grid place-items-center w-7 h-7 -my-1 shrink-0 rounded-lg text-sm text-ink-400 hover:text-coral-400 hover:bg-ink-800"
      >
        ×
      </button>
    </li>
  );
}
