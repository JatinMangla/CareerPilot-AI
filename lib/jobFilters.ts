/**
 * Cross-cutting rules for job listings — used by the /api/jobs route on the
 * server and by every page that shows a job list on the client.
 *
 * Three separate problems live here because they are all "is this the same /
 * a wanted listing?" questions:
 *
 *  1. Blocked sites. Aggregators republish other people's postings behind a
 *     paywall or a sign-up wall. BeBee is the worst offender in the Indian
 *     results — it asks for money before you can apply — so nothing from these
 *     hosts is ever shown, whatever the source API returns.
 *
 *  2. Duplicates. The same role reaches us from a company board AND from
 *     JSearch AND from Adzuna, each with a different id, so id-based dedupe
 *     lets three copies of one job through. `fingerprint` is id-independent.
 *
 *  3. Dismissals. "I removed this and it came back" is the same problem: the
 *     id changes on the next search, so an id-keyed dismissal list stops
 *     matching. Dismissals are stored by fingerprint for that reason.
 */

/**
 * Hosts we never show a listing from.
 *
 * These are republishers, not employers: the listing is scraped from somewhere
 * else, and applying means paying, registering, or being redirected into an ad
 * funnel. A real posting from the same company still reaches you through its
 * own careers board or through a first-party aggregator result.
 */
export const BLOCKED_JOB_HOSTS = [
  "bebee.com",
  "bebee.co",
  "jobrapido.com",
  "neuvoo.",
  "talent.com",
  "jooble.org",
  "trabajo.org",
  "whatjobs.com",
  "jobsora.com",
  "learn4good.com",
  "clickjobs.io",
  "jobleads.com",
  "expertini.com",
  "grabjobs.co",
  "joblum.com",
  "smartrecruiters.com/o/", // scraped mirror pages, not the ATS form itself
  "recruit.net",
  "careerjet.",
  "jobisjob.",
  "adzuna.in/land", // Adzuna's own redirect wall, not the employer
];

/** Is this listing from a site that charges or walls the application? */
export function isBlockedListing(url: string | undefined, company?: string): boolean {
  const u = (url || "").toLowerCase();
  if (!u) return false;
  if (BLOCKED_JOB_HOSTS.some((h) => u.includes(h))) return true;
  // Some feeds put the republisher in the employer field instead of the URL.
  const c = (company || "").toLowerCase().trim();
  return c === "bebee" || c === "bebee india" || c === "jobrapido" || c === "talent.com";
}

/* ---------------- Location ---------------- */

/**
 * Word-bounded. Without \b, "Indianapolis" and "Indiana" counted as India and
 * were ranked first. The city list covers the tier-2 hubs too — an onsite role
 * in Kochi or Chandigarh used to be dropped as "not in India".
 */
export const INDIA_RE =
  /\b(india|bengaluru|bangalore|delhi|new delhi|ncr|gurgaon|gurugram|noida|greater noida|faridabad|ghaziabad|hyderabad|secunderabad|pune|mumbai|navi mumbai|thane|chennai|kolkata|ahmedabad|gandhinagar|jaipur|indore|coimbatore|kochi|cochin|trivandrum|thiruvananthapuram|chandigarh|mohali|panchkula|nagpur|vadodara|baroda|surat|mysuru|mysore|mangalore|mangaluru|bhubaneswar|visakhapatnam|vizag|lucknow|bhopal|madurai|nashik|goa|karnataka|maharashtra|telangana|tamil nadu|kerala|gujarat|haryana|rajasthan|west bengal|uttar pradesh|odisha)\b/i;

/**
 * Spellings of one place. Searching "Bangalore" used to drop every "Bengaluru"
 * listing, and the reverse — the alias only existed for the "India" case.
 */
