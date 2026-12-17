import type { PlatformComponent } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import {
  UnregisteredSlotGap,
  useExtensionSectionHint,
  useExtensionSectionName,
  useExtensionSectionOrFallback,
  useMountableSlot,
} from "../app/extension-sections.tsx";
import { rendererWarn } from "../dev-console.ts";
import type { EditExtensionSectionViewModel, EditSectionViewModel } from "../headless/index.ts";
import { type StickyPrimaryActionMarker, usePrimitives } from "../primitives.tsx";

// Resolves an extension-section's `{ react: { __component: "X" } }` marker
// to a registered React component via ExtensionSectionsProvider (filled in
// createKumikoApp from clientFeatures.extensionSectionComponents) and
// mounts it with the host entity name + id. Hook lives in its own
// component so we don't call `use*` inside vm.sections.map (rules-of-
// hooks would punish reordering sections between renders).
export function ExtensionSectionMount({
  section,
  entityName: hostEntityName,
  entityId,
  initialValues,
  values,
  patch,
  validate,
  markSaved,
  reloadHost,
  hideTitle,
  actions,
  anchorId,
  stepKey,
  onReportStepComplete,
}: {
  readonly section: EditExtensionSectionViewModel & Pick<EditSectionViewModel, "titleOnNarrow">;
  readonly entityName: string;
  readonly entityId: string | null;
  readonly initialValues?: Readonly<Record<string, unknown>>;
  readonly values?: Readonly<Record<string, unknown>>;
  readonly patch?: (partial: Readonly<Record<string, unknown>>) => void;
  readonly validate?: () => boolean;
  readonly markSaved?: (fields?: readonly string[]) => void;
  readonly reloadHost?: () => void;
  readonly hideTitle?: boolean;
  /** section.actions, already resolved into buttons by the caller. */
  readonly actions?: ReactNode;
  /** DOM id the "on this page" navigation scrolls to. */
  readonly anchorId?: string;
  readonly stepKey?: string;
  readonly onReportStepComplete?: (stepKey: string, complete: boolean) => void;
}): ReactNode {
  const { Banner, FillContainer, Section, Text } = usePrimitives();
  const [empty, setEmpty] = useState(false);
  const name = useExtensionSectionName(section.component);
  const Component = useExtensionSectionOrFallback(name);
  const hint = useExtensionSectionHint(name, section.component);
  const reportStepComplete = useCallback(
    (complete: boolean) => {
      if (stepKey !== undefined) onReportStepComplete?.(stepKey, complete);
    },
    [stepKey, onReportStepComplete],
  );
  if (empty) return null;
  const testId = `section-extension-${section.title}`;
  if (Component === undefined) {
    const placeholder = (
      <Banner variant="info" testId={`section-extension-placeholder-${section.title}`}>
        <Text>
          Extension section component <Text variant="code">{name ?? "(no __component name)"}</Text>{" "}
          not registered in clientFeatures.extensionSectionComponents.
        </Text>
      </Banner>
    );
    // Tabs mode already frames this in the caller's own Card — a Section
    // here would add a second, unwanted divider inset (px-6 py-4) on top of
    // the Card's own padding, misaligning this tab's content against the
    // fields tab (Grid sits directly in the Card there). FillContainer keeps
    // the testId without adding chrome (same primitive RelatedListSection
    // uses for its own hideTitle branch).
    return hideTitle === true ? (
      <FillContainer testId={testId}>{placeholder}</FillContainer>
    ) : (
      <Section
        key={section.title}
        {...(anchorId !== undefined && { id: anchorId })}
        title={section.title}
        {...(section.titleOnNarrow === false && { titleOnNarrow: false as const })}
        testId={testId}
      >
        {placeholder}
      </Section>
    );
  }
  const mounted = (
    <Component
      entityName={section.entityName ?? hostEntityName}
      entityId={entityId}
      initialValues={initialValues}
      values={values}
      patch={patch}
      validate={validate}
      markSaved={markSaved}
      {...(reloadHost !== undefined && { reloadHost })}
      {...(onReportStepComplete !== undefined && { reportStepComplete })}
      reportEmpty={setEmpty}
      hint={hint}
    />
  );
  // Same reasoning as the placeholder branch above: tabs mode's outer Card
  // is the only frame this content gets, no nested Section divider.
  return hideTitle === true ? (
    <FillContainer testId={testId}>{mounted}</FillContainer>
  ) : (
    <Section
      {...(actions !== undefined && { actions })}
      {...(anchorId !== undefined && { id: anchorId })}
      title={section.title}
      {...(section.titleOnNarrow === false && { titleOnNarrow: false as const })}
      testId={testId}
    >
      {mounted}
    </Section>
  );
}

// Resolves an entityEdit slot's (`screen.slots.header` / `.footer`)
// `{ react: { __component: "X" } }` marker via the same ExtensionSectionsProvider
// registry as ExtensionSectionMount / ListHeaderSlotMount and mounts it. One
// component for both slots — header passes no hasUnsavedChanges/wizardStep,
// footer does. Own component for rules-of-hooks (useMountableSlot
// must not run conditionally inside RenderEdit's render body).
export function EditSlotMount({
  slot,
  slotName,
  screenId,
  entityName,
  entityId,
  values,
  markSaved,
  reloadHost,
  hasUnsavedChanges,
  wizardStep,
  activeTabId,
}: {
  readonly slot: PlatformComponent;
  readonly slotName:
    | "header"
    | "titleAction"
    | "beforeForm"
    | "afterForm"
    | "sidebar"
    | "afterSection"
    | "footer";
  readonly screenId: string;
  readonly entityName: string;
  readonly entityId: string | null;
  readonly values: Readonly<Record<string, unknown>>;
  readonly markSaved?: (fields?: readonly string[]) => void;
  readonly reloadHost?: () => void;
  readonly hasUnsavedChanges?: boolean;
  readonly wizardStep?: { readonly index: number; readonly isLast: boolean };
  readonly activeTabId?: string;
} & StickyPrimaryActionMarker): ReactNode {
  const name = useExtensionSectionName(slot);
  const { Component, hint } = useMountableSlot(slot);
  useEffect(() => {
    if (name !== undefined && Component === undefined) {
      rendererWarn(
        `[kumiko] Edit ${slotName} slot component "${name}" on screen "${screenId}" is not registered in clientFeatures.extensionSectionComponents — the ${slotName} slot renders nothing.`,
      );
    }
  }, [name, Component, screenId, slotName]);
  if (Component === undefined) return <UnregisteredSlotGap slot={slot} entityName={entityName} />;
  return (
    <Component
      entityName={entityName}
      entityId={entityId}
      values={values}
      {...(hint !== undefined && { hint })}
      {...(markSaved !== undefined && { markSaved })}
      {...(reloadHost !== undefined && { reloadHost })}
      {...(hasUnsavedChanges !== undefined && { hasUnsavedChanges })}
      {...(wizardStep !== undefined && { wizardStep })}
      {...(activeTabId !== undefined && { activeTabId })}
    />
  );
}
