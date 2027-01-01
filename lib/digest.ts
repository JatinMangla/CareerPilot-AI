import { fingerprint, spreadCompanies } from "./jobFilters";
import { quickScore } from "./jobScore";
import type { Listing } from "./jobSearch";
import { safeHref } from "./safeUrl";
import type { Profile } from "./types";

/**
 * What goes into the daily job email. Pure: app/api/alerts and the cron route do the
 * searching and sending (lib/runDigest.ts).
 */

export interface DigestItem extends Listing {
  score: number;
  why: string;
}

/** One screen of jobs. What does not fit waits for the next day's email. */
export const MAX_ITEMS = 12;
/** An alert is about being early, so older postings are left to a normal search. */
const MAX_AGE_MS = 7 * 86_400_000;
/** The quick score of a job with nothing going for it is 35. */
const MIN_SCORE = 50;

export function pickNew(
  listings: Listing[],
  profile: Partial<Profile>,
  skip: Set<string>,
  now = Date.now()
): { items: DigestItem[]; total: number } {
  const good = listings
    .filter((l) => safeHref(l.url) && !skip.has(fingerprint(l)))
    .filter((l) => l.postedAt && now - +new Date(l.postedAt) <= MAX_AGE_MS)
    .map((l) => {
      const q = quickScore(l, profile);
      return { ...l, score: q.score, why: q.pros.slice(0, 2).join(" · ") };
    })
    .filter((l) => l.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score);
  return { items: spreadCompanies(good).slice(0, MAX_ITEMS), total: good.length };
}

/** Listings are other people's text, and this is HTML. */
const esc = (s: string) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function age(postedAt: string | undefined, now: number): string {
  const days = Math.max(0, Math.floor((now - +new Date(postedAt || now)) / 86_400_000));
  return days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
}

export function buildDigest(
  items: DigestItem[],
  total: number,
  appUrl: string,
  now = Date.now()
): { subject: string; html: string } {
  const n = items.length;
  const first = items[0];
  const subject = clip(
    `${n} new job${n === 1 ? "" : "s"}: ${first.title} at ${first.company}`.replace(/\s+/g, " "),
    120
  );
  const rows = items
    .map(
      (j) => `
      <tr><td style="padding:14px 0;border-top:1px solid #e5e9e7">
        <a href="${esc(j.url)}" style="font-size:16px;font-weight:bold;color:#0b6e5a;text-decoration:none">${esc(clip(j.title, 110))}</a>
        <div style="color:#333;font-size:14px;margin-top:3px">${esc(clip(j.company, 70))} · ${esc(clip(j.location, 70))}</div>
        <div style="color:#666;font-size:13px;margin-top:3px">Posted ${age(j.postedAt, now)} · quick score ${j.score}${
          j.salary ? ` · ${esc(j.salary)}` : ""
        }</div>
        ${j.why ? `<div style="color:#666;font-size:13px;margin-top:3px">${esc(j.why)}</div>` : ""}
        <div style="font-size:13px;margin-top:5px"><a href="${esc(j.url)}" style="color:#0b6e5a">${
          j.source === "himalayas" ? "View on Himalayas" : "Open the company's listing"
        }</a></div>
      </td></tr>`
    )
    .join("");
  const more = total - n;
  return {
    subject,
    html: `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;color:#1a1a1a;background:#ffffff">
      <h2 style="margin:0 0 6px;font-size:20px">${n} new job${n === 1 ? "" : "s"} for you</h2>
      <p style="margin:0 0 14px;color:#555;font-size:14px">Posted in the last week and not sent to you before.${
        more > 0 ? ` ${more} more matched; the best of those come tomorrow.` : ""
      }</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>
      <p style="margin:20px 0"><a href="${esc(appUrl)}/jobs" style="background:#0b6e5a;color:#fff;padding:11px 18px;border-radius:8px;text-decoration:none;font-size:14px">Open CareerPilot to prepare applications</a></p>
      <p style="color:#888;font-size:12px">Nothing has been applied for. To stop these emails, open <a href="${esc(appUrl)}/profile" style="color:#888">Profile</a> and turn off daily job alerts.</p>
    </div>`,
  };
}
