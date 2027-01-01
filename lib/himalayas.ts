import { htmlToText, jdExcerpt, matchesRole } from "./companyBoards";
import { countryCode } from "./jobFilters";

/**
 * Remote jobs open to India, from the Himalayas public API (no key needed).
 *
 * The company boards hold very few frontend roles in India: about 300 Indian
 * employers' boards, probed on 2027-01-01, had under ten between them. Himalayas
 * listed several hundred the same day.
 *
 * Its API terms, which this has to keep to (https://himalayas.app/api):
 *  - send people to `applicationLink`, unchanged;
 *  - show a visible link to Himalayas as the source;
 *  - do not pass the jobs on to other sites;
 *  - remove a job once it expires (`expiresAt`, enforced in lib/store.ts).
 */

const SEARCH = "https://himalayas.app/jobs/api/search";
const TIMEOUT_MS = 10_000;
/** Without a key the limit is under 60 a minute, so a search stays well below it. */
const CONCURRENCY = 4;
/** What to read per phrasing: the closest matches, then whatever is newest. */
const PAGES = ["page=1", "page=2", "sort=recent&page=1"];

export interface HimalayasListing {
  id: string;
  title: string;
  company: string;
  location: string;
  salary: string;
  url: string;
  description: string;
  source: "himalayas";
  postedAt?: string;
  expiresAt?: string;
}

/** The API lists only remote roles, and this app only asks for those open to India. */
export function coversLocation(wanted: string): boolean {
  return countryCode(wanted) === "in" || /\b(remote|anywhere|work from home|wfh)\b/i.test(wanted);
}

/** Where a job can be done from, or null when India is not included. */
function locationOf(restrictions: unknown): string | null {
  const list = Array.isArray(restrictions) ? restrictions.map(String) : [];
  if (!list.length) return "Remote - Worldwide";
  if (!list.includes("India")) return null;
  const others = list.length - 1;
  return others ? `Remote - India and ${others} other countr${others === 1 ? "y" : "ies"}` : "Remote - India";
}

function salaryOf(j: any): string {
  const range = Array.from(new Set([j.minSalary, j.maxSalary].filter((n) => Number(n) > 0).map(Number)));
  if (!range.length) return "";
  if (j.currency === "INR" && j.salaryPeriod === "annual") {
    return `₹${range.map((n) => Math.round(n / 100_000)).join("-")} LPA (listed)`;
  }
  const period = j.salaryPeriod === "annual" ? "year" : j.salaryPeriod || "";
  return `${j.currency || ""} ${range.map((n) => n.toLocaleString("en-US")).join("-")}${period ? ` / ${period}` : ""}`.trim();
}

const isoOf = (seconds: unknown) =>
  Number(seconds) > 0 ? new Date(Number(seconds) * 1000).toISOString() : undefined;

/** One API job as a listing, or null when it is closed, unusable or not open to India. */
export function toListing(j: any, now = Date.now()): HimalayasListing | null {
  const location = locationOf(j?.locationRestrictions);
  if (!location || !j.title || !j.applicationLink) return null;
  const expiresAt = isoOf(j.expiryDate);
  if (expiresAt && +new Date(expiresAt) <= now) return null;
  const path = String(j.guid || j.applicationLink).split("/companies/")[1] || String(j.guid);
  return {
    id: `hm-${path.split("?")[0]}`,
    title: String(j.title),
    company: j.companyName || "Unknown",
    location,
    salary: salaryOf(j),
    url: j.applicationLink,
    description: jdExcerpt(htmlToText(String(j.description || j.excerpt || ""))),
    source: "himalayas",
    postedAt: isoOf(j.pubDate),
    expiresAt,
  };
}

export async function searchHimalayas(opts: {
  queries: string[];
  years?: number;
  /** Called with the status of each request that failed; 0 means no answer. */
  onFail: (status: number) => void;
}): Promise<HimalayasListing[]> {
  const years = Number.isFinite(opts.years) ? Number(opts.years) : 2;
  const terms = opts.queries.join(" ").toLowerCase().split(/[^a-z.]+/).filter(Boolean);
  // By page first, so the best match for every phrasing comes before anyone's page 2.
  const requests = PAGES.flatMap((page) =>
    opts.queries.map((q) => `${SEARCH}?q=${encodeURIComponent(q)}&country=IN&ai_training=hide&${page}`)
  );
  const pages: HimalayasListing[][] = requests.map(() => []);
  let next = 0;
  let refused = false;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= requests.length) return;
      // Told to slow down: asking eleven more times would only extend it.
      if (refused) {
        opts.onFail(429);
        continue;
      }
      try {
        const res = await fetch(requests[i], {
          signal: AbortSignal.timeout(TIMEOUT_MS),
          next: { revalidate: 30 * 60 },
        } as RequestInit);
        if (!res.ok) {
          if (res.status === 429) refused = true;
          opts.onFail(res.status);
          continue;
        }
        const data = await res.json();
        for (const j of Array.isArray(data?.jobs) ? data.jobs : []) {
          const listing = toListing(j);
          // The search is fuzzy: "react" also finds infrastructure and sales roles.
          if (listing && matchesRole(listing.title, terms, years)) pages[i].push(listing);
        }
      } catch {
        opts.onFail(0);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return pages.flat();
}

/** How many requests one search makes, for reporting how much of it failed. */
export const requestCount = (queries: string[]) => queries.length * PAGES.length;
