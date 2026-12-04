"use client";

import { Suspense } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import AutoPilot from "@/components/apply/AutoPilot";
import ApplyKits from "@/components/apply/ApplyKits";
import ApplyStatusBoard from "@/components/apply/ApplyStatusBoard";

/**
 * One place to apply from. Auto-Pilot and Apply Kits used to be separate pages
 * with separate nav entries, so it was never clear which to use for a job.
 * They stay two flows because they do different work:
 *   - Auto-Pilot tailors the resume per job (with an approval gate for any new
 *     claim) and only takes verified listings — for company ATS boards.
 *   - Apply Kits writes a cover letter and screening answers for any job,
 *     portals included, on a cheaper AI tier.
 * The tab lives in the URL (?tab=pilot|kits), so links and refreshes land on
 * the right one; /autopilot and /auto-apply redirect here.
 *
 * ApplyStatusBoard sits above both, because the counts that matter ("ready",
 * "opened", "you submitted") span the two lists and the old per-tab headings
 * each showed only half of them.
 */
const TABS = [
  {
    key: "pilot",
    label: "🤖 Auto-Pilot · tailored resume",
    /** Shown under the tab row, so the choice does not depend on a hover. */
    hint:
      "Best results, one AI pass per job. Rewrites your resume for that specific role, asks " +
      "you about anything it cannot support, then opens the employer's own form. Company " +
      "career boards only (Greenhouse, Lever, Ashby, Workable).",
  },
  {
    key: "kits",
    label: "➤ Apply Kit · cover letter + answers",
    hint:
      "Faster and cheaper, for everything else. Writes a cover letter, resume highlights and " +
      "screening answers you paste in yourself — works for LinkedIn, Naukri and other portals " +
      "that forbid automation.",
  },
] as const;

type TabKey = (typeof TABS)[number]["key"];

function ApplyTabs() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const tab: TabKey = params.get("tab") === "kits" ? "kits" : "pilot";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="h1">Apply</h1>
        <p className="muted mt-1">
          The AI prepares each application in full. You press Submit. Nothing is ever sent
          for you.
        </p>
      </div>

      <ApplyStatusBoard />

      <div>
        <div role="tablist" aria-label="Apply mode" className="flex gap-2 flex-wrap">
          {TABS.map((t) => (
            <button
              key={t.key}
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => router.replace(`${pathname}?tab=${t.key}`, { scroll: false })}
              className={`rounded-xl px-4 py-2 text-sm font-semibold border transition ${
                tab === t.key ? "chip-on" : "chip-off"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <p className="text-xs text-ink-400 mt-2 leading-relaxed max-w-prose">
          {TABS.find((t) => t.key === tab)!.hint}
        </p>
      </div>

      <div role="tabpanel">{tab === "pilot" ? <AutoPilot /> : <ApplyKits />}</div>
    </div>
  );
}

export default function ApplyPage() {
  // useSearchParams needs a Suspense boundary for the static prerender.
  return (
    <Suspense fallback={null}>
      <ApplyTabs />
    </Suspense>
  );
}
