import {
  type FeatureSchema,
  useAppFeatures,
  useLocale,
  useNav,
  useSetScreenFocus,
} from "@cosmicdrift/kumiko-renderer";
import { useEffect, useMemo, useRef } from "react";
import type { AgentContext } from "../types.ts";
import {
  type AgentContextFocus,
  type AgentSendOptions,
  type FocusHandle,
  useAgentFocus,
  useAgentState,
  useRegisterAgentFocus,
} from "./agent-provider.tsx";

export function useAgentContext(): AgentContext {
  const { route } = useNav();
  const features = useAppFeatures();
  const locale = useLocale().locale();
  const focus = useAgentFocus();

  return useMemo(() => {
    const screenId = route?.screenId || undefined;
    const entityName =
      focus?.entityName ?? (screenId ? findEntityName(features, screenId) : undefined);
    const recordId = focus?.recordId ?? route?.entityId;

    return {
      ...(route?.workspaceId ? { workspaceId: route.workspaceId } : {}),
      locale,
      ...(screenId ? { screenId } : {}),
      ...(recordId ? { recordId } : {}),
      ...(entityName ? { entityName } : {}),
      ...(focus ? { label: focus.label } : {}),
      // ponytail: NavApi carries no selection, so multi-select context stays empty until a selection store exists.
    };
  }, [route, features, locale, focus]);
}

/** The context fields every send carries: the context only while the chip is on, the locale always. */
export function useTurnSendContext(): Pick<AgentSendOptions, "context" | "locale"> {
  const context = useAgentContext();
  const { contextEnabled } = useAgentState();
  return useMemo(
    () => ({ locale: context.locale, ...(contextEnabled && { context }) }),
    [context, contextEnabled],
  );
}

/** Tells the assistant what the screen is about while the calling component is mounted and `focus` is set. */
export function useAgentContextFocus(focus: AgentContextFocus | null): void {
  const registerFocus = useRegisterAgentFocus();
  const entityName = focus?.entityName;
  const recordId = focus?.recordId;
  const label = focus?.label;
  const suggestions = focus?.suggestions;
  // Content key: screens pass inline arrays, and an identity dependency would re-register on every
  // render, moving this entry to the stack top and displacing an inner focus.
  const suggestionsKey =
    suggestions?.map((s) => `${s.label}\u0000${s.prompt}`).join("\u0001") ?? "";
  // biome-ignore lint/correctness/useExhaustiveDependencies: suggestionsKey is the content of suggestions
  const stableSuggestions = useMemo(() => suggestions, [suggestionsKey]);
  const own = useMemo<AgentContextFocus | null>(
    () =>
      entityName === undefined || recordId === undefined || label === undefined
        ? null
        : { entityName, recordId, label, suggestions: stableSuggestions },
    [entityName, recordId, label, stableSuggestions],
  );
  // Lists highlight the row the assistant is looking at.
  useSetScreenFocus(
    own === null ? null : { entityName: own.entityName, recordId: own.recordId, label: own.label },
  );
  const isFocused = own !== null;
  const ownRef = useRef(own);
  const handleRef = useRef<FocusHandle | null>(null);
  // Content changes update the stack slot in place; only mount, unmount or another record re-registers.
  // biome-ignore lint/plugin: pushes changed focus content into the slot the registering effect below holds, no framework equivalent
  useEffect(() => {
    ownRef.current = own;
    if (own !== null) handleRef.current?.update(own);
  }, [own]);
  // biome-ignore lint/plugin: registers the focus with the provider for the lifetime of the mounted screen, no framework equivalent
  // biome-ignore lint/correctness/useExhaustiveDependencies: entityName and recordId name the record, a new record needs a new slot
  useEffect(() => {
    const initial = ownRef.current;
    // skip: a null focus means the screen shows no single record, the route context applies
    if (initial === null) return;
    const handle = registerFocus(initial);
    handleRef.current = handle;
    return () => {
      handle.remove();
      handleRef.current = null;
    };
  }, [registerFocus, isFocused, entityName, recordId]);
}

function findEntityName(features: readonly FeatureSchema[], screenId: string): string | undefined {
  for (const feature of features) {
    const screen = feature.screens.find(
      (candidate) =>
        candidate.id === screenId || `${feature.featureName}:${candidate.id}` === screenId,
    );
    if (screen) {
      return ("entity" in screen ? screen.entity : undefined) ?? screen.detailFor;
    }
  }
  return undefined;
}
