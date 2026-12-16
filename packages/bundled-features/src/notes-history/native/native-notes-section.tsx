import {
  formatWhen,
  useLocale,
  usePrimitives,
  useQuery,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import type { ReactNode } from "react";
import { NotesHistoryQueries } from "../web/constants.ts";
import { displayAuthorName, type NoteListResponse } from "../web/notes-section.tsx";

const NOTES_PAGE_LIMIT = 200;

export function NativeNotesSection({
  entityName,
  entityId,
}: {
  readonly entityName: string;
  readonly entityId: string | null;
}): ReactNode {
  const { Banner, Button, Grid, Text } = usePrimitives();
  const t = useTranslation();
  const locale = useLocale().locale();
  const notes = useQuery<NoteListResponse>(
    NotesHistoryQueries.noteList,
    {
      filters: [
        { field: "entityType", op: "eq", value: entityName },
        { field: "entityId", op: "eq", value: entityId },
      ],
      sort: "insertedAt",
      sortDirection: "desc",
      limit: NOTES_PAGE_LIMIT,
    },
    { enabled: entityId !== null, live: true, batch: true },
  );

  if (entityId === null) {
    return <Text testId="notes-section-empty">{t("notesHistory.section.empty")}</Text>;
  }
  if (notes.loading && notes.data === null) {
    return (
      <Banner variant="loading" testId="notes-section-loading">
        <Text>{t("notesHistory.section.loading")}</Text>
      </Banner>
    );
  }
  if (notes.error && notes.data === null) {
    return (
      <Banner
        variant="error"
        testId="notes-section-error"
        actions={
          <Button
            variant="secondary"
            onClick={() => void notes.refetch()}
            testId="notes-section-retry"
          >
            {t("kumiko.actions.retry")}
          </Button>
        }
      >
        <Text>{t(notes.error.i18nKey, notes.error.i18nParams)}</Text>
      </Banner>
    );
  }

  const rows = (notes.data?.rows ?? []).filter((n) => n.entityType === entityName);
  if (rows.length === 0) {
    return <Text testId="notes-section-empty">{t("notesHistory.section.empty")}</Text>;
  }

  return (
    <Grid columns={1} testId="notes-section">
      {rows.map((n) => (
        <Grid key={n.id} columns={1} testId={`notes-section-row-${n.id}`}>
          <Text testId={`notes-section-body-${n.id}`}>{n.body}</Text>
          <Text variant="small" testId={`notes-section-meta-${n.id}`}>
            {t("notesHistory.section.meta", {
              author: displayAuthorName(n.authorName, t("notesHistory.section.authorUnknown")),
              date: formatWhen(n.insertedAt, locale),
            })}
          </Text>
        </Grid>
      ))}
    </Grid>
  );
}