const CITY_ALIASES: string[][] = [
  ["bengaluru", "bangalore"],
  ["gurugram", "gurgaon"],
  ["mumbai", "bombay"],
  ["chennai", "madras"],
  ["kolkata", "calcutta"],
  ["kochi", "cochin"],
  ["thiruvananthapuram", "trivandrum"],
  ["mysuru", "mysore"],
  ["mangaluru", "mangalore"],
  ["vadodara", "baroda"],
  ["visakhapatnam", "vizag"],
  ["delhi", "new delhi", "ncr"],
];

function placeVariants(want: string): string[] {
  const group = CITY_ALIASES.find((g) => g.some((name) => want.includes(name)));
  return group ? Array.from(new Set([want, ...group])) : [want];
}

/**
 * Regions that a "remote" role is restricted to. A posting advertised as
 * "Remote - USA" or "Canada - Remote" is not open to a candidate in India, so
 * a bare "remote" match is not good enough.
 */
const OTHER_REGION_RE =
  /\b(us|usa|united states|nyc|new york|san francisco|seattle|austin|boston|chicago|denver|toronto|vancouver|canada|ireland|dublin|estonia|portugal|lisbon|poland|romania|spain|barcelona|madrid|france|paris|germany|berlin|munich|netherlands|amsterdam|uk|london|united kingdom|europe|emea|australia|sydney|melbourne|singapore|japan|tokyo|korea|china|brazil|mexico|argentina|colombia|israel|amer|americas|north america|latin america|latam|eu|cet|pst|pacific time|eastern time|apac|nordics|sweden|stockholm|denmark|copenhagen|norway|switzerland|zurich|dubai|uae)\b/i;

const REMOTE_RE = /remote|anywhere|global|worldwide|distributed|work from home|wfh/i;

/**
 * "Anywhere, NY" — how JSearch reports a US-only remote role. The state code is
 * the only thing marking it as American, and `\bus\b` never fires on it.
 *
 * Two-letter codes are ambiguous in general, so this only matches the exact
 * "<somewhere>, XX" tail. IN is deliberately absent: it is Indiana, but it is
 * also India's country code, and dropping those would be the worse error.
 */
const US_STATE_TAIL_RE =
  /,\s*(a[klrz]|c[aot]|de|fl|ga|hi|i[ad]|k[sy]|la|m[adeinost]|n[cdehjmvy]|o[hkr]|pa|ri|s[cd]|t[nx]|ut|v[at]|w[aivy])\s*$/i;

/**
 * Is a listing in `location` reachable by someone searching for `wanted`?
 *
 * The aggregators do not reliably honour a location filter — a search for
 * "react developer jobs in India" came back full of Los Angeles postings — so
 * this is applied to their results on our side rather than trusted to them.
 */
export function matchesLocation(location: string | undefined, wanted: string): boolean {
  if (!(wanted || "").trim()) return true;
  return wantedPlaces(wanted).some((place) => matchesPlace(location, place));
}

/**
 * "Pune, Hyderabad" is two places, and matched neither while it was treated as
 * one. "Pune, India" is one: the country there only says where Pune is.
 */
function wantedPlaces(wanted: string): string[] {
  const parts = wanted
    .toLowerCase()
    .split(/[,/|;()]|\bor\b/)
    .map((p) => p.trim())
    .filter((p) => p && !/^(hybrid|on-?site|office)$/.test(p));
  const cities = parts.filter((p) => p !== "india" && INDIA_RE.test(p));
  const kept = cities.length ? parts.filter((p) => p !== "india") : parts;
  // "CA" in "San Francisco, CA" would match inside almost any other place name.
  const named = kept.filter((p) => p.length > 2);
  return named.length ? named : [wanted.toLowerCase().trim()];
}

