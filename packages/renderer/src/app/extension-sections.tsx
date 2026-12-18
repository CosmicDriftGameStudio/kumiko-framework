// Extension-section component map: client-side lookup for entityEdit
// sections of type `extension`, list-header slots, and Dashboard-`custom`
// panels. Each mount location resolves the `__component` name from a
// PlatformComponent through the same registry and mounts the matching
// component — the bundled feature/app component then loads and persists
// its own data (e.g. custom fields or a standalone chart).
// The entityEdit footer slot (`screen.slots.footer`) mounts through it too.
//
// Mounting follows the CustomScreensProvider pattern — createKumikoApp in
// renderer/web collects all clientFeatures.extensionSectionComponents and
// mounts the provider; tests that need to inspect individual sections can
// mount the provider directly.

import type { PlatformComponent } from "@cosmicdrift/kumiko-framework/ui-types";
import {
  type ComponentType,
  createContext,
  createElement,
  type ReactNode,
  useContext,
} from "react";

function declaredSectionNames(component: PlatformComponent): readonly string[] {
  const names: string[] = [];
  for (const branch of [component.react, component.native]) {
    if (branch !== null && typeof branch === "object" && "__component" in branch) {
      const candidate = branch.__component;
      if (typeof candidate === "string") names.push(candidate);
    }
  }
  return names;
}

/** The `__component` name to mount: react and native may name different components, so with a `registered` map the
 *  first declared name (react, then native) that map knows wins; otherwise the first declared name, which error
 *  messages report. */
export function extensionSectionName(
  component: PlatformComponent,
  registered?: ExtensionSectionsMap,
): string | undefined {
  const names = declaredSectionNames(component);
  const known =
    registered === undefined ? undefined : names.find((name) => registered[name] !== undefined);
  return known ?? names[0];
}

/** What a `native: { hint }` branch shows as a value on the iPhone system look: a record field, or dots for a secret. */
export function nativeHintValueOf(
  component: PlatformComponent,
): { readonly field?: string; readonly masked: boolean } | undefined {
  const { native } = component;
  if (native === null || typeof native !== "object") return undefined;
  const field =
    "valueField" in native && typeof native.valueField === "string" ? native.valueField : undefined;
  const masked = "masked" in native && native.masked === true;
  if (field === undefined && !masked) return undefined;
  return { ...(field !== undefined && { field }), masked };
}

/** The i18n key of a `native: { hint }` branch, which stands in for a native component. */
export function nativeHintOf(component: PlatformComponent): string | undefined {
  const { native } = component;
  if (native === null || typeof native !== "object" || !("hint" in native)) return undefined;
  return typeof native.hint === "string" ? native.hint : undefined;
}

export type ExtensionSectionProps = {
  /** Set when the section declares `native: { hint }` and no component is registered for it: the key of the note to show. */
  readonly hint?: string | undefined;
  readonly entityName: string;
  readonly entityId: string | null;
  /** Previously saved extension values for the entity (passed through from
   *  the loaded detail row). `undefined` in create mode or when the host
   *  screen provides no values. Allows the section to display existing
   *  values while editing instead of being write-only. */
  readonly initialValues?: Readonly<Record<string, unknown>>;
  /** Set only in the list-header slot (`entityId` is null): the list's
   *  `screen.id`, so a header control can access the per-screen URL filter
   *  state (`useListUrlState`) — for example, a tag filter that narrows the
   *  list to a set of IDs. `undefined` in entityEdit sections. */
  readonly screenId?: string;
  /** Set only in a Dashboard-`custom` panel: the currently selected value
   *  of the screen filter (see DashboardFilterDefinition), merged as with any
   *  other panel query. `undefined` in all other mount locations. Dashboard
   *  panels have no entity — `entityName`/`entityId` contain the `screen.id`
   *  and `null`, respectively; see CustomPanelBody in dashboard-body.tsx. */
  readonly filterParams?: Readonly<Record<string, unknown>>;
  /** Current form values of the host RenderEdit (controlled mode) — same snapshot reference as
   *  `RenderEditChangeState.values`. Lets the section read the host
   *  form's live state (e.g. for a review step). Only set in
   *  entityEdit sections; undefined in list-header and dashboard
   *  mounts, where no host form exists. */
  readonly values?: Readonly<Record<string, unknown>>;
  /** Sets host RenderEdit form values from outside (e.g. a VIN-decode
   *  roundtrip that fills other fields) — same function as
   *  `RenderEditControls.patch`, merges only the given keys. `patch` must
   *  converge: `setValues` is a no-op only when the merged result is
   *  reference-equal to the current values, so an unconditional
   *  `patch(...)` from a `values`-dependent effect loops. Undefined outside
   *  entityEdit sections. */
  readonly patch?: (partial: Readonly<Record<string, unknown>>) => void;
  /** Validates the host form without writing — same function as
   *  `RenderEditControls.validate`; field errors land in
   *  `snapshot.errors` on the field instead of a collective message.
   *  Undefined outside entityEdit sections. */
  readonly validate?: () => boolean;
  /** Marks host form values as saved after the section wrote them itself, so
   *  a following navigation does not ask to discard. Pass the field names the
   *  section persisted: other host fields keep their unsaved state. Without
   *  `fields`, every current host value counts as saved.
   *  Undefined outside entityEdit sections and the entityEdit footer slot. */
  readonly markSaved?: (fields?: readonly string[]) => void;
  /** Reloads the host record (the detail query behind the screen) after the section wrote data itself, so
   *  derived host content such as next-step guidance refreshes. Set wherever the host screen can refetch
   *  (entityEdit and projectionDetail mounts); undefined in list-header and dashboard mounts. */
  readonly reloadHost?: () => void;
  /** Whether the host form has unsaved changes. Only set in the entityEdit
   *  footer slot (`screen.slots.footer`); undefined in all other mounts. */
  readonly hasUnsavedChanges?: boolean;
  /** Current wizard step, only set for `layout.mode === "wizard"` forms.
   *  Only set in the entityEdit footer slot (`screen.slots.footer`);
   *  undefined in all other mounts, and undefined there too for a
   *  non-wizard form. */
  readonly wizardStep?: { readonly index: number; readonly isLast: boolean };
  /** Only set for extension steps of a `layout.mode: "wizard"` entityEdit
   *  editing an existing record (update mode); undefined everywhere else.
   *  Report through `useReportStepComplete(reportStepComplete, complete)`
   *  (`null` while the step's data loads) with whether the step already holds
   *  its data, so the step bar shows the step as done. */
  readonly reportStepComplete?: (complete: boolean) => void;
  /** Entity-edit and projectionDetail sections only: a section with nothing to show calls this with `true` to drop its frame, title included. */
  readonly reportEmpty?: (empty: boolean) => void;
  /** Id of the active tab; only set in the `afterForm` slot of a projectionDetail screen with tabs, so the component can limit itself to one tab. */
  readonly activeTabId?: string;
};

