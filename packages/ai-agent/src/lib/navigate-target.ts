// @runtime client
import type { AgentManifest } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import type { AgentContext, ToolTurnPayload } from "../types.ts";

export type NavigateTarget = {
  readonly screenId: string;
  readonly params: Readonly<Record<string, string>>;
};

/** Told to the model when its navigate call named the screen the user is already on. */
export const ALREADY_OPEN_NOTE =
  "The user is already on this screen, nothing was opened. Answer the request in text. " +
  "To reopen the page without its current filter or record, call navigate again with `params: {}`.";

// Not the renderer's lastSegment: this file also runs in the server loop, which must not load the renderer.
export function shortScreenId(screenId: string): string {
  return screenId.slice(screenId.lastIndexOf(":") + 1);
}

function isStringRecord(value: unknown): value is Readonly<Record<string, string>> {
  return isPlainObject(value) && Object.values(value).every((entry) => typeof entry === "string");
}

export function navigateTargetOf(data: unknown): NavigateTarget | undefined {
  if (!isPlainObject(data) || data["kind"] !== "navigate") return undefined;
  const { screenId, params } = data;
  if (typeof screenId !== "string" || !isStringRecord(params)) return undefined;
  return { screenId, params };
}

/** A detail screen may name its record param differently (e.g. `runId`); the route only knows `id`. */
export function withRecordIdParam(
  target: NavigateTarget,
  screens: AgentManifest["screens"],
): NavigateTarget {
  const targetScreen = shortScreenId(target.screenId);
  // Two features may share a short name; a qualified target must hit its own screen first.
  const screen =
    screens.find((candidate) => candidate.id === target.screenId) ??
    screens.find((candidate) => shortScreenId(candidate.id) === targetScreen);
  const idParam = screen?.params?.[0];
  if (idParam === undefined || idParam === "id") return target;
  const { [idParam]: recordId, ...params } = target.params;
  return recordId === undefined ? target : { ...target, params: { ...params, id: recordId } };
}

/** Another record, a filter or an explicit `params` (even `{}`: clear the filter, start a new record) is another
 *  view of the same screen; the framework turns a missing `params` into `{}`, so the call itself decides. */
export function isCurrentPage(
  target: NavigateTarget,
  page: Pick<AgentContext, "screenId" | "recordId"> | undefined,
  callInput: Readonly<Record<string, unknown>>,
): boolean {
  if (page?.screenId === undefined) return false;
  if (shortScreenId(target.screenId) !== shortScreenId(page.screenId)) return false;
  const { id, ...filters } = target.params;
  if (Object.keys(filters).length > 0) return false;
  if (id !== undefined) return id === page.recordId;
  return callInput["params"] === undefined;
}

export function isAlreadyOpenResult(data: unknown): boolean {
  return isPlainObject(data) && data["alreadyOpen"] === true;
}

/** The screen a successful navigate turn asked the browser to open; none for a turn that opened nothing. */
export function openedScreenOf(payload: ToolTurnPayload): NavigateTarget | undefined {
  if (!payload.ok || payload.handlerQn !== undefined || isAlreadyOpenResult(payload.data)) {
    return undefined;
  }
  return navigateTargetOf(payload.data);
}

/** `id` addresses a record, every other param is a query parameter of the screen. */
export function screenOpenOf(target: NavigateTarget): {
  readonly target: { readonly screenId: string; readonly entityId?: string };
  readonly searchParams: Readonly<Record<string, string>>;
} {
  const { id, ...searchParams } = target.params;
  return {
    target: { screenId: target.screenId, ...(id !== undefined && { entityId: id }) },
    searchParams,
  };
}