function matchesPlace(location: string | undefined, want: string): boolean {

  // Periods stripped: "Remote - U.S." otherwise slips past OTHER_REGION_RE,
  // because \b needs a word character next to that final "." and finds none.
  const l = (location || "").toLowerCase().replace(/\./g, "");
  if (!l.trim()) return false;

  // A remote role is only reachable if it is not restricted to another region.
  const openRemote = () =>
    REMOTE_RE.test(l) &&
    !OTHER_REGION_RE.test(l) &&
    !US_STATE_TAIL_RE.test((location || "").trim());

  // Was "everything matches", so a search for Remote returned on-site jobs in
  // San Francisco and Paris.
  if (/^(remote|anywhere|work from home|wfh)$/.test(want)) return openRemote();
  if (want.includes("india")) {
    return INDIA_RE.test(l) || openRemote();
  }
  if (placeVariants(want).some((v) => l.includes(v))) return true;
  // For an Indian city, "Remote - USA" is as unreachable as it is for "India".
  return INDIA_RE.test(want) ? openRemote() : REMOTE_RE.test(l);
}

/**
 * The first of a posting's locations that `wanted` can reach, or null.
 *
 * A role open in several offices lists one as primary. Lever and Ashby send the
 * rest separately, and matching the primary alone dropped every role based in
 * San Francisco that is also open in Bengaluru.
 */
export function reachableLocation(locations: (string | undefined)[], wanted: string): string | null {
  for (const l of locations) if (l && matchesLocation(l, wanted)) return l;
  return null;
}

/** ISO country code for the aggregators that want one. */
export function countryCode(wanted: string): string {
  return INDIA_RE.test(wanted || "") ? "in" : "";
}

