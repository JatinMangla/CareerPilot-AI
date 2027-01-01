"use client";

import { useEffect, useState } from "react";
import { clearUndo, subscribeUndo, type UndoOffer } from "@/lib/undo";

/** Long enough to notice a mis-tap and reach the button, on a phone too. */
const VISIBLE_MS = 8000;

export default function UndoToast() {
  const [offer, setOffer] = useState<UndoOffer | null>(null);
  useEffect(() => subscribeUndo(setOffer), []);

  useEffect(() => {
    if (!offer) return;
    const t = setTimeout(() => clearUndo(offer.id), VISIBLE_MS);
    return () => clearTimeout(t);
  }, [offer]);

  return (
    <div role="status" className="fixed inset-x-4 bottom-4 z-50 flex justify-center pointer-events-none">
      {offer && (
        <div className="pointer-events-auto flex items-center gap-3 rounded-xl border border-ink-600 bg-ink-800 pl-4 pr-2 py-2 text-sm text-ink-100 shadow-card">
          <span className="min-w-0">{offer.message}</span>
          <button
            className="btn-secondary shrink-0 px-3 py-1.5 text-neon-400"
            onClick={() => {
              offer.undo();
              clearUndo(offer.id);
            }}
          >
            Undo
          </button>
        </div>
      )}
    </div>
  );
}
