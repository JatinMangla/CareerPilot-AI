import { ownerEmail } from "./auth";
import { searchCompanyBoards } from "./companyBoards";
import { buildDigest, pickNew } from "./digest";
import { fingerprint, shareOut } from "./jobFilters";
import { BOARD_DEADLINE_MS, clean, fromBoard, fromHimalayas } from "./jobSearch";
import { deleteKey, getString, incrWithExpiry, kvConfigured, readFieldsWithRev, setString } from "./kv";
import { sendOwnerMail } from "./mail";
import { roleSuggestions, searchVariants } from "./roleSuggestions";
import { appliedKeys } from "./today";
import type { Profile } from "./types";

/**
 * The daily job email: search the free sources, mail what is new, remember it.
 *
 * It reads the profile and lists from Redis, because nobody's browser is open at
 * 8 AM. It never writes them: changing a synced list from here would compete with
 * the devices that own it. What was mailed is kept in a key of its own.
 *
 * Only jobs actually mailed are remembered, so a good one that did not fit today
 * comes tomorrow.
 */

const SEEN_KEY = "cp:digest:seen";
const SEEN_MAX = 2000;
const SEEN_TTL_SEC = 120 * 24 * 60 * 60;

export type DigestResult =
  | { status: "sent"; count: number }
  | { status: "nothing-new" | "off" | "already-sent" }
  | { status: "failed"; error: string };

const failed = (error: string): DigestResult => ({ status: "failed", error });

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

async function readState() {
  const keys = ["cp_profile", "cp_dismissed", "cp_apps", "cp_queue", "cp_jobs"];
  const rows = await readFieldsWithRev(keys);
  const value = (key: string): any => {
    try {
      const parsed = JSON.parse(rows[key]?.raw || "null");
      return parsed && typeof parsed === "object" && "value" in parsed ? parsed.value : parsed;
    } catch {
      return null;
    }
  };
  const list = (key: string): any[] => (Array.isArray(value(key)) ? value(key) : []);
  return { profile: (value("cp_profile") || {}) as Partial<Profile>, list };
}

/** `manual` is the button on the Profile page: it ignores the switch and the once-a-day rule. */
export async function runDigest(opts: { appUrl: string; manual?: boolean }): Promise<DigestResult> {
  if (!kvConfigured()) return failed("Daily alerts need the cloud database, which is not connected.");
  if (!process.env.RESEND_API_KEY) return failed("Daily alerts need RESEND_API_KEY, which is not set.");

  const { profile, list } = await readState();
  if (!opts.manual && profile.jobAlerts === false) return { status: "off" };

  // Vercel may deliver one scheduled run twice. The counter is atomic, so only the
  // first goes on; a run that fails clears it, so a later one is not turned away.
  const lock = `cp:digest:run:${today()}`;
  if (!opts.manual && (await incrWithExpiry(lock, 26 * 60 * 60)) > 1) return { status: "already-sent" };

  const result = await search(opts.appUrl, profile, list).catch((err) => failed(String(err?.message || err)));
  if (result.status === "failed") {
    console.error("[digest] not sent:", result.error);
    if (!opts.manual) await deleteKey(lock).catch(() => {});
  }
  return result;
}

async function search(
  appUrl: string,
  profile: Partial<Profile>,
  list: (key: string) => any[]
): Promise<DigestResult> {
  const query = roleSuggestions(profile)[0];
  const queries = [query, ...searchVariants(query, profile)];
  const loc = "India";
  const years = typeof profile.yearsExperience === "number" ? profile.yearsExperience : undefined;

  const seen: string[] = JSON.parse((await getString(SEEN_KEY)) || "[]");
  // Jobs already in the match list are not news either.
  const skip = new Set<string>([
    ...seen,
    ...[...list("cp_dismissed"), ...list("cp_jobs")].map((j) => fingerprint(j)),
    ...Array.from(appliedKeys(list("cp_apps"), list("cp_queue"))),
  ]);

  const problems: string[] = [];
  const [boards, himalayas] = await Promise.all([
    searchCompanyBoards({
      query,
      variants: queries,
      years,
      location: loc,
      limit: 150,
      exclude: skip,
      deadline: Date.now() + BOARD_DEADLINE_MS,
    }).catch(() => []),
    fromHimalayas(queries, loc, years, (m) => void problems.push(m)).catch(() => []),
  ]);
  if (!boards.length && !himalayas.length && problems.length) return failed(problems.join(" "));

  const found = shareOut([clean(boards.map(fromBoard), loc), clean(himalayas, loc, true)], 300, skip);
  const { items, total } = pickNew(found, profile, skip);
  if (!items.length) return { status: "nothing-new" };

  const { subject, html } = buildDigest(items, total, appUrl);
  const mail = await sendOwnerMail(ownerEmail(), subject, html);
  if (!mail.ok) return failed(`The email could not be sent (${mail.status}). ${mail.detail}`);

  // After the send: the other way round, a failed email would lose these jobs.
  const next = [...items.map((j) => fingerprint(j)), ...seen].slice(0, SEEN_MAX);
  await setString(SEEN_KEY, JSON.stringify(next), SEEN_TTL_SEC).catch((err) =>
    console.error("[digest] sent, but could not remember which jobs", err?.message)
  );
  return { status: "sent", count: items.length };
}

/** The live site's address, for links in the email. */
export function appUrlFor(req: Request): string {
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return host ? `https://${host}` : new URL(req.url).origin;
}
