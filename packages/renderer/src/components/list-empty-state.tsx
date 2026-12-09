import type { NavIconKey } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useState } from "react";
import { type ErrorNotice, ErrorReference } from "../app/error-reference.tsx";
import { useQuery } from "../hooks/use-query.ts";
import { usePrimitives } from "../primitives.tsx";
import { RenderEditActionButton } from "./render-edit-action-button.tsx";
import type { RenderEditAction } from "./render-edit-types.ts";

export type ListEmptyStateContent = {
  readonly title: string;
  readonly description?: string;
  readonly tip?: string;
  readonly icon?: NavIconKey;
  readonly action?: RenderEditAction;
};

export type NamedFilterEmptyContent = {
  readonly title: string;
  readonly description?: string;
  /** The description needs params from a query; it renders only once the query returned an object. */
  readonly describedByQuery?: {
    readonly query: string;
    readonly describe: (params: Readonly<Record<string, unknown>>) => string;
  };
  /** Absent while only the screen default applies: removing it would bring it straight back. */
  readonly onReset?: () => void;
};

function isParamsRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function QueryDescription({
  query,
  describe,
}: {
  readonly query: string;
  readonly describe: (params: Readonly<Record<string, unknown>>) => string;
}): ReactNode {
  const { Text } = usePrimitives();
  const result = useQuery<unknown>(query, {});
  if (!isParamsRecord(result.data)) return null;
  return <Text variant="small">{describe(result.data)}</Text>;
}

function NamedFilterEmptyText({
  content,
}: {
  readonly content: NamedFilterEmptyContent;
}): ReactNode {
  const { Text } = usePrimitives();
  const { description, describedByQuery } = content;
  return (
    <>
      <Text>{content.title}</Text>
      {description !== undefined && <Text variant="small">{description}</Text>}
      {describedByQuery !== undefined && (
        <QueryDescription query={describedByQuery.query} describe={describedByQuery.describe} />
      )}
    </>
  );
}

export function ListEmptyStateBody({
  content,
  narrowed,
  namedFilterEmpty,
  defaultFilterActive = false,
  onShowAll,
  createButton,
  translate,
}: {
  readonly content: ListEmptyStateContent | undefined;
  /** A search term or changed filter produced the empty result, so "create the first one" would mislead. */
  readonly narrowed: boolean;
  /** The active named filter has its own empty sentence; shown instead of the generic "no matches" text. */
  readonly namedFilterEmpty?: NamedFilterEmptyContent | undefined;
  /** A default filter is on and nothing else narrows: rows may exist outside it. */
  readonly defaultFilterActive?: boolean;
  readonly onShowAll?: () => void;
  readonly createButton: ReactNode;
  readonly translate: (key: string) => string;
}): ReactNode {
  const { Text, Button, Dialog, Banner } = usePrimitives();
  const [actionError, setActionError] = useState<ErrorNotice | null>(null);
  if (narrowed && namedFilterEmpty !== undefined) {
    return (
      <>
        <NamedFilterEmptyText content={namedFilterEmpty} />
        {namedFilterEmpty.onReset !== undefined && (
          <Button
            variant="secondary"
            onClick={namedFilterEmpty.onReset}
            testId="render-list-empty-reset-filter"
          >
            {translate("kumiko.list.empty.resetFilter")}
          </Button>
        )}
      </>
    );
  }
  if (narrowed) return <Text>{translate("kumiko.list.empty.filtered")}</Text>;
  if (defaultFilterActive) {
    return (
      <>
        <Text>{translate("kumiko.list.empty.defaultFiltered")}</Text>
        {onShowAll !== undefined && (
          <Button variant="secondary" onClick={onShowAll} testId="render-list-empty-show-all">
            {translate("kumiko.list.empty.showAll")}
          </Button>
        )}
      </>
    );
  }
  const description =
    content === undefined ? translate("kumiko.list.empty.hint") : content.description;
  return (
    <>
      <Text>{content?.title ?? translate("kumiko.list.empty.title")}</Text>
      {description !== undefined && <Text variant="small">{description}</Text>}
      {content?.tip !== undefined && (
        <Banner
          variant="hint"
          density="compact"
          {...(content.icon !== undefined && { icon: content.icon })}
          testId="render-list-empty-tip"
        >
          {content.tip}
        </Banner>
      )}
      {content?.action !== undefined && (
        <RenderEditActionButton
          action={content.action}
          Button={Button}
          Dialog={Dialog}
          onError={setActionError}
        />
      )}
      {actionError !== null && (
        <Banner variant="error" testId="render-list-empty-state-action-error">
          {actionError.message}
          <ErrorReference requestId={actionError.requestId} />
        </Banner>
      )}
      {createButton}
    </>
  );
}
