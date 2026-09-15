/**
 * A set of callbacks as one object that never changes identity.
 *
 * For a memoized component that is fed callbacks its parent writes inline.
 * Inline means a fresh function every render, and a fresh function means the
 * memo misses every time — the hundreds of rows it was meant to spare are
 * redrawn regardless. So the parent's *latest* callbacks are kept in a ref,
 * and what the component is handed are thin wrappers that read the ref when
 * called: the wrappers are built once, so the component's props hold still,
 * and whichever callback the parent passed last is the one that runs.
 *
 * The wrappers are rebuilt only when a callback appears or disappears
 * altogether. A callback that is not there comes back as `null` rather than a
 * wrapper around nothing, so the component can still ask whether it has one —
 * and draw, or not draw, the control that needs it — and a change to that
 * answer is a change to its props, as it should be.
 *
 * The keys are the caller's: the shape in is the shape out.
 */
import { useMemo, useRef } from "react";

/** Any function whatever. Parameters compare the other way round, so `never[]`
 *  fits every signature — which `any[]` would too, at the price of an `any`. */
type Handler = (...args: never[]) => void;

/**
 * The same keys, each a stable wrapper — or `null` where the callback was left
 * out. A key that could be `undefined` going in is the one that can be `null`
 * coming out; one that is always there stays always there.
 */
export type StableHandlers<T extends Record<string, Handler | undefined>> = {
  [K in keyof T]-?: undefined extends T[K] ? Exclude<T[K], undefined> | null : T[K];
};

export function useStableHandlers<T extends Record<string, Handler | undefined>>(
  handlers: T,
): StableHandlers<T> {
  const latest = useRef(handlers);
  latest.current = handlers;
  // Which of them are there, as one string — the only thing the wrappers are
  // built from, and so the one thing worth rebuilding them for.
  const present = Object.keys(handlers)
    .filter((key) => handlers[key] !== undefined)
    .join(" ");
  return useMemo(() => {
    const stable: Record<string, Handler | null> = {};
    for (const key of Object.keys(latest.current)) {
      stable[key] =
        latest.current[key] === undefined ? null : (...args) => latest.current[key]?.(...args);
    }
    return stable as StableHandlers<T>;
  }, [present]);
}
