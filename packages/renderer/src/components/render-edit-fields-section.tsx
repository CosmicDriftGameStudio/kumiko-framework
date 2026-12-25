import type { ReactNode } from "react";
import type { FormValues } from "../headless/index.ts";
import type { SectionProps } from "../primitives.tsx";
import { cardTitleOptions } from "./card-title-options.ts";
import { narrowAwareDescription } from "./narrow-description.tsx";
import { omitsFirstSectionTitle } from "./omits-first-section-title.ts";
import { renderAllRequiredHint } from "./render-edit-banners.tsx";
import { renderFieldGrid } from "./render-edit-field-grid.tsx";
import { rootFieldName } from "./render-edit-form-actions.tsx";
import { sectionNavAnchorId } from "./render-edit-helpers.tsx";
import type { FieldsSection, SectionRenderContext } from "./render-edit-render-model.ts";

function renderTabbedGroupsSection<TValues extends FormValues, TCtx>(
  rc: SectionRenderContext<TValues, TCtx>,
  section: FieldsSection,
  sectionKey: string,
): ReactNode {
  const { Grid, Card } = rc.model.engine.state.primitives;
  const groupsGrid = (
    <Grid key={`${sectionKey}-groups`} columns={1}>
      {section.groups?.map((group, groupIndex) => (
        <Card
          key={group.title}
          slots={{ title: group.title }}
          {...(rc.model.engine.props.recordSections?.labelTitles === true && {
            options: { titleStyle: "label" as const },
          })}
          testId={`section-${sectionKey}-group-${groupIndex}`}
        >
          {renderFieldGrid(
            rc.model,
            section,
            group.fields,
            group.columns,
            `${sectionKey}-group-${groupIndex}-grid`,
            group.columnsDeclared === true,
          )}
        </Card>
      ))}
    </Grid>
  );
  // `actions` on a `groups` section has no group of its own to
  // sit in and would need an extra title-less Card around the
  // group cards (Card-in-Card) — the boot-validator rejects that
  // combination in tabs mode, so `sectionActionsEl` is always
  // undefined here at runtime.
  return rc.wrapWizardStep(
    sectionKey,
    <Card
      key={sectionKey}
      options={{ framed: false }}
      {...(section.description !== undefined && {
        slots: { subtitle: narrowAwareDescription(section.description, section.descriptionNarrow) },
      })}
    >
      {groupsGrid}
    </Card>,
  );
}

function renderTabbedFieldsSection<TValues extends FormValues, TCtx>(
  rc: SectionRenderContext<TValues, TCtx>,
  section: FieldsSection,
  sectionKey: string,
): ReactNode {
  if (section.groups !== undefined) return renderTabbedGroupsSection(rc, section, sectionKey);
  const { Card } = rc.model.engine.state.primitives;
  const { sectionActionsEl } = rc;
  // No section title here — the Tab strip right above
  // already names this panel, so a repeated Card title would just
  // duplicate it. The header row only exists to carry the section
  // description and actions, never the title text.
  const cardEl = (
    <Card
      key={sectionKey}
      options={{ framed: false }}
      {...((sectionActionsEl !== undefined || section.description !== undefined) && {
        slots: {
          ...(section.description !== undefined && {
            subtitle: narrowAwareDescription(section.description, section.descriptionNarrow),
          }),
          ...(sectionActionsEl !== undefined && { headerActions: sectionActionsEl }),
        },
      })}
      testId={`section-${sectionKey}`}
    >
      {renderFieldGrid(
        rc.model,
        section,
        section.fields,
        section.columns,
        `${sectionKey}-grid`,
        section.columnsDeclared === true,
      )}
    </Card>
  );
  return rc.wrapWizardStep(sectionKey, cardEl);
}

