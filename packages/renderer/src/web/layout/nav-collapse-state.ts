import { useCallback, useEffect, useState } from "react";
import type { NavNode } from "../../headless/index.ts";
import { toggleSetMember } from "../../toggle-set-member.ts";

const STORAGE_KEY = "kumiko.nav.collapsed";
const REVEALED_SCREEN_KEY = "kumiko.nav.revealedScreen";
const DEFAULTED_KEY = "kumiko.nav.defaultCollapsedApplied";

// Storage can be missing (SSR, Metro), blocked (privacy mode) or hold foreign
// data, so every access degrades to "nothing collapsed" instead of throwing.
function readStoredCollapsed(): ReadonlySet<string> {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (raw === null) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((entry): entry is string => typeof entry === "string"));
  } catch {
    return new Set();
  }
}

function writeStoredCollapsed(collapsed: ReadonlySet<string>): void {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify([...collapsed]));
  } catch {
    // storage unavailable: the state just stops surviving a remount
  }
}

// Mirrors the storage so a blocked sessionStorage cannot re-close a group the user opened.
const defaultedNamesInMemory = new Set<string>();

// Containers whose collapsedByDefault already took effect; from then on only the user's state counts.
function readDefaultedNames(): ReadonlySet<string> {
  try {
    const raw = window.sessionStorage.getItem(DEFAULTED_KEY);
    const parsed: unknown = raw === null ? [] : JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set(defaultedNamesInMemory);
    return new Set([
      ...defaultedNamesInMemory,
      ...parsed.filter((entry): entry is string => typeof entry === "string"),
    ]);
  } catch {
    return new Set(defaultedNamesInMemory);
  }
}

function writeDefaultedNames(names: ReadonlySet<string>): void {
  for (const name of names) defaultedNamesInMemory.add(name);
  try {
    window.sessionStorage.setItem(DEFAULTED_KEY, JSON.stringify([...names]));
  } catch {
    // storage unavailable: the in-memory set still keeps the default from applying twice
  }
}

function readRevealedScreen(): string | null {
  try {
    return window.sessionStorage.getItem(REVEALED_SCREEN_KEY);
  } catch {
    return null;
  }
}

function writeRevealedScreen(screenId: string): void {
  try {
    window.sessionStorage.setItem(REVEALED_SCREEN_KEY, screenId);
  } catch {
    // storage unavailable: a remount may reveal the active path once more
  }
}

/** Forgets the collapsed containers and the revealed screen; logout calls it so the next user starts expanded. */
export function clearNavCollapseState(): void {
  defaultedNamesInMemory.clear();
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
    window.sessionStorage.removeItem(REVEALED_SCREEN_KEY);
    window.sessionStorage.removeItem(DEFAULTED_KEY);
  } catch {
    // storage unavailable: nothing was persisted
  }
}

// The sidebar body remounts when the shell swaps it (focus mode, mobile sheet),
// so the explicitly collapsed qualified names live in sessionStorage, not in
// component state alone.
export type CollapsedByDefault = {
  readonly qualifiedNames: readonly string[];
  readonly keepOpen: readonly string[];
};

// Pure (an initializer or updater may run twice): the containers whose default has not been
// applied yet and that do not hold the active screen.
function closedByDefault(
  qualifiedNames: readonly string[],
  keepOpen: readonly string[],
): readonly string[] {
  const applied = readDefaultedNames();
  return qualifiedNames.filter((qn) => !applied.has(qn) && !keepOpen.includes(qn));
}

function union(base: ReadonlySet<string>, extra: readonly string[]): ReadonlySet<string> {
  return extra.every((qn) => base.has(qn)) ? base : new Set([...base, ...extra]);
}

export function usePersistedNavCollapse(initialDefaults?: () => CollapsedByDefault): {
  readonly collapsed: ReadonlySet<string>;
  readonly toggle: (qualifiedName: string) => void;
  readonly revealOnScreenChange: (screenId: string, qualifiedNames: readonly string[]) => void;
  readonly applyCollapsedByDefault: (
    qualifiedNames: readonly string[],
    keepOpen: readonly string[],
  ) => void;
} {
  // Defaults go into the initial value so the first paint is already closed.
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => {
    const stored = readStoredCollapsed();
    if (initialDefaults === undefined) return stored;
    const { qualifiedNames, keepOpen } = initialDefaults();
    return union(stored, closedByDefault(qualifiedNames, keepOpen));
  });
  useEffect(() => writeStoredCollapsed(collapsed), [collapsed]);
  const toggle = useCallback((qualifiedName: string) => {
    setCollapsed((prev) => toggleSetMember(prev, qualifiedName));
  }, []);
  const revealOnScreenChange = useCallback(
    (screenId: string, qualifiedNames: readonly string[]) => {
      // skip: this screen's path was already revealed once; later collapses stay
      if (readRevealedScreen() === screenId) return;
      writeRevealedScreen(screenId);
      setCollapsed((prev) => {
        if (!qualifiedNames.some((qn) => prev.has(qn))) return prev;
        return new Set([...prev].filter((qn) => !qualifiedNames.includes(qn)));
      });
    },
    [],
  );
  // Closes each not-yet-defaulted container once, except those holding the active screen; both
  // kinds count as decided, so a later toggle by the user is never overridden.
  const applyCollapsedByDefault = useCallback(
    (qualifiedNames: readonly string[], keepOpen: readonly string[]) => {
      const applied = readDefaultedNames();
      const fresh = qualifiedNames.filter((qn) => !applied.has(qn));
      // skip: every container was already defaulted
      if (fresh.length === 0) return;
      const toClose = fresh.filter((qn) => !keepOpen.includes(qn));
      writeDefaultedNames(new Set([...applied, ...fresh]));
      setCollapsed((prev) => union(prev, toClose));
    },
    [],
  );
  return { collapsed, toggle, revealOnScreenChange, applyCollapsedByDefault };
}

export function collapsedByDefaultNames(nodes: readonly NavNode[]): readonly string[] {
  return nodes.flatMap((node) => [
    ...(node.collapsedByDefault === true ? [node.qualifiedName] : []),
    ...collapsedByDefaultNames(node.children),
  ]);
}
