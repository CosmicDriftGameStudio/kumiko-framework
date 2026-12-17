import { type ReactNode, useState } from "react";
import { useTranslation } from "../i18n.tsx";
import type { PickedFile } from "../primitives.tsx";
import type { RenderInputArgs, SharedInputProps } from "./render-field-input-shared.ts";
import { stringValue } from "./render-field-values.ts";
import { countTextLines, decodeTextFile } from "./text-file-decode.ts";

type LoadedFile = { readonly name: string; readonly text: string };
type FailedFile = { readonly name: string; readonly reason: "not-utf8" | "unreadable" };

const FAILURE_MESSAGE_KEYS = {
  "not-utf8": "kumiko.field.file-input.not-utf8",
  unreadable: "kumiko.field.file-input.unreadable",
} as const satisfies Record<FailedFile["reason"], string>;

// The text lands in a form field and is sent as one write; a bigger file would freeze the tab first.
const MAX_TEXT_FILE_BYTES = 5 * 1024 * 1024;

export function TextFileInput({
  args,
  shared,
  accept,
}: {
  readonly args: RenderInputArgs;
  readonly shared: SharedInputProps;
  readonly accept: readonly string[];
}): ReactNode {
  const { field, Input, Banner, Text, onChange } = args;
  const t = useTranslation();
  const [loaded, setLoaded] = useState<LoadedFile | undefined>(undefined);
  const [failed, setFailed] = useState<FailedFile | undefined>(undefined);
  const isCsv = accept.some((entry) => /^\.?csv$|^text\/csv$/i.test(entry));
  const value = stringValue(field.value);

  async function onFilesPicked(files: readonly PickedFile[]): Promise<void> {
    const file = files[0];
    if (file === undefined) return;
    const refuse = (reason: FailedFile["reason"]): void => {
      setLoaded(undefined);
      setFailed({ name: file.name, reason });
    };
    if (file.size > MAX_TEXT_FILE_BYTES) return refuse("unreadable");
    let buffer: ArrayBuffer;
    try {
      buffer = await file.arrayBuffer();
    } catch {
      return refuse("unreadable");
    }
    const decoded = decodeTextFile(buffer);
    if (!decoded.ok) return refuse("not-utf8");
    setFailed(undefined);
    setLoaded({ name: file.name, text: decoded.text });
    onChange(decoded.text);
  }

  // Once the user edits the text it no longer is the file's content.
  const showsLoaded = loaded !== undefined && loaded.text === value;
  const rows = typeof field.multiline === "object" ? field.multiline.rows : undefined;
  return (
    <>
      <Input
        kind="file"
        id={`${shared.common.id}-file`}
        name={`${shared.common.name}-file`}
        value={null}
        onChange={() => {}}
        accept={accept}
        disabled={shared.common.disabled}
        acceptDrop
        pickLabel={t("kumiko.field.file-input.pick")}
        onFilesPicked={(files) => void onFilesPicked(files)}
        testId={`field-file-input-${field.field}`}
      />
      <Text variant="muted">{t("kumiko.field.file-input.drop")}</Text>
      {showsLoaded && (
        <Text testId={`field-file-input-summary-${field.field}`}>
          {t(isCsv ? "kumiko.field.file-input.summary-rows" : "kumiko.field.file-input.summary", {
            name: loaded.name,
            // A CSV's first line is the header, not a record.
            count: Math.max(0, countTextLines(loaded.text) - (isCsv ? 1 : 0)),
          })}
        </Text>
      )}
      {failed !== undefined && (
        <Banner variant="error" testId={`field-file-input-error-${field.field}`}>
          {t(FAILURE_MESSAGE_KEYS[failed.reason], { name: failed.name })}
        </Banner>
      )}
      <Input
        kind="textarea"
        {...shared.common}
        value={value}
        onChange={(v) => onChange(v)}
        {...(rows !== undefined && { rows })}
        {...shared.placeholderProp}
      />
    </>
  );
}
