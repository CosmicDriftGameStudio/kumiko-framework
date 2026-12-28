import {
  useDispatcher,
  usePrimitives,
  useQuery,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { useEffect, useState } from "react";
import {
  TemplateRecordPreviewKeys as Keys,
  TemplateRecordPreviewQueries,
  type TemplateRecordsResult,
} from "../constants.ts";

const SEARCH_DEBOUNCE_MS = 250;

type RecordVariablesResult = { readonly variables: Readonly<Record<string, unknown>> };

export type TemplateRecordPickerProps = {
  readonly slug: string;
  readonly locale: string;
  readonly onPick: (values: Readonly<Record<string, unknown>>) => void;
};

function useDebouncedValue(value: string): string {
  const [debounced, setDebounced] = useState(value);
  // biome-ignore lint/plugin: timer: debounces the search text before the records query, no framework equivalent
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [value]);
  return debounced;
}

export function TemplateRecordPicker({ slug, onPick }: TemplateRecordPickerProps) {
  const t = useTranslation();
  const { Banner, Button, Input, Text } = usePrimitives();
  const dispatcher = useDispatcher();
  const [search, setSearch] = useState("");
  const [pickingId, setPickingId] = useState<string | null>(null);
  const [pickFailed, setPickFailed] = useState(false);
  const appliedSearch = useDebouncedValue(search.trim());
  const records = useQuery<TemplateRecordsResult>(TemplateRecordPreviewQueries.records, {
    slug,
    ...(appliedSearch.length > 0 && { search: appliedSearch }),
  });

  async function pick(recordId: string): Promise<void> {
    setPickFailed(false);
    setPickingId(recordId);
    const result = await dispatcher.query<RecordVariablesResult>(
      TemplateRecordPreviewQueries.recordVariables,
      { slug, recordId },
    );
    setPickingId(null);
    if (!result.isSuccess) {
      setPickFailed(true);
      return;
    }
    onPick(result.data.variables);
  }

  const data = records.data;
  if (data !== null && !data.mapped) {
    return <Text testId="template-record-picker-unmapped">{t(Keys.unmapped)}</Text>;
  }
  return (
    <div className="flex flex-col gap-2">
      <Input
        kind="text"
        id="template-record-picker-search"
        name="template-record-picker-search"
        testId="template-record-picker-search"
        value={search}
        onChange={setSearch}
        placeholder={t(Keys.searchLabel)}
      />
      {records.error !== null && <Banner variant="error">{t(Keys.loadFailed)}</Banner>}
      {pickFailed && <Banner variant="error">{t(Keys.previewFailed)}</Banner>}
      {data === null && records.error === null && <Text variant="muted">{t(Keys.loading)}</Text>}
      {data?.mapped && data.records.length === 0 && (
        <Text testId="template-record-picker-empty">{t(Keys.empty)}</Text>
      )}
      {data?.mapped &&
        data.records.map((record) => (
          <Button
            key={record.id}
            variant="link"
            testId={`template-record-picker-row-${record.id}`}
            disabled={pickingId !== null}
            loading={pickingId === record.id}
            onClick={() => pick(record.id)}
          >
            {record.label}
          </Button>
        ))}
    </div>
  );
}
