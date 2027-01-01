/**
 * One "Undo" offer at a time, shown by components/UndoToast.tsx.
 *
 * Removing a job, a prepared kit or a referral plan is a single click next to other
 * small links, and each one threw away minutes of AI work with no way back. Asking
 * "are you sure?" every time would slow down clearing a long list, so the action
 * happens at once and can be taken back.
 */
export interface UndoOffer {
  id: number;
  message: string;
  undo: () => void;
}

let current: UndoOffer | null = null;
let nextId = 1;
const listeners = new Set<(offer: UndoOffer | null) => void>();

function emit() {
  listeners.forEach((fn) => fn(current));
}

export function offerUndo(message: string, undo: () => void): void {
  current = { id: nextId++, message, undo };
  emit();
}

export function clearUndo(id: number): void {
  if (current?.id !== id) return;
  current = null;
  emit();
}

export function subscribeUndo(fn: (offer: UndoOffer | null) => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
