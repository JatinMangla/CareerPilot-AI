"use client";

import { safeHref } from "@/lib/safeUrl";

export interface PendingConfirm {
  id: string;
  title: string;
  company: string;
  url: string;
  openedAt?: number;
}

/**
 * "You opened these. Which did you actually submit?"
 *
 * The record of what went out was a per-card "Mark submitted" link, three
 * clicks deep inside a collapsed kit, on a page that had just opened ten tabs
 * in front of it. Nobody comes back and ticks ten of those, so the queue filled
 * with applications in an unknowable state — which is the real reason the
 * question "which of these are applied?" had no answer. Worse, an unconfirmed
 * item never reaches lib/outcomes.ts, so the funnel, the reply rate and Evolve
 * were all computed over a fraction of the real sends.
 *
 * So the confirmation is a single unmissable panel, with one click per job and
 * one click for all of them. "Not yet" is offered too: without it the only way
 * to clear the prompt is to claim a send that never happened.
 */
export default function ConfirmSubmitted({
  items,
  onSubmitted,
  onNotYet,
  onAll,
}: {
  items: PendingConfirm[];
  onSubmitted: (id: string) => void;
  onNotYet: (id: string) => void;
  onAll: () => void;
}) {
  if (!items.length) return null;

  return (
    <div id="confirm" className="card-pad border-amberx-500/40 space-y-3 scroll-mt-20">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="h2 text-amberx-400">
            Did you submit these {items.length}?
          </h2>
          <p className="text-xs text-ink-400 mt-1 leading-relaxed max-w-prose">
            These were opened in tabs for you. Nothing was sent automatically, so only you
            know which ones you finished. Confirm each — until you do, they are not counted
            as applications and no reply can be matched to them.
          </p>
        </div>
        <button className="btn-primary shrink-0" onClick={onAll}>
          ✓ I submitted all {items.length}
        </button>
      </div>

      <div className="space-y-1.5">
        {items.map((it) => (
          <div
            key={it.id}
            className="flex items-center gap-3 rounded-xl px-3 py-2 bg-ink-850 flex-wrap"
          >
            <span className="text-sm text-ink-100">{it.title}</span>
            <span className="text-xs text-ink-400">@ {it.company}</span>
            {safeHref(it.url) && (
              <a
                href={safeHref(it.url)}
                target="_blank"
                rel="noreferrer"
                className="text-[11px] text-ink-500 hover:text-ink-200"
              >
                reopen ↗
              </a>
            )}
            <span className="ml-auto flex items-center gap-2">
              <button
                className="btn-primary text-xs px-3 py-1.5"
                onClick={() => onSubmitted(it.id)}
              >
                ✓ Submitted
              </button>
              <button
                className="btn-secondary text-xs px-3 py-1.5"
                onClick={() => onNotYet(it.id)}
                title="Puts it back in the ready list so you can open it again"
              >
                Not yet
              </button>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
