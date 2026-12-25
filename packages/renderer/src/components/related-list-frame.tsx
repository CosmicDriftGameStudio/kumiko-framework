import type { ReactNode } from "react";
import type { EditRelatedListSectionViewModel, Translate } from "../headless/index.ts";
import { usePrimitives } from "../primitives.tsx";
import { cardTitleOptions } from "./card-title-options.ts";
import type { RelatedListSectionProps } from "./related-list-section.tsx";

// "{done} of {total}" leads the section's header actions.
function withHeaderProgress(
  actions: ReactNode,
  headerProgress: EditRelatedListSectionViewModel["headerProgress"],
  rows: readonly Readonly<Record<string, unknown>>[],
  translate: Translate,
  Text: ReturnType<typeof usePrimitives>["Text"],
): ReactNode {
  if (headerProgress === undefined || rows.length === 0) return actions;
  const done = rows.filter((row) => row[headerProgress.field] === headerProgress.equals).length;
  return (
    <>
      <Text variant="muted" testId="related-list-header-progress">
        {translate("kumiko.related-list.header-progress", { done, total: rows.length })}
      </Text>
      {actions}
    </>
  );
}

type RelatedListFrameProps = Pick<
  RelatedListSectionProps,
  | "section"
  | "parentId"
  | "hideTitle"
  | "labelTitle"
  | "omitTitle"
  | "anchorId"
  | "actions"
  | "embedded"
  | "framedCard"
> & {
  readonly rows: readonly Readonly<Record<string, unknown>>[];
  readonly translate: Translate;
  readonly bridges: ReactNode;
  readonly content: ReactNode;
  /** Rows the list reports, undefined until the first load; shown in the embedded title. */
  readonly shownCount: number | undefined;
  readonly padsFramedBody: boolean;
};

export function RelatedListFrame(props: RelatedListFrameProps): ReactNode {
  const { section, bridges, content, shownCount } = props;
  const { Card, FillContainer, Heading, Section, Text } = usePrimitives();
  const actions = withHeaderProgress(
    props.actions,
    section.headerProgress,
    props.rows,
    props.translate,
    Text,
  );
  const testId = section.testId ?? `related-list-${section.title}`;

  if (props.embedded === true) {
    const countSuffix = shownCount === undefined ? "" : ` · ${shownCount}`;
    return (
      <>
        {bridges}
        <Card
          key="embedded"
          options={{ framed: false, padded: false, headerPadding: "flush" }}
          slots={{
            // Without a header the rows continue the outer list, and a title would cut them off.
            ...(section.showHeader !== false && { title: `${section.title}${countSuffix}` }),
            ...(actions !== undefined && { headerActions: actions }),
          }}
          testId={section.testId ?? `related-list-${section.title}-${props.parentId}`}
        >
          {content}
        </Card>
      </>
    );
  }

  // A history reads as a feed on the page itself, never inside a card.
  if (section.display === "history") {
    const title = props.hideTitle === true || props.omitTitle === true ? undefined : section.title;
    return (
      <>
        {bridges}
        <FillContainer testId={testId} className="gap-1">
          {title !== undefined && <Heading variant="caption">{title}</Heading>}
          {section.description !== undefined && <Text variant="muted">{section.description}</Text>}
          {actions}
          {content}
        </FillContainer>
      </>
    );
  }

  if (props.framedCard === true) {
    return (
      <>
        {bridges}
        <Card
          key="framed"
          options={{ padded: props.padsFramedBody, ...cardTitleOptions(section) }}
          slots={{
            ...(props.omitTitle !== true && { title: section.title }),
            ...(section.description !== undefined && { subtitle: section.description }),
            ...(actions !== undefined && { headerActions: actions }),
          }}
          testId={testId}
        >
          {content}
        </Card>
      </>
    );
  }

  // hideTitle (tabs mode): the caller (render-edit.tsx) already wraps this component's own return
  // value in the same Card frame every other tab kind gets, so no card here or the two would nest.
  // `scrollBody` caps the table to the panel height; `FillContainer` is this section's link in the
  // fillHeight flex chain that Card's `options.fillHeight` continues. A platform primitive (not a
  // raw `<div>`) because `renderer` stays DOM-free.
  if (props.hideTitle) {
    return (
      <>
        {bridges}
        <FillContainer
          testId={section.testId ?? "related-list-card"}
          className="mx-6 my-3 overflow-hidden rounded-[9px] border border-border bg-card max-sm:mx-4 max-sm:rounded-none max-sm:border-0 max-sm:bg-transparent"
        >
          {content}
        </FillContainer>
      </>
    );
  }

  // Stacked (non-tabs) sections keep their own Section card and document-flow height since they
  // render a visible title and are not confined to a tab panel.
  return (
    <>
      {bridges}
      <Section
        {...(props.omitTitle !== true && { title: section.title })}
        {...(section.titleOnNarrow === false && { titleOnNarrow: false as const })}
        {...(props.labelTitle === true && { titleStyle: "label" as const })}
        {...(props.anchorId !== undefined && { id: props.anchorId })}
        {...(actions !== undefined && { actions })}
        testId={testId}
      >
        {content}
      </Section>
    </>
  );
}
