import { normalizeCompany } from "./jobFilters";
import type { Contact, Job, Profile, ReferralPlan } from "./types";

/**
 * Who you already know at a company that is hiring, from LinkedIn's own export of
 * your connections (Settings > Data privacy > Get a copy of your data).
 *
 * The file is read in the browser. Nothing here calls an AI or touches LinkedIn: the
 * free Gemini tier may learn from what it is sent, and these are other people's
 * details. Email addresses in the file are never kept.
 */

/** LinkedIn lists the newest first, so the oldest are what a very long list loses. */
const MAX_CONTACTS = 5000;

/** CSV rows. Quoted fields may hold commas, quotes and line breaks. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && !field) quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (c !== "\r") field += c;
  }
  if (field || row.length) rows.push([...row, field]);
  return rows;
}

/** Contacts from Connections.csv. Throws a message to show when it is another file. */
export function parseConnections(text: string): Contact[] {
  const rows = parseCsv(text.replace(/^\uFEFF/, ""));
  // A few lines of notes come before the header, and their number has changed.
  const names = (row: string[]) => row.map((h) => h.trim().toLowerCase());
  const start = rows.findIndex((r) => names(r).includes("first name") && names(r).includes("company"));
  if (start < 0) {
    throw new Error(
      "This is not LinkedIn's connections file. Choose Connections.csv from the download. If you have a .zip, open it first."
    );
  }
  const head = names(rows[start]);
  const at = (row: string[], name: string) => (row[head.indexOf(name)] || "").trim();
  const out: Contact[] = [];
  for (const row of rows.slice(start + 1)) {
    const name = `${at(row, "first name")} ${at(row, "last name")}`.trim();
    const company = at(row, "company");
    if (!name || !company) continue; // nothing to match, or a closed account
    out.push({ name, company, position: at(row, "position"), url: at(row, "url") });
    if (out.length >= MAX_CONTACTS) break;
  }
  return out;
}

/** Not an employer anyone can refer you to. */
const NO_EMPLOYER = /^(self employed|freelance\w*|independent.*|stealth.*|confidential|none|na|n a|unemployed|student|looking.*|unknown)$/;

export type ContactIndex = Map<string, { key: string; contact: Contact }[]>;

/** Contacts by the first word of their employer, so each job checks only a few. */
export function indexContacts(contacts: Contact[]): ContactIndex {
  const index: ContactIndex = new Map();
  for (const contact of contacts) {
    const key = normalizeCompany(contact.company);
    if (!key || NO_EMPLOYER.test(key)) continue;
    const word = key.split(" ")[0];
    index.set(word, [...(index.get(word) || []), { key, contact }]);
  }
  return index;
}

/** The same employer, allowing "Amazon" for "Amazon Web Services" but not "Meta" for "Metabase". */
function sameEmployer(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return short.length >= 5 && long.startsWith(`${short} `);
}

/** People who do this work can vouch for you, and recruiters can act on it. */
function usefulness(position: string): number {
  if (/\b(engineer\w*|developer|sde|front-?end|full-?stack|tech\w* lead|architect|cto)\b/i.test(position)) return 2;
  if (/\b(recruit\w*|talent|hr|human resources|people)\b/i.test(position)) return 1;
  return 0;
}

export function contactsAt(company: string, index: ContactIndex): Contact[] {
  const key = normalizeCompany(company);
  if (!key || NO_EMPLOYER.test(key)) return [];
  return (index.get(key.split(" ")[0]) || [])
    .filter((c) => sameEmployer(c.key, key))
    .map((c) => c.contact)
    .sort((a, b) => usefulness(b.position) - usefulness(a.position));
}

/** Skills of yours the posting names, or your first few when it names none. */
function sharedSkills(job: Job, profile: Profile): string[] {
  const clean = profile.skills.map((s) => s.replace(/\(.*?\)/g, "").trim()).filter(Boolean);
  // Full stops that end a sentence go too; the one in "Node.js" stays.
  const words = `${job.title} ${job.description || ""}`.toLowerCase().replace(/[^a-z0-9+#.]+/g, " ");
  const text = ` ${words.replace(/\.(?=\s|$)/g, "")} `;
  const named = clean.filter((s) => text.includes(` ${s.toLowerCase()} `));
  return (named.length ? named : clean).slice(0, 3);
}

const joined = (list: string[]) =>
  list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;

/** The ask, written from your profile: only what you have said about yourself. */
export function askPlan(contact: Contact, job: Job, profile: Profile): ReferralPlan {
  const first = contact.name.split(/\s+/)[0];
  const skills = joined(sharedSkills(job, profile));
  const years = profile.yearsExperience ? `${profile.yearsExperience} years of experience` : "";
  const background = [years, skills && (years ? `with ${skills}` : `experience with ${skills}`)].filter(Boolean).join(" ");
  const fit = background ? `I have ${background}, and it looks like a good fit. ` : "";
  const body =
    `Hi ${first},\n\nI saw that ${job.company} is hiring for ${job.title}: ${job.url}\n\n` +
    `${fit}Would you be open to referring me, or pointing me to the right person? ` +
    `No problem at all if not.\n\nI can send my resume and a few lines you can forward.\n\nThanks,\n${profile.name}`;
  return {
    whoToAsk: [[contact.name, contact.position, contact.company].filter(Boolean).join(", ")],
    searchQueries: [],
    connectionNote: "",
    referralMessage: body,
    coldEmail: { subject: `${job.title} at ${job.company}: would you refer me?`, body },
    whyMeBullets: [
      background && `${background[0].toUpperCase()}${background.slice(1)}`,
      profile.portfolio && `Portfolio: ${profile.portfolio}`,
      profile.github && `GitHub: ${profile.github}`,
      profile.noticePeriod && `Notice period: ${profile.noticePeriod}`,
    ].filter((b): b is string => !!b),
    risk: `You know ${first} already, so add a personal line before you send it.`,
  };
}