function normalize(s: string | undefined): string {
  return (s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Identity of a job independent of which API produced it.
 *
 * Title and company only: the same posting is routinely listed as "Bengaluru,
 * India" on one feed and "Bangalore" or "Remote - India" on another, so
 * including location would split one job into three.
 *
 * The level stays in. It used to be stripped as feed noise, which made "Senior
 * Software Engineer" and "Software Engineer I" the same job: dismissing the
 * senior role permanently hid the junior one — the one worth applying to. Now
 * only the spelling of the level is normalised ("Sr." = "Senior"), and req
 * numbers are dropped.
 */
export function fingerprint(job: {
  title?: string;
  company?: string;
}): string {
  const title = normalize(job.title)
    .split(" ")
    .filter((w) => w && !/^[0-9]{3,}$/.test(w))
    .map((w) => LEVEL_SYNONYMS[w] ?? w)
    .join(" ");
  return `${normalizeCompany(job.company)}::${title}`;
}

/** How feeds spell a level, mapped to one spelling. */
const LEVEL_SYNONYMS: Record<string, string> = {
  sr: "senior",
  snr: "senior",
  jr: "junior",
  "1": "i",
  "2": "ii",
  "3": "iii",
  "4": "iv",
};

/**
 * Legal and filler suffixes, so "Razorpay" (its board) and "Razorpay Software
 * Private Limited" (an aggregator) are recognised as one employer.
 */
const COMPANY_SUFFIX_RE =
  /\b(private|pvt|limited|ltd|llp|llc|inc|incorporated|corp|corporation|co|company|gmbh|plc|technologies|technology|software|solutions|services|india)\b/g;

export function normalizeCompany(company: string | undefined): string {
  const base = normalize(company);
  const stripped = base.replace(COMPANY_SUFFIX_RE, "").replace(/\s+/g, " ").trim();
  return stripped || base; // never reduce a name to nothing
}

/**
 * How good a listing's origin is, for choosing which copy of a job to keep.
 *
 * A company board gives the employer's own application form; an aggregator
 * gives a redirect that may be stale or wrapped in a signup; an AI lead may not
 * exist at all. Higher wins.
 */
export function sourceRank(source: string | undefined): number {
  if (source === "company-boards" || source === "yc-boards") return 3;
  if (source === "jsearch" || source === "adzuna" || source === "himalayas") return 2;
  return 1;
}

/** Past the closing date its source gave. Most sources give none. */
export function isExpired(job: { expiresAt?: string }, now = Date.now()): boolean {
  return !!job.expiresAt && +new Date(job.expiresAt) <= now;
}

/** Jobs one employer may have near the top of a list. */
export const PER_COMPANY = 3;

/**
 * Moves an employer's jobs past the first few to the end, keeping the order.
 *
 * Some consultancies post a dozen near-identical roles, and they filled the top of
 * the list, the AI's batch and "Top 10 matches". Moved rather than dropped: they
 * are real openings, and a search with little else to show still shows them.
 */
export function spreadCompanies<T extends { company?: string }>(jobs: T[], max = PER_COMPANY): T[] {
  const count = new Map<string, number>();
  const first: T[] = [];
  const rest: T[] = [];
  for (const job of jobs) {
    const key = normalizeCompany(job.company);
    const n = (count.get(key) || 0) + 1;
    count.set(key, n);
    // No name is not an employer, so those are not counted as one.
    (n <= max || !key || key === "unknown" ? first : rest).push(job);
  }
  return [...first, ...rest];
}

/**
 * Fills one result list from several sources, one from each in turn.
 *
 * Each list comes in best first, and the lists themselves in order of origin: a
 * job found in two keeps the copy from the earlier one. Cutting the joined list at
 * the limit instead gave every place to whichever source came first; a fixed share
 * left places empty when a source had little to offer.
 */
export function shareOut<T extends { title?: string; company?: string }>(
  lists: T[][],
  limit: number,
  exclude: Set<string> = new Set()
): T[] {
  const seen = new Set(exclude);
  const queues = lists.map((list) =>
    list.filter((job) => {
      const fp = fingerprint(job);
      if (seen.has(fp)) return false;
      seen.add(fp);
      return true;
    })
  );
  const out: T[] = [];
  for (let i = 0; queues.some((q) => i < q.length); i++) {
    for (const q of queues) if (i < q.length) out.push(q[i]);
  }
  return spreadCompanies(out).slice(0, limit);
}

/** Saved matches kept on a device. At about 2.5KB each, roughly 1.5MB of 5MB. */
export const MAX_SAVED_JOBS = 600;
/** A listing nobody acted on stops being worth keeping after this long. */
const STALE_JOB_MS = 45 * 24 * 60 * 60 * 1000;

/**
 * Bounds the saved job list without losing anything that matters.
 *
 * Anything in `inUse` — queued, prepared, or with a referral plan — is never
 * dropped, because those cards refer back to the job. After that the list loses
 * stale listings the AI never looked at, then, past the cap, whatever is least
 * valuable: quick-scored before AI-analysed, then lowest score, then oldest. A
 * pruned listing simply comes back if a later search finds it; this is not a
 * dismissal.
 */
export function pruneJobs<
  T extends { id: string; aiScored?: boolean; matchScore: number; foundAt?: number; expiresAt?: string }
>(jobs: T[], inUse: Set<string>, now: number, cap = MAX_SAVED_JOBS): T[] {
  const fresh = jobs.filter(
    (j) =>
      inUse.has(j.id) ||
      (!isExpired(j, now) &&
        (j.aiScored !== false || now - (j.foundAt ?? now) < STALE_JOB_MS))
  );
  if (fresh.length <= cap) return fresh;

  const worthKeeping = (j: T) => [j.aiScored === false ? 0 : 1, j.matchScore, j.foundAt ?? 0];
  const spare = fresh
    .filter((j) => !inUse.has(j.id))
    .sort((a, b) => {
      const [x, y] = [worthKeeping(a), worthKeeping(b)];
      return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
    });
  const drop = new Set(spare.slice(0, fresh.length - cap).map((j) => j.id));
  return fresh.filter((j) => !drop.has(j.id));
}

/**
 * Keeps the first occurrence of each fingerprint.
 *
 * Callers order their input by source quality first — a company-board listing
 * ahead of the same role from an aggregator — so the copy that survives is the
 * one that applies directly on the employer's ATS.
 */
export function dedupeJobs<T extends { title?: string; company?: string; url?: string }>(
  jobs: T[]
): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const job of jobs) {
    const fp = fingerprint(job);
    if (seen.has(fp)) continue;
    seen.add(fp);
    out.push(job);
  }
  return out;
}