// Suppress the section header when it would just repeat the form
// title verbatim (typical for single-section actionForms), or the
// tab label right above it. Without a Tabs primitive the sections
// render stacked, and then the titles are what tells them apart.
function resolveSectionTitle<TValues extends FormValues, TCtx>(
  { model, sectionIndex }: SectionRenderContext<TValues, TCtx>,
  section: FieldsSection,
): string | undefined {
  const { titles } = model;
  const { state } = model.engine;
  const repeatsTabLabel =
    (state.isTabs && state.isStepped) || omitsFirstSectionTitle(model.engine.props, sectionIndex);
  if (titles.titleInSettingsHeader && sectionIndex === 0) return section.title ?? titles.formTitle;
  return section.title === titles.formTitle || repeatsTabLabel ? undefined : section.title;
}

function resolveSectionSubtitle<TValues extends FormValues, TCtx>(
  { model, sectionIndex }: SectionRenderContext<TValues, TCtx>,
  section: FieldsSection,
): ReactNode {
  const headerFallback = model.titles.titleInSettingsHeader && sectionIndex === 0;
  return (
    narrowAwareDescription(section.description, section.descriptionNarrow) ??
    (headerFallback ? model.titles.formSubtitle : undefined)
  );
}

function renderSectionFieldBody<TValues extends FormValues, TCtx>(
  model: SectionRenderContext<TValues, TCtx>["model"],
  section: FieldsSection,
  sectionKey: string,
): ReactNode {
  const { Section } = model.engine.state.primitives;
  if (section.groups === undefined) {
    return renderFieldGrid(
      model,
      section,
      section.fields,
      section.columns,
      `${sectionKey}-grid`,
      section.columnsDeclared === true,
    );
  }
  return section.groups.map((group, groupIndex) => (
    <Section
      key={group.title}
      title={group.title}
      titleStyle="label"
      {...(section.titleOnNarrow === false && { titleOnNarrow: false as const })}
      testId={`section-${sectionKey}-group-${groupIndex}`}
    >
      {renderFieldGrid(
        model,
        section,
        group.fields,
        group.columns,
        `${sectionKey}-group-${groupIndex}-grid`,
        group.columnsDeclared === true,
      )}
    </Section>
  ));
}

function firstSectionRequiredHint<TValues extends FormValues, TCtx>(
  model: SectionRenderContext<TValues, TCtx>["model"],
  sectionIndex: number,
): ReactNode {
  const showsHint =
    model.engine.sections.showsAllRequiredHint &&
    model.engine.state.insideDrawer &&
    sectionIndex === 0;
  return showsHint ? renderAllRequiredHint(model) : null;
}

function sectionHintProp(
  section: FieldsSection,
  sectionKey: string,
  hintBelow: boolean,
): Pick<SectionProps, "hint"> {
  if (!hintBelow || typeof section.description !== "string") return {};
  return {
    hint: {
      text: section.description,
      ...(section.descriptionNarrow !== undefined && { textNarrow: section.descriptionNarrow }),
      testId: `section-${sectionKey}-hint`,
    },
  };
}

// The disclosure carries the title, so the section inside drops it.
function inDisclosure<TValues extends FormValues, TCtx>(
  { model, sectionActionsEl: actions }: SectionRenderContext<TValues, TCtx>,
  section: FieldsSection,
  sectionKey: string,
  title: string | undefined,
  render: (title: string | undefined, actions: ReactNode) => ReactNode,
): ReactNode {
  const { Disclosure } = model.engine.state.primitives;
  if (section.collapsed !== true || Disclosure === undefined || title === undefined) {
    return render(title, actions);
  }
  const invalid = new Set(Object.keys(model.engine.form.snapshot.errors).map(rootFieldName));
  return (
    <Disclosure
      {...(section.fields.some((field) => invalid.has(field.field)) && { reveal: true as const })}
      key={sectionKey}
      title={title}
      {...(actions !== undefined && { actions })}
      testId={`section-${sectionKey}-disclosure`}
    >
      {render(undefined, undefined)}
    </Disclosure>
  );
}

