// Tools that read an attachment's bytes take its id, but the model only knows the `attachment:N` label.

import type { ToolDispatcher } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { isAttachmentLabel } from "./attachments.ts";

const ATTACHMENT_FIELD = "attachment";

function withIdForLabel(payload: unknown, idByLabel: ReadonlyMap<string, string>): unknown {
  if (!isPlainObject(payload)) return payload;
  const value = payload[ATTACHMENT_FIELD];
  if (!isAttachmentLabel(value)) return payload;
  const id = idByLabel.get(value);
  // An unknown label stays as it is: the handler answers not-found for anything that is no id.
  return id === undefined ? payload : { ...payload, [ATTACHMENT_FIELD]: id };
}

export function withAttachmentIdLabels(
  inner: ToolDispatcher,
  idByLabel: ReadonlyMap<string, string>,
  qns: readonly string[],
): ToolDispatcher {
  const labelled = new Set(qns);
  if (labelled.size === 0) return inner;
  return {
    query: (type, payload, user) =>
      inner.query(type, labelled.has(type) ? withIdForLabel(payload, idByLabel) : payload, user),
    write: (type, payload, user, requestId) =>
      inner.write(
        type,
        labelled.has(type) ? withIdForLabel(payload, idByLabel) : payload,
        user,
        requestId,
      ),
  };
}
