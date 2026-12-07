/**
 * Test helper (not a test): runs one function component with stand-in hooks, because there is no DOM in these tests. The
 * component is rendered again after every state change and its effects and clean-ups run, like React does. Its children are
 * returned as elements; a child component is mounted with a second `mount` when a test needs it.
 */
import React from "react";

// tsx compiles a component's JSX with the classic runtime (React.createElement), so it needs a global React here.
(globalThis as { React?: typeof React }).React = React;

export type Element = { type: unknown; props: Record<string, any> };
export function elements(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  return [node as Element, ...elements((node as Element).props.children)];
}

/** `beforeEffects` sees the elements of each render before the effects run (to fill refs). `unmount` runs the clean-ups. */
export function mount<P extends object>(Component: (props: P) => unknown, props: P, beforeEffects?: (all: Element[]) => void) {
  const internals = (React as unknown as Record<string, { H: unknown }>).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const cells: any[] = [], cleanups = new Map<number, () => void>();
  let tree: unknown;
  const render = () => {
    let at = 0;
    const effects: (() => void)[] = [], before = internals.H;
    const cell = (make: () => unknown) => { const index = at++; if (!(index in cells)) cells[index] = make(); return index; };
    const effect = (run: () => void | (() => void), deps?: unknown[]) => {
      const index = cell(() => undefined), old = cells[index];
      if (old && deps && deps.every((value, i) => Object.is(value, old[i]))) return;
      cells[index] = deps ?? [];
      effects.push(() => { cleanups.get(index)?.(); const clean = run(); if (clean) cleanups.set(index, clean); else cleanups.delete(index); });
    };
    internals.H = {
      useState: (first: unknown) => { const index = cell(() => (typeof first === "function" ? first() : first)); return [cells[index], (next: unknown) => { const value = typeof next === "function" ? next(cells[index]) : next; if (!Object.is(value, cells[index])) { cells[index] = value; render(); } }]; },
      useRef: (first: unknown) => cells[cell(() => ({ current: first }))],
      useCallback: (callback: unknown) => callback,
      useMemo: (make: () => unknown) => cells[cell(make)],
      useEffect: effect, useLayoutEffect: effect,
      useSyncExternalStore: (subscribe: (run: () => void) => () => void, snapshot: () => unknown) => { cell(() => subscribe(render)); return snapshot(); },
    };
    try { tree = Component(props); } finally { internals.H = before; }
    beforeEffects?.(elements(tree));
    for (const run of effects) run();
  };
  render();
  return { all: () => elements(tree), unmount: () => { for (const clean of cleanups.values()) clean(); cleanups.clear(); } };
}

export const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };
