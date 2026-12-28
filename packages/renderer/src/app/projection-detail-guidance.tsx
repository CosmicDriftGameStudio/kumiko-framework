import {
  evalFieldCondition,
  type RecordBannerSpec,
  type RecordProgressStep,
  type RowAction,
  type SelectOptionTone,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-types/kms-adapter-types";
import { Fragment, type ReactNode } from "react";
import { cardTitleOptions } from "../components/card-title-options.ts";
import { RenderEditActionButton } from "../components/render-edit-action-button.tsx";
import type { RenderEditAction } from "../components/render-edit-types.ts";
import { dueLabel } from "../headless/format/day-label.ts";
import { telHref } from "../headless/format/phone.ts";
import { computeStepListSectionViewModel } from "../headless/index.ts";
import { pluralKey } from "../headless/plural-key.ts";
import { shownText } from "../headless/shown-text.ts";
import type { BannerProps } from "../primitives.tsx";
import { serverNowMs } from "../server-clock.ts";
import { InsetContainer } from "./inset-container.tsx";
import {
  isRecordProgressArray,
  readBreadcrumbItems,
  readNotice,
  readSteps,
  readTone,
  serverText,
} from "./projection-detail-guidance-data.ts";
import type { DetailHeaderModel } from "./projection-detail-header.tsx";
import { isShownOnTab } from "./projection-detail-header-model.ts";
import type { ReferenceLinkResolver } from "./reference-link.ts";

type GuidanceActions = NonNullable<RecordBannerSpec["actions"]>;

export type DetailGuidanceModel = DetailHeaderModel & {
  /** The viewer's zone, for "today" and overdue days. */
  readonly timeZone: string;
  readonly activeSection?: { readonly id?: string } | undefined;
  readonly resolveReference: ReferenceLinkResolver;
  readonly buildItemActions: (
    actions: readonly RowAction[],
    item: Readonly<Record<string, unknown>>,
  ) => readonly RenderEditAction[] | undefined;
};

/** What the next-step box needs; the native record page has no more than this of a detail model. */
export type NextStepModel = Pick<
  DetailGuidanceModel,
  | "screen"
  | "record"
  | "locale"
  | "timeZone"
  | "effectiveTranslate"
  | "primitives"
  | "buildItemActions"
  | "setActionError"
>;

const BANNER_VARIANT: Record<SelectOptionTone, NonNullable<BannerProps["variant"]>> = {
  neutral: "info",
  accent: "primary",
  ok: "ok",
  warn: "warning",
  bad: "error",
  critical: "error",
};

const BANNER_ICON: Record<SelectOptionTone, NonNullable<BannerProps["icon"]>> = {
  neutral: "info",
  accent: "info",
  ok: "check-circle",
  warn: "alert-triangle",
  bad: "alert-triangle",
  critical: "alert-triangle",
};

// The app layer may not render DOM tags, so layout classes ride on FillContainer.
export function wrapLayout(
  primitives: NextStepModel["primitives"],
  className: string,
  node: ReactNode,
): ReactNode {
  const { FillContainer } = primitives;
  return <FillContainer className={className}>{node}</FillContainer>;
}

function wrapInset(
  primitives: DetailGuidanceModel["primitives"],
  className: string,
  node: ReactNode,
): ReactNode {
  return (
    <InsetContainer FillContainer={primitives.FillContainer} className={className}>
      {node}
    </InsetContainer>
  );
}

function renderActionButtons(
  model: NextStepModel,
  resolved: readonly RenderEditAction[],
  specs: GuidanceActions | undefined,
  /** false: the contact's text link, in body size and flush with the number above it. */
  compact = true,
): ReactNode {
  const { Button, Dialog, Grid } = model.primitives;
  const hiddenIconIds = hiddenIconIdsOf(specs);
  const button = (action: RenderEditAction, hideIcon = hiddenIconIds.has(action.id)): ReactNode => {
    return (
      <RenderEditActionButton
        key={action.id}
        action={action}
        {...(compact ? { size: "sm" as const } : { className: "text-base" })}
        hideIcon={hideIcon}
        reasonBelow
        Button={Button}
        Dialog={Dialog}
        onError={model.setActionError}
      />
    );
  };
  return (
    <Grid columns="auto">
      {resolved.map((action) => {
        const narrowLabel = specs?.find((spec) => spec.id === action.id)?.narrowLabel;
        if (narrowLabel === undefined) {
          return button(action);
        }
        // The viewport is a CSS matter in this layer: both labels render, one is hidden per breakpoint.
        return (
          <Fragment key={action.id}>
            {wrapLayout(model.primitives, "max-sm:hidden", button(action))}
            {wrapLayout(
              model.primitives,
              "sm:hidden",
              button(
                {
                  ...action,
                  id: `${action.id}-narrow`,
                  label: model.effectiveTranslate(narrowLabel),
                },
                hiddenIconIds.has(action.id),
              ),
            )}
          </Fragment>
        );
      })}
    </Grid>
  );
}

function hiddenIconIdsOf(actions: GuidanceActions | undefined): ReadonlySet<string> {
  return new Set((actions ?? []).filter((action) => action.hideIcon === true).map((a) => a.id));
}

function resolveItemActions(
  model: NextStepModel,
  actions: GuidanceActions | undefined,
  item: Readonly<Record<string, unknown>>,
): readonly RenderEditAction[] {
  if (actions === undefined || actions.length === 0) return [];
  return model.buildItemActions(actions, item) ?? [];
}

function renderItemActions(
  model: DetailGuidanceModel,
  actions: GuidanceActions | undefined,
  item: Readonly<Record<string, unknown>>,
): ReactNode {
  const resolved = resolveItemActions(model, actions, item);
  return resolved.length === 0 ? undefined : renderActionButtons(model, resolved, actions);
}

export function renderDetailBreadcrumb(model: DetailGuidanceModel): ReactNode {
  const spec = model.screen.breadcrumb;
  if (spec === undefined) return undefined;
  const raw = readBreadcrumbItems(model.record[spec.field]);
  if (raw.length === 0) return undefined;
  const items = raw.map((item) => {
    const link =
      item.entity !== undefined && item.id !== undefined
        ? model.resolveReference(item.entity, item.id)
        : undefined;
    const label = shownText(model.effectiveTranslate, item.label);
    return { label, ...(link !== undefined && { link }) };
  });
  const { RecordBreadcrumb } = model.primitives;
  const ariaLabel = model.effectiveTranslate("kumiko.detail.breadcrumb");
  const testId = "kumiko-screen-projection-detail-breadcrumb";
  return wrapLayout(
    model.primitives,
    "max-sm:hidden",
    <RecordBreadcrumb items={items} ariaLabel={ariaLabel} testId={testId} />,
  );
}

export function renderDetailSummary(model: DetailGuidanceModel): ReactNode {
  const spec = model.screen.summary;
  if (spec === undefined || !isShownOnTab(spec.showOnTabs, model.activeSection?.id)) {
    return undefined;
  }
  const text = filledText(model.record[spec.field]);
  if (text === undefined) return undefined;
  const narrowText =
    spec.narrowField === undefined ? undefined : filledText(model.record[spec.narrowField]);
  const toneRaw = spec.toneField !== undefined ? model.record[spec.toneField] : undefined;
  const tone = readTone(toneRaw);
  const { RecordSummary } = model.primitives;
  return (
    <RecordSummary
      text={text}
      {...(narrowText !== undefined && { narrowText })}
      {...(tone !== undefined && { tone })}
      {...(spec.icon !== undefined && { icon: spec.icon })}
      testId="kumiko-screen-projection-detail-summary"
    />
  );
}

function renderBanner(model: DetailGuidanceModel, className: string): ReactNode {
  const spec = model.screen.banner;
  if (spec === undefined) return undefined;
  const notice = readNotice(model.record[spec.field]);
  if (notice === undefined) return undefined;
  const { Banner } = model.primitives;
  const t = model.effectiveTranslate;
  const actions = renderItemActions(model, spec.actions, notice);
  return wrapInset(
    model.primitives,
    className,
    <Banner
      variant={BANNER_VARIANT[notice.tone ?? "neutral"]}
      {...(spec.iconless !== true && {
        icon: notice.busy === true ? "loader" : BANNER_ICON[notice.tone ?? "neutral"],
      })}
      {...(notice.busy === true && { busy: true })}
      title={serverText(t, notice.title, notice.i18nKey, notice.params)}
      {...(notice.narrowTitle !== undefined && { narrowTitle: shownText(t, notice.narrowTitle) })}
      {...(notice.narrowText !== undefined && { narrowText: shownText(t, notice.narrowText) })}
      {...(spec.layout !== "stacked" && { inline: true })}
      {...(actions !== undefined && { actions })}
      testId="kumiko-screen-projection-detail-banner"
    >
      {notice.text === undefined
        ? undefined
        : serverText(t, notice.text, notice.textI18nKey, notice.params)}
    </Banner>,
  );
}

function buildStepItem(
  model: DetailGuidanceModel,
  spec: NonNullable<DetailGuidanceModel["screen"]["steps"]>,
  step: ReturnType<typeof readSteps>[number],
) {
  const [mainAction, ...otherActions] = resolveItemActions(model, spec.actions, step);
  const shown = (text: string) => shownText(model.effectiveTranslate, text);
  return {
    id: step.id,
    title: serverText(model.effectiveTranslate, step.title, step.i18nKey, step.params),
    ...(step.narrowTitle !== undefined && { narrowTitle: shown(step.narrowTitle) }),
    ...(step.detail !== undefined && {
      detail: serverText(model.effectiveTranslate, step.detail, step.detailI18nKey, step.params),
    }),
    ...(step.narrowDetail !== undefined && { narrowDetail: shown(step.narrowDetail) }),
    ...(step.tone !== undefined && { tone: step.tone }),
    ...(step.done !== undefined && { done: step.done }),
    ...(step.why !== undefined && { reason: shown(step.why) }),
    ...(step.why !== undefined && step.whyOpen === true && { reasonOpen: true as const }),
    ...(step.why !== undefined &&
      step.whyTitle !== undefined && { reasonTitle: shown(step.whyTitle) }),
    ...(mainAction !== undefined && {
      actions: renderActionButtons(model, [mainAction], spec.actions),
    }),
    ...(otherActions.length > 0 && {
      moreActions: renderActionButtons(model, otherActions, spec.actions),
    }),
  };
}

function stepsCollapseProps(
  spec: NonNullable<DetailGuidanceModel["screen"]["steps"]>,
  t: DetailGuidanceModel["effectiveTranslate"],
) {
  return {
    ...(spec.moreActionsLabel !== undefined && { moreActionsLabel: t(spec.moreActionsLabel) }),
    ...(spec.narrowLimit !== undefined && {
      narrowLimit: spec.narrowLimit,
      moreLabel: (count: number) =>
        t(pluralKey(spec.narrowMoreLabel ?? "kumiko.detail.steps.more", count), { count }),
      lessLabel: t("kumiko.detail.steps.less"),
    }),
  };
}

// A step list with `placement` is drawn by renderDetailStepsInTab only, never in the header region.
function renderSteps(model: DetailGuidanceModel, inTab = false): ReactNode {
  const spec = model.screen.steps;
  if (spec === undefined) return undefined;
  if (spec.placement !== undefined && !inTab) return undefined;
  if (
    spec.visibleWhen !== undefined &&
    !evalFieldCondition(spec.visibleWhen, { ...model.record })
  ) {
    return undefined;
  }
  const { effectiveTranslate: t, record } = model;
  const steps = readSteps(record[spec.field]);
  const title = t(spec.title ?? "kumiko.detail.steps.title");
  const subtitle =
    spec.subtitleField === undefined ? undefined : filledText(record[spec.subtitleField]);
  const emptyLabel = t(spec.emptyLabel ?? "kumiko.detail.steps.empty");
  const items = steps.map((step) => buildStepItem(model, spec, step));
  const { RecordSteps } = model.primitives;
  return (
    <RecordSteps
      title={title}
      {...(subtitle !== undefined && { subtitle })}
      emptyLabel={emptyLabel}
      reasonLabel={t("kumiko.detail.steps.reason")}
      {...stepsCollapseProps(spec, t)}
      items={items}
      count={items.length}
      {...(inTab && { inTab: true as const })}
      testId="kumiko-screen-projection-detail-steps"
    />
  );
}

function renderDetailStepsInTab(model: DetailGuidanceModel): ReactNode {
  const tab = model.screen.steps?.placement?.tab;
  if (tab === undefined || model.activeSection?.id !== tab) return undefined;
  return renderSteps(model, true);
}

/** RenderEdit props that draw the step list declared with `placement: { tab }` at the end of that tab; none without a placement. */
export function detailStepsInTabProps(model: DetailGuidanceModel): {
  readonly belowSections?: () => ReactNode;
} {
  return model.screen.steps?.placement === undefined
    ? {}
    : { belowSections: () => renderDetailStepsInTab(model) };
}

function renderProgress(model: DetailGuidanceModel, stacked: boolean): ReactNode {
  const spec = model.screen.progress;
  if (spec === undefined) return undefined;
  const chains = model.record[spec.field];
  const { StepBar, Card, Text } = model.primitives;
  if (!isRecordProgressArray(chains) || chains.length === 0) {
    return undefined;
  }
  const t = model.effectiveTranslate;
  const labelOf = (step: RecordProgressStep): string =>
    serverText(t, step.label, step.i18nKey, step.params);
  const detailOf = (step: RecordProgressStep): string | undefined =>
    step.detail === undefined
      ? undefined
      : serverText(t, step.detail, step.detailI18nKey, step.params);
  const cards = chains.flatMap((chain, index) => {
    if (chain.steps.length === 0) return [];
    const currentIndex = Math.min(
      Math.max(Math.trunc(chain.currentIndex), 0),
      chain.steps.length - 1,
    );
    const current = chain.steps[currentIndex];
    const testId = `record-progress-${index}`;
    return [
      <Card
        key={testId}
        {...(stacked && { className: "lg:flex-1" })}
        slots={{
          title: shownText(t, chain.title),
          ...(stacked && {
            subtitle: t("kumiko.detail.progress.step-of", {
              current: currentIndex + 1,
              total: chain.steps.length,
            }),
          }),
        }}
        options={{ headerLayout: "inline" }}
        testId={testId}
      >
        <StepBar
          steps={chain.steps.map(labelOf)}
          currentIndex={currentIndex}
          doneSteps={chain.steps.map((step) => step.done)}
          narrowLayout="steps"
          {...(stacked && {
            orientation: "stacked" as const,
            subtitles: chain.steps.map(detailOf),
          })}
          compactLabel={t("kumiko.wizard.step-with-title", {
            current: currentIndex + 1,
            total: chain.steps.length,
            title: current === undefined ? "" : labelOf(current),
          })}
          testId={`${testId}-bar`}
        />
        {!stacked && current !== undefined && (
          <Text variant="muted" testId={`${testId}-up-next`}>
            {t("kumiko.wizard.up-next")}: {labelOf(current)}
            {detailOf(current) !== undefined ? ` · ${detailOf(current)}` : ""}
          </Text>
        )}
      </Card>,
    ];
  });
  return cards.length === 0 ? undefined : cards;
}

function filledText(value: unknown): string | undefined {
  if (typeof value === "number") return String(value);
  // Erased personal data counts as empty; the raw marker must never be read out as a value.
  return typeof value === "string" && value !== "" && value !== PII_ERASED_SENTINEL
    ? value
    : undefined;
}

function nextSide(model: NextStepModel, spec: NonNullable<NextStepModel["screen"]["nextStep"]>) {
  const headline = filledText(model.record[spec.field]);
  if (headline === undefined) return undefined;
  const t = model.effectiveTranslate;
  const due =
    spec.dueField === undefined
      ? undefined
      : dueLabel(model.record[spec.dueField], serverNowMs(), model.locale, model.timeZone, t);
  const note = spec.noteField === undefined ? undefined : filledText(model.record[spec.noteField]);
  return {
    title: t("kumiko.detail.next.title"),
    headline,
    ...(due !== undefined && { due }),
    ...(note !== undefined && { note }),
  };
}

function contactSide(
  model: NextStepModel,
  contact: NonNullable<NextStepModel["screen"]["nextStep"]>["contact"],
) {
  if (contact === undefined) return undefined;
  const title = contact.fields.flatMap((field) => filledText(model.record[field]) ?? []).join(", ");
  const phone =
    contact.phoneField === undefined ? undefined : filledText(model.record[contact.phoneField]);
  const specs = contact.action === undefined ? undefined : [contact.action];
  const links = resolveItemActions(model, specs, model.record).map((resolved) => ({
    ...resolved,
    display: "link" as const,
  }));
  const action = links.length === 0 ? undefined : renderActionButtons(model, links, specs, false);
  if (title === "" && phone === undefined && action === undefined) return undefined;
  return {
    ...(title !== "" && { title }),
    ...(phone !== undefined && { phone }),
    ...(action !== undefined && { action }),
  };
}

function PhoneLine({
  phone,
  primitives: { Link, Text },
}: {
  readonly phone: string;
  readonly primitives: NextStepModel["primitives"];
}): ReactNode {
  const href = telHref(phone);
  return href === undefined ? <Text>{phone}</Text> : <Link href={href}>{phone}</Link>;
}

export function renderNextStep(model: NextStepModel): ReactNode {
  const spec = model.screen.nextStep;
  if (spec === undefined) return undefined;
  const next = nextSide(model, spec);
  const contact = contactSide(model, spec.contact);
  if (next === undefined && contact === undefined) return undefined;
  const { RecordNextStep, FillContainer, Text } = model.primitives;
  const testId = "kumiko-screen-projection-detail-next-step";
  if (RecordNextStep !== undefined) {
    return (
      <RecordNextStep
        {...(next !== undefined && { next })}
        {...(contact !== undefined && { contact })}
        testId={testId}
      />
    );
  }
  return (
    <FillContainer testId={testId} className="gap-2 px-4 py-2">
      {next !== undefined && (
        <>
          <Text variant="muted">{next.title}</Text>
          <Text>
            {next.due === undefined ? next.headline : `${next.headline} · ${next.due.text}`}
          </Text>
          {next.note !== undefined && <Text>{next.note}</Text>}
        </>
      )}
      {contact?.title !== undefined && <Text variant="muted">{contact.title}</Text>}
      {contact?.phone !== undefined && (
        <PhoneLine phone={contact.phone} primitives={model.primitives} />
      )}
      {contact?.action}
    </FillContainer>
  );
}

const PROGRESS_INSET = "flex min-w-0 flex-col gap-4 py-2";

/** Next step, banner, progress and steps in reading order; blocks whose record field holds nothing drop out. */
export function renderDetailGuidance(model: DetailGuidanceModel, bannerClassName = ""): ReactNode {
  const { progress, steps } = model.screen;
  const beside = progress?.placement === "beside-steps" && steps !== undefined;
  const progressNode = renderProgress(model, beside);
  const progressInset =
    progress?.hideOnNarrow === true ? `${PROGRESS_INSET} max-sm:hidden` : PROGRESS_INSET;
  const lower = (
    <>
      {beside ? (
        wrapLayout(
          model.primitives,
          "grid grid-cols-1 items-stretch gap-4 lg:grid-cols-12",
          <>
            {wrapLayout(
              model.primitives,
              progressNode !== undefined ? "min-w-0 lg:col-span-8" : "min-w-0 lg:col-span-12",
              renderSteps(model),
            )}
            {progressNode !== undefined &&
              wrapInset(
                model.primitives,
                `${progressInset} lg:col-span-4 lg:flex lg:flex-col lg:pl-0`,
                progressNode,
              )}
          </>,
        )
      ) : (
        <>
          {progressNode !== undefined && wrapInset(model.primitives, progressInset, progressNode)}
          {renderSteps(model)}
        </>
      )}
    </>
  );
  return (
    <>
      {renderNextStep(model)}
      {renderBanner(model, bannerClassName)}
      {model.screen.metricsPlacement?.narrow === "before-steps"
        ? wrapLayout(model.primitives, "max-md:order-2", lower)
        : lower}
    </>
  );
}

/** Step lists declared `placement: "above-tabs"`, drawn as cards between the guidance and the tab strip. */
export function renderAboveTabsStepLists(model: DetailGuidanceModel): ReactNode {
  const { Card, StepList } = model.primitives;
  const cards = model.aboveTabsStepLists.flatMap((section, position) => {
    const view = computeStepListSectionViewModel(section, model.record, model.effectiveTranslate);
    if (view.items.length === 0) return [];
    const items = view.items.map((item, itemIndex) => ({ id: String(itemIndex), ...item }));
    return [
      <Card
        key={section.id ?? `above-tabs-step-list-${position}`}
        slots={{
          ...(view.title !== undefined && { title: view.title }),
          ...(view.subtitle !== undefined && { subtitle: view.subtitle }),
        }}
        options={cardTitleOptions(section)}
        testId="step-list-section"
      >
        <StepList items={items} testId="step-list" />
      </Card>,
    ];
  });
  return cards.length === 0 ? undefined : wrapInset(model.primitives, PROGRESS_INSET, cards);
}
