import type { BoardListing } from "./companyBoards";
import { coversLocation, requestCount, searchHimalayas } from "./himalayas";
import { isBlockedListing, matchesLocation } from "./jobFilters";

/**
 * The parts of a job search that need no key: shared by the search route and the
 * daily alert, so both judge a listing by the same rules.
 */

export interface Listing {
  id: string;
  title: string;
  company: string;
  location: string;
  salary: string;
  url: string;
  description: string;
  source: string;
  postedAt?: string;
  expiresAt?: string;
}

/**
 * Board fetching stops starting new requests this long into the search, leaving
 * room for the shortlist's descriptions inside the 60s function limit. 121
 * boards at 20 at a time and 9s each could otherwise run to 63s and return
 * nothing at all.
 */
export const BOARD_DEADLINE_MS = 32_000;

/**
 * Drops what should never reach the user: paywalled republishers, and jobs in
 * the wrong country.
 *
 * The location check is not belt-and-braces. Asking JSearch for "react
 * developer jobs in India" came back full of Los Angeles postings — the phrase
 * in the query is a hint, not a filter — so the results are filtered here
 * against the same rule the company boards use.
 */
export function clean(
  listings: Listing[],
  wantedLocation: string,
  /**
   * Aggregators report a remote US role as "Anywhere, NY" — the location field
   * alone says nothing, and the restriction is stated in the title instead
   * ("Senior Engineer - Remote US Only"). Match against both for those sources.
   * Company boards have reliable location fields and are matched on location
   * alone, so a role legitimately titled "… (US)" isn't second-guessed.
   */
  useTitle = false
): Listing[] {
  return listings.filter(
    (l) =>
      l.title &&
      l.url &&
      !isBlockedListing(l.url, l.company) &&
      // Title first, so the location stays at the end of the string — the
      // "Anywhere, NY" check in matchesLocation is anchored to that tail.
      matchesLocation(useTitle ? `${l.title} ${l.location}` : l.location, wantedLocation)
  );
}

/**
 * Counts one source's requests, and says why if any failed. One phrasing of four
 * timing out is not the same news as the key having expired, so the wording
 * follows how much was lost. `status` 0 means no answer at all.
 */
export function failureLog(name: string, total: number, warn: (m: string) => void) {
  let failed = 0;
  let last = 0;
  return {
    fail(status: number) {
      failed++;
      last = status;
    },
    report() {
      if (!failed) return;
      if (last === 401 || last === 403) {
        warn(`${name} refused the API key, so its jobs are missing. Check the key in your Vercel settings.`);
      } else if (last === 429) {
        warn(`${name} is out of free searches for now, so its jobs are missing or partial.`);
      } else {
        warn(
          failed >= total
            ? `${name} didn't answer, so its jobs are missing from this search.`
            : `${name} answered ${total - failed} of ${total} searches, so its results are partial.`
        );
      }
    },
  };
}

/** A company-board posting as a listing. */
export function fromBoard(j: BoardListing): Listing {
  return {
  id: j.id,
  title: j.title,
  company: j.company,
  location: j.location,
  salary: "",
  url: j.url,
  // Lever and Ashby send the posting with the list; Greenhouse descriptions are
  // fetched for the shortlist. Scoring without them was scoring the title.
  description: [j.department ? `Team: ${j.department}` : "", j.description || ""]
    .filter(Boolean)
    .join("\n"),
  // From the company, not from which filter ran. Labelled by filter, a YC job
  // re-found by a plain "Company boards" search was relabelled and vanished
  // from the Y Combinator filter it had been found under.
  source: j.yc ? "yc-boards" : "company-boards",
  postedAt: j.postedAt,
  };
}

export async function fromHimalayas(
  queries: string[],
  loc: string,
  years: number | undefined,
  warn: (m: string) => void
): Promise<Listing[]> {
  if (!coversLocation(loc)) return [];
  const failures = failureLog("Himalayas", requestCount(queries), warn);
  const found = await searchHimalayas({ queries, years, onFail: failures.fail });
  failures.report();
  return found;
}