export type ExtensionSectionComponent = ComponentType<ExtensionSectionProps>;

export type ExtensionSectionsMap = Readonly<Record<string, ExtensionSectionComponent>>;

const ExtensionSectionsContext = createContext<ExtensionSectionsMap | undefined>(undefined);

export type ExtensionSectionsProviderProps = {
  readonly children: ReactNode;
  readonly value: ExtensionSectionsMap;
};

export function ExtensionSectionsProvider({
  children,
  value,
}: ExtensionSectionsProviderProps): ReactNode {
  return (
    <ExtensionSectionsContext.Provider value={value}>{children}</ExtensionSectionsContext.Provider>
  );
}

/** Looks up the component for an extension-section name. Returns
 *  `undefined` when no provider is mounted or the name is not registered in
 *  the map — the caller (RenderEdit) then displays its placeholder banner.
 *  `name` is optional so callers can invoke the hook unconditionally
 *  (Rules-of-Hooks) without supplying a stub key such as `""`, analogous to
 *  `useColumnRenderer`. */
export function useExtensionSectionComponent(name?: string): ExtensionSectionComponent | undefined {
  const map = useContext(ExtensionSectionsContext);
  if (name === undefined || name === "") return undefined;
  if (map === undefined) return undefined;
  return map[name];
}

/** {@link extensionSectionName} against the components registered on this platform. */
export function useExtensionSectionName(
  component: PlatformComponent | undefined,
): string | undefined {
  const map = useContext(ExtensionSectionsContext);
  return component === undefined ? undefined : extensionSectionName(component, map);
}

/** Shown for a section whose name no map entry resolves; the web shell provides none, native provides a notice. */
export const ExtensionSectionFallbackContext = createContext<ExtensionSectionComponent | undefined>(
  undefined,
);

/** The `native: { hint }` key of a section, only while no component is registered under its name. */
export function useExtensionSectionHint(
  name: string | undefined,
  component: PlatformComponent,
): string | undefined {
  const registered = useExtensionSectionComponent(name);
  return registered === undefined ? nativeHintOf(component) : undefined;
}

/** The registered component, else the shell's fallback (native shows none for app-owned sections). */
export function useExtensionSectionOrFallback(
  name?: string,
): ExtensionSectionComponent | undefined {
  const registered = useExtensionSectionComponent(name);
  const fallback = useContext(ExtensionSectionFallbackContext);
  return registered ?? fallback;
}

/**
 * The component a slot or panel mounts: the registered one, else the shell's fallback while the slot declares
 * `native: { hint }`. A slot without either stays unmounted so it draws no chrome; {@link UnregisteredSlotGap}
 * reports it instead.
 */
export function useMountableSlot(component: PlatformComponent | undefined): {
  readonly Component: ExtensionSectionComponent | undefined;
  readonly hint: string | undefined;
} {
  const name = useExtensionSectionName(component);
  const registered = useExtensionSectionComponent(name);
  const fallback = useContext(ExtensionSectionFallbackContext);
  const hint =
    registered === undefined && component !== undefined ? nativeHintOf(component) : undefined;
  return { Component: registered ?? (hint === undefined ? undefined : fallback), hint };
}

/** Mounts the shell's fallback for a declared slot nothing can show, so the shell notes the gap without drawing anything. */
export function UnregisteredSlotGap({
  slot,
  entityName,
}: {
  readonly slot: PlatformComponent | undefined;
  readonly entityName: string;
}): ReactNode {
  const { Component } = useMountableSlot(slot);
  const fallback = useContext(ExtensionSectionFallbackContext);
  if (slot === undefined || Component !== undefined || fallback === undefined) return null;
  return createElement(fallback, { entityName, entityId: null });
}
