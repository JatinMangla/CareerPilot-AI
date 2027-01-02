"use client";

import { useMemo, useRef, useState } from "react";
import { contactsAt, indexContacts, parseConnections } from "@/lib/connections";
import { safeHref } from "@/lib/safeUrl";
import { store } from "@/lib/store";
import { offerUndo } from "@/lib/undo";
import { Pager, usePaged } from "@/components/Pager";
import type { Contact, Job } from "@/lib/types";

const PER_JOB = 3;

/** Jobs at companies where one of your LinkedIn connections works. */
export default function PeopleYouKnow({
  jobs,
  contacts,
  onContacts,
  onAsk,
}: {
  /** Jobs with no referral plan yet, best match first. */
  jobs: Job[];
  contacts: Contact[];
  onContacts: (c: Contact[]) => void;
  onAsk: (job: Job, contact: Contact) => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const matches = useMemo(() => {
    const index = indexContacts(contacts);
    return jobs
      .map((job) => ({ job, people: contactsAt(job.company, index) }))
      .filter((m) => m.people.length > 0);
  }, [jobs, contacts]);
  const page = usePaged(matches, 8, null);

  function keep(next: Contact[]): boolean {
    if (!store.setContacts(next)) {
      setError("This device's storage is full, so your connections were not saved.");
      return false;
    }
    onContacts(next);
    return true;
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = e.target.files?.[0];
    e.target.value = ""; // so the same file can be chosen again
    if (!picked) return;
    setError("");
    setNote("");
    try {
      if (picked.size > 10 * 1024 * 1024) throw new Error("That file is too large to be Connections.csv.");
      const found = parseConnections(await picked.text());
      if (!found.length) throw new Error("That file has no connections with a company in it.");
      if (keep(found)) setNote(`${found.length} connections added. Their email addresses were not kept.`);
    } catch (err: any) {
      setError(err.message);
    }
  }

  return (
    <div id="known" className="card-pad space-y-4 scroll-mt-20">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-[14rem] flex-1">
          <h2 className="h2">People you know at hiring companies</h2>
          <p className="text-xs text-ink-400 mt-1 leading-relaxed">
            {contacts.length
              ? `${contacts.length} connections, compared with your saved jobs.`
              : "Add your LinkedIn connections to see who could refer you. Someone you know is the best person to ask."}{" "}
            They are kept with the rest of your data and never sent to the AI.
          </p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <button
            className={contacts.length ? "btn-secondary text-xs" : "btn-primary"}
            onClick={() => file.current?.click()}
          >
            {contacts.length ? "Update the file" : "Choose Connections.csv"}
          </button>
          {contacts.length > 0 && (
            <button
              className="btn-secondary text-xs"
              onClick={() => {
                setNote("");
                if (keep([])) offerUndo("Removed your connections", () => void keep(contacts));
              }}
            >
              Remove
            </button>
          )}
          <input
            ref={file}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            aria-label="LinkedIn connections file"
            onChange={onFile}
          />
        </div>
      </div>

      {error && <p role="alert" className="alert-error">{error}</p>}
      {note && <p role="status" className="alert-success">{note}</p>}

      {!contacts.length && (
        <details className="text-xs text-ink-300">
          <summary>How to get the file from LinkedIn</summary>
          <ol className="list-decimal pl-5 mt-2 space-y-1 leading-relaxed">
            <li>
              On a computer, open LinkedIn, then Settings &amp; Privacy, Data privacy, Get a copy of
              your data.
            </li>
            <li>Choose only Connections and request the archive.</li>
            <li>LinkedIn emails you a download link. Open the .zip and choose Connections.csv here.</li>
          </ol>
        </details>
      )}

      {contacts.length > 0 && matches.length === 0 && (
        <p className="text-sm text-ink-400">
          None of your connections work at a company in your job list yet. New searches are checked
          automatically.
        </p>
      )}

      {page.pageItems.map(({ job, people }) => (
        <div key={job.id} className="rounded-xl bg-ink-850 p-3 space-y-2">
          <p className="text-sm text-ink-100">
            {job.title} <span className="text-ink-400">@ {job.company}</span>
          </p>
          {people.slice(0, PER_JOB).map((c, i) => (
            <div key={`${c.url}${i}`} className="flex items-center gap-x-3 gap-y-1 flex-wrap">
              <div className="min-w-0 flex-1">
                <p className="text-sm text-ink-200">
                  {safeHref(c.url) ? (
                    <a href={safeHref(c.url)} target="_blank" rel="noreferrer" className="hover:underline">
                      {c.name} ↗
                    </a>
                  ) : (
                    c.name
                  )}
                </p>
                {/* Their own wording for the employer, so a wrong match is easy to spot. */}
                <p className="text-xs text-ink-400">{[c.position, c.company].filter(Boolean).join(" · ")}</p>
              </div>
              <button className="btn-secondary text-xs px-3 py-1.5 shrink-0" onClick={() => onAsk(job, c)}>
                Write the ask
              </button>
            </div>
          ))}
          {people.length > PER_JOB && (
            <p className="text-xs text-ink-400">and {people.length - PER_JOB} more you know there</p>
          )}
        </div>
      ))}
      <Pager page={page.page} pageCount={page.pageCount} total={matches.length} unit="jobs" onPage={page.setPage} />
    </div>
  );
}
