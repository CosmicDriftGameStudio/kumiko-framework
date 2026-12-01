import type { ScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { useUserRoles } from "../context/user-roles-context.tsx";
import { leaveWithoutAsking, requestLeave, useUnsavedInputSource } from "../leave-guard.ts";
import { useAppFeatures } from "./app-features-context.tsx";
import type { FeatureSchema } from "./feature-schema.ts";
import {
  type NavApi,
  type NavTarget,
  type ObjectTarget,
  type ScreenTarget,
  useNav,
} from "./nav.tsx";
import { lastSegment } from "./qn.ts";
import { screenAccessAllows } from "./screen-access.ts";

// A search param, not nav/route state, so it survives a full page reload
// and a copied/shared URL.
export const RETURN_TO_PARAM = "returnTo";

// Screen levels one returnTo value may carry: the host itself plus its own
// nested chain. Beyond that the host's returnTo is left out of the snapshot.
const MAX_RETURN_DEPTH = 3;
// Serialized host snapshot longer than this is dropped whole — the bare
// target still resolves, only the restored state is lost.
const MAX_RETURN_STATE_LENGTH = 512;

const NO_RETURN_STATE: Readonly<Record<string, string>> = Object.freeze({});

export type ReturnHost = {
  readonly screenId: string;
  readonly entityId?: string;
};

export type ReturnTo = {
  readonly path: string;
  readonly state: Readonly<Record<string, string>>;
};

/** Splits `<screenId>[/<entityId>][?<host-params>]`. One `URLSearchParams`
 *  pass per nesting level — a deeper level stays encoded inside a value and
 *  is only decoded when that level is reached. */
export function splitReturnTo(raw: string): ReturnTo {
  const queryStart = raw.indexOf("?");
  if (queryStart === -1) return { path: raw, state: NO_RETURN_STATE };
  return {
    path: raw.slice(0, queryStart),
    state: Object.fromEntries(new URLSearchParams(raw.slice(queryStart + 1))),
  };
}

// Saturates at MAX_RETURN_DEPTH — callers only ask whether the cap is
// reached, and an unbounded walk would follow attacker-sized nesting.
function returnToDepth(raw: string): number {
  let depth = 1;
  let current = raw;
  while (depth < MAX_RETURN_DEPTH) {
    const nested = splitReturnTo(current).state[RETURN_TO_PARAM];
    if (nested === undefined) return depth;
    depth += 1;
    current = nested;
  }
  return depth;
}

// Both caps degrade to the pre-snapshot value instead of failing, so a value
// that hits one still navigates.
function returnStateSnapshot(hostParams: Readonly<Record<string, string>> | undefined): string {
  if (hostParams === undefined) return "";
  const snapshot = new URLSearchParams();
  for (const [key, value] of Object.entries(hostParams)) {
    if (value === "") continue;
    if (key === RETURN_TO_PARAM && returnToDepth(value) >= MAX_RETURN_DEPTH) continue;
    snapshot.set(key, value);
  }
  const serialized = snapshot.toString();
  return serialized.length > MAX_RETURN_STATE_LENGTH ? "" : serialized;
}

export function formatReturnTo(
  host: ReturnHost,
  hostParams?: Readonly<Record<string, string>>,
): string {
  const path = host.entityId !== undefined ? `${host.screenId}/${host.entityId}` : host.screenId;
  const state = returnStateSnapshot(hostParams);
  return state === "" ? path : `${path}?${state}`;
}

// {} when target IS host — pushPath no-ops on the same path, so the param
// would land on the current page instead of the one being left.
export function returnToParams(
  host: ReturnHost | undefined,
  target: ScreenTarget,
  hostParams?: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  if (host === undefined) return {};
  if (lastSegment(target.screenId) === host.screenId && target.entityId === host.entityId) {
    return {};
  }
  return { [RETURN_TO_PARAM]: formatReturnTo(host, hostParams) };
}

// ObjectTarget only resolves to a path inside the NavApi impl (detailFor
// lookup across all features), so compare hrefs instead of the raw target.
function objectTargetIsHost(nav: NavApi, target: ObjectTarget, host: ReturnHost): boolean {
  const hostTarget: ScreenTarget = {
    screenId: host.screenId,
    ...(host.entityId !== undefined && { entityId: host.entityId }),
  };
  return nav.hrefFor(target) === nav.hrefFor(hostTarget);
}

function returnParamsFor(
  nav: NavApi,
  target: NavTarget,
  host: ReturnHost | undefined,
): Readonly<Record<string, string>> {
  if ("screenId" in target) return returnToParams(host, target, nav.searchParams);
  if (host === undefined || objectTargetIsHost(nav, target, host)) return {};
  return { [RETURN_TO_PARAM]: formatReturnTo(host, nav.searchParams) };
}

// In memory, never in the URL: a link must not seed a form, and a loaded form ignores URL prefill.
// One entry per host, so a returnTo chain A -> B -> C hands each host its own input back on the way home.
// `ready` is set by the jump back, so a later fresh visit of the host does not pick up stale input.
type CarriedInput = { readonly values: Readonly<Record<string, unknown>>; ready: boolean };
const carriedInputs = new Map<string, CarriedInput>();

// The hosts a returnTo value leads back through, nearest first.
function returnChainPaths(raw: string | undefined): readonly string[] {
  const paths: string[] = [];
  let current = raw;
  while (current !== undefined && paths.length < MAX_RETURN_DEPTH) {
    const { path, state } = splitReturnTo(current);
    paths.push(path);
    current = state[RETURN_TO_PARAM];
  }
  return paths;
}

// Leaving a host drops every entry that is neither the host itself nor on its own way back: those
// belong to visits that ended through the main navigation and must not seed or restore anything later.
function dropOrphanedCarries(keep: readonly string[]): void {
  for (const key of [...carriedInputs.keys()]) if (!keep.includes(key)) carriedInputs.delete(key);
}

/** `carry`: the host form's current input. It comes back when the target jumps home via returnTo,
 *  so leaving loses nothing and the "discard changes?" question is skipped. */
export function navigateWithReturnTo(
  nav: NavApi,
  target: NavTarget,
  host: ReturnHost | undefined,
  params?: Readonly<Record<string, string | null>>,
  carry?: Readonly<Record<string, unknown>>,
): void {
  // Snapshot before navigating — nav.searchParams still describes the host.
  const returnParams = returnParamsFor(nav, target, host);
  const merged: Record<string, string | null> = {
    ...(params ?? {}),
    ...returnParams,
  };
  const go = (): void => {
    const hostKey = host === undefined ? undefined : formatReturnTo(host);
    dropOrphanedCarries(
      hostKey === undefined
        ? []
        : [hostKey, ...returnChainPaths(nav.searchParams[RETURN_TO_PARAM])],
    );
    if (hostKey !== undefined) {
      if (carry === undefined) carriedInputs.delete(hostKey);
      else carriedInputs.set(hostKey, { values: carry, ready: false });
    }
    nav.navigate(target);
    if (Object.keys(merged).length > 0) {
      nav.setSearchParams(merged);
    }
  };
  // One question for navigate + params: asked separately, a declined leave would still merge the params into the host URL.
  if (carry !== undefined && host !== undefined) leaveWithoutAsking(go);
  else requestLeave(go);
}

/** The input a host form carried away via navigateWithReturnTo, once the user is back on that host; read once per mount.
 *  The initializer only reads (StrictMode calls it twice); the effect consumes. */
export function useCarriedReturnInput(
  host: ReturnHost | undefined,
): Readonly<Record<string, unknown>> | undefined {
  const hostKey = host === undefined ? undefined : formatReturnTo(host);
  const [values] = useState(() => {
    const entry = hostKey === undefined ? undefined : carriedInputs.get(hostKey);
    return entry?.ready === true ? entry.values : undefined;
  });
  useEffect(() => {
    if (hostKey === undefined || values === undefined) return;
    if (carriedInputs.get(hostKey)?.values === values) carriedInputs.delete(hostKey);
  }, [hostKey, values]);
  return values;
}

// True while a target screen shows a returnTo whose host input still lives only in memory: leaving
// the target any way but the jump back (which sets `ready`) would lose it.
function carriedInputPendingFor(rawReturnTo: string | undefined): boolean {
  if (rawReturnTo === undefined) return false;
  const entry = carriedInputs.get(splitReturnTo(rawReturnTo).path);
  return entry !== undefined && !entry.ready;
}

/** Jumps back to an already-validated returnTo target and restores the host
 *  search params carried in the same value. The host's own returnTo travels
 *  with them, so a chain unwinds one level per jump. */
export function navigateToReturn(nav: NavApi, target: ScreenTarget): void {
  const raw = nav.searchParams[RETURN_TO_PARAM];
  // The state belongs to the host the raw value names; a caller-supplied
  // target elsewhere must not inherit it.
  const returnTo = raw === undefined ? undefined : splitReturnTo(raw);
  const state = returnTo?.path === formatReturnTo(target) ? returnTo.state : NO_RETURN_STATE;
  // Ready before the question so the carry itself does not count as unsaved input; a declined leave takes it back.
  const carry = carriedInputs.get(formatReturnTo(target));
  if (carry !== undefined) carry.ready = true;
  requestLeave(
    () => {
      nav.navigate(target);
      // The explicit null drops this screen's own returnTo on nav impls whose
      // navigate keeps the query.
      nav.setSearchParams({ ...state, [RETURN_TO_PARAM]: state[RETURN_TO_PARAM] ?? null });
    },
    () => {
      if (carry !== undefined) carry.ready = false;
    },
  );
}

export function navigateToReturnOr(
  nav: NavApi,
  target: ScreenTarget | undefined,
  fallback: () => void,
): void {
  if (target === undefined) {
    fallback();
    return;
  }
  navigateToReturn(nav, target);
}

// "%" is left alone — route entityIds come raw from the path and can carry it.
const UNSAFE_ENTITY_ID_PATTERN = /[\\?#\s]/;

// Every failure branch returns undefined so a malformed or stale value falls
// back to the caller's own default instead of throwing.
export function resolveReturnTarget(
  raw: string | undefined,
  ownScreenId: string,
  features: readonly FeatureSchema[],
  userRoles: readonly string[] | undefined,
): ScreenTarget | undefined {
  if (raw === undefined || raw === "") return undefined;
  const segments = splitReturnTo(raw).path.split("/");
  if (segments.length !== 1 && segments.length !== 2) return undefined;
  if (segments.some((segment) => segment === "")) return undefined;
  const [screenId, entityId] = segments;
  if (screenId === undefined || screenId.includes(":")) return undefined;
  if (screenId === lastSegment(ownScreenId)) return undefined;

  let matched: ScreenDefinition | undefined;
  for (const feature of features) {
    matched = feature.screens.find((s) => lastSegment(s.id) === screenId);
    if (matched !== undefined) break;
  }
  if (matched === undefined) return undefined;
  if (!screenAccessAllows(matched.access, userRoles)) return undefined;

  if (entityId !== undefined) {
    if (entityId === "." || entityId === "..") return undefined;
    if (UNSAFE_ENTITY_ID_PATTERN.test(entityId)) return undefined;
    let decodedEntityId: string;
    try {
      decodedEntityId = decodeURIComponent(entityId);
    } catch {
      return undefined;
    }
    if (decodedEntityId === "." || decodedEntityId === "..") return undefined;
    if (UNSAFE_ENTITY_ID_PATTERN.test(decodedEntityId) || decodedEntityId.includes("/")) {
      return undefined;
    }
    if (
      matched.type !== "entityEdit" &&
      matched.type !== "projectionDetail" &&
      matched.type !== "actionForm"
    ) {
      return undefined;
    }
  }
  if (matched.type === "projectionDetail" && matched.singleton !== true && entityId === undefined) {
    return undefined;
  }

  return { screenId, ...(entityId !== undefined && { entityId }) };
}

const ReturnHostContext = createContext<ReturnHost | undefined>(undefined);

export function ReturnHostProvider({
  value,
  children,
}: {
  readonly value: ReturnHost;
  readonly children: ReactNode;
}): ReactNode {
  return <ReturnHostContext.Provider value={value}>{children}</ReturnHostContext.Provider>;
}

export function useReturnHost(): ReturnHost | undefined {
  return useContext(ReturnHostContext);
}

// Reads through useNav().searchParams (reactive), not a useState snapshot —
// a later setSearchParams call must not leave this stale.
export function useReturnTarget(ownScreenId: string): ScreenTarget | undefined {
  const nav = useNav();
  const features = useAppFeatures();
  const userRoles = useUserRoles();
  const raw = nav.searchParams[RETURN_TO_PARAM];
  // The carry sits in memory, so switching tabs of this record loses nothing; only leaving it does.
  useUnsavedInputSource(() => carriedInputPendingFor(raw), { outlivesTabSwitch: true });
  return useMemo(
    () => resolveReturnTarget(raw, ownScreenId, features, userRoles),
    [raw, ownScreenId, features, userRoles],
  );
}