function renderDefaultFieldsSection<TValues extends FormValues, TCtx>(
  rc: SectionRenderContext<TValues, TCtx>,
  section: FieldsSection,
  sectionKey: string,
): ReactNode {
  const { model, sectionIndex } = rc;
  const { Section } = model.engine.state.primitives;
  const anchorId = sectionNavAnchorId(model.titles.sectionNavItems, sectionIndex);
  const sectionTitle = resolveSectionTitle(rc, section);
  // Record pages print the hint under the data (muted, first sentence bold)
  // instead of between the label and the fields.
  const labelTitles = model.engine.props.recordSections?.labelTitles === true;
  const hintBelow = labelTitles && typeof section.description === "string";
  const sectionSubtitle = hintBelow ? undefined : resolveSectionSubtitle(rc, section);
  const sectionEl = inDisclosure(rc, section, sectionKey, sectionTitle, (title, actions) => (
    <Section
      key={sectionKey}
      {...(anchorId !== undefined && { id: anchorId })}
      {...(title !== undefined && { title })}
      {...(sectionSubtitle !== undefined && { subtitle: sectionSubtitle })}
      {...(model.titles.stepRail &&
        section.description !== undefined && { subtitleBelowLgOnly: true })}
      {...(section.icon !== undefined && { icon: section.icon })}
      {...(labelTitles && { titleStyle: "label" as const })}
      {...(section.titleOnNarrow === false && { titleOnNarrow: false as const })}
      {...sectionHintProp(section, sectionKey, hintBelow)}
      {...(actions !== undefined && { actions })}
      {...(model.footer.isSettingsList && { layout: "settings-list" as const })}
      testId={`section-${sectionKey}`}
    >
      {firstSectionRequiredHint(model, sectionIndex)}
      {renderSectionFieldBody(model, section, sectionKey)}
    </Section>
  ));
  return rc.wrapWizardStep(sectionKey, sectionEl);
}

function renderCardFieldsSection<TValues extends FormValues, TCtx>(
  rc: SectionRenderContext<TValues, TCtx>,
  section: FieldsSection,
  sectionKey: string,
): ReactNode {
  const { Card } = rc.model.engine.state.primitives;
  const subtitle = narrowAwareDescription(section.description, section.descriptionNarrow);
  const cardTitle = omitsFirstSectionTitle(rc.model.engine.props, rc.sectionIndex)
    ? undefined
    : section.title;
  const slots = (title: string | undefined, actions: ReactNode) => ({
    ...(title !== undefined && { title }),
    ...(subtitle !== undefined && { subtitle }),
    ...(actions !== undefined && { headerActions: actions }),
  });
  return rc.wrapWizardStep(
    sectionKey,
    inDisclosure(rc, section, sectionKey, cardTitle, (title, actions) => (
      <Card
        key={sectionKey}
        slots={slots(title, actions)}
        options={cardTitleOptions(section)}
        testId={`section-${sectionKey}`}
      >
        {renderSectionFieldBody(rc.model, section, sectionKey)}
      </Card>
    )),
  );
}

export function renderFieldsSection<TValues extends FormValues, TCtx>(
  rc: SectionRenderContext<TValues, TCtx>,
  section: FieldsSection,
): ReactNode {
  if (!section.visible) return null;
  // Title-less sections would otherwise collide on key/testId, so use the index
  // as a fallback.
  const sectionKey = section.title ?? `section-${rc.sectionIndex}`;
  // Tabs mode: the tab panel is the surface, so field sections render
  // as unframed padded panels; group cards inside stay framed.
  // Stays `Card`, not `Section` — Section always flattens to a
  // borderless divider when rendered inside this component's own
  // `<Form>` (InsideFormContext), even with `chromeless` set, so it
  // cannot stand in for the tabs-mode card here.
  if (rc.model.engine.props.recordSections?.cards === true) {
    return renderCardFieldsSection(rc, section, sectionKey);
  }
  return rc.model.engine.props.hideSectionTitles === true
    ? renderTabbedFieldsSection(rc, section, sectionKey)
    : renderDefaultFieldsSection(rc, section, sectionKey);
}
