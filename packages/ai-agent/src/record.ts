// @runtime client
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";

// An empty id would become a dead `record:<entity>/` link.
export function isRecordWithUsableId(value: unknown): value is { readonly id: string } {
  return isRecordWithId(value) && value.id !== "";
}

export function isRecordWithId(value: unknown): value is { readonly id: string } {
  return (
    typeof value === "object" && value !== null && "id" in value && typeof value.id === "string"
  );
}

/** A write result may name the record it changed: `changedRecord: { entity, id, label? }`. */
export type ChangedRecord = {
  readonly entity: string;
  readonly id: string;
  readonly label?: string;
};

export function changedRecordOf(data: unknown): ChangedRecord | undefined {
  if (typeof data !== "object" || data === null || !("changedRecord" in data)) return undefined;
  const { changedRecord } = data;
  if (!isPlainObject(changedRecord)) return undefined;
  const { entity, id, label } = changedRecord;
  if (typeof entity !== "string" || entity === "" || typeof id !== "string" || id === "") {
    return undefined;
  }
  return { entity, id, ...(typeof label === "string" && label !== "" && { label }) };
}

/** The tool result the model and the card see is reduced to the record's detail; a changed record the write
 *  handler declared only exists in what the handler itself returned, so it is carried over. */
export function dataWithChangedRecord(
  data: unknown,
  written: { readonly isSuccess: boolean; readonly data?: unknown } | undefined,
): unknown {
  if (written === undefined || !written.isSuccess) return data;
  const changedRecord = changedRecordOf(written.data);
  if (changedRecord === undefined) return data;
  if (data === undefined || data === null) return { changedRecord };
  if (isPlainObject(data)) return { ...data, changedRecord };
  return { result: data, changedRecord };
}
