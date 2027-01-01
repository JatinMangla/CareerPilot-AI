"use client";

import { useEffect, useState } from "react";
import { store, sync } from "@/lib/store";

/** The daily job email: on or off, and a way to see one now. */
export default function JobAlerts() {
  const [on, setOn] = useState(true);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  useEffect(() => setOn(store.getProfile().jobAlerts !== false), []);

  function toggle(next: boolean) {
    // Onto the stored profile, so unsaved edits in the form above are left alone.
    store.setProfile({ ...store.getProfile(), jobAlerts: next });
    setOn(next);
  }

  async function sendNow() {
    setBusy(true);
    setNote("");
    setError("");
    try {
      // The server works from the synced copy, so send it what this device has.
      await sync.pushNow();
      const res = await fetch("/api/alerts", { method: "POST" });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(d.error || `The alert could not be sent (${res.status}).`);
        return;
      }
      const schedule = d.scheduled
        ? ""
        : " The daily schedule is not set up yet: add CRON_SECRET in Vercel, then redeploy.";
      setNote(
        (d.status === "sent"
          ? `Sent ${d.count} new job${d.count === 1 ? "" : "s"} to your login email. Check spam if it is not there.`
          : "No email sent: there are no new matches right now.") + schedule
      );
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card-pad space-y-4">
      <div>
        <h2 className="h2">Daily job alerts</h2>
        <p className="text-xs text-ink-400 mt-1 leading-relaxed">
          Each morning around 8, an email with up to 12 new jobs in India that fit the roles and
          skills above. Nothing is sent on days with no new matches, and it uses no AI or search
          credits.
        </p>
      </div>
      <label className="flex items-center gap-3 text-sm text-ink-100 cursor-pointer">
        <input
          type="checkbox"
          className="accent-[#17c996] w-5 h-5"
          checked={on}
          onChange={(e) => toggle(e.target.checked)}
        />
        Email me new jobs every morning
      </label>
      <button className="btn-secondary" onClick={sendNow} disabled={busy}>
        {busy ? "Searching, up to a minute…" : "Send it now"}
      </button>
      {note && <p role="status" className="alert-success">{note}</p>}
      {error && <p role="alert" className="alert-error">{error}</p>}
    </div>
  );
}
