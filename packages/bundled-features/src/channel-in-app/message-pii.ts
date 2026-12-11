import { requestContext } from "@cosmicdrift/kumiko-framework/api";
import {
  configuredPiiSubjectKms,
  decryptPiiValueForSubject,
  encryptPiiValueForSubject,
  type KmsContext,
  type SubjectId,
} from "@cosmicdrift/kumiko-framework/crypto";

export const IN_APP_RETENTION_MONTHS = 12;

export type InAppMessageTexts = {
  readonly title: string;
  readonly body: string | null;
  readonly data: string | null;
};

type TextColumn = keyof InAppMessageTexts;

function columnField(column: TextColumn): string {
  return `in_app_messages.${column}`;
}

function kmsContext(): KmsContext {
  return { requestId: requestContext.get()?.requestId ?? "channel-in-app" };
}

function userSubject(userId: string): SubjectId {
  return { kind: "user", userId };
}

// Without a wired KMS (local dev with allowPlaintextPii) texts stay plaintext, like every other PII field.
export async function encryptMessageTexts(
  userId: string,
  texts: InAppMessageTexts,
): Promise<InAppMessageTexts> {
  const kms = configuredPiiSubjectKms();
  if (!kms) return texts;
  const seal = (column: TextColumn, value: string) =>
    encryptPiiValueForSubject(kms, userSubject(userId), value, kmsContext(), columnField(column));
  return {
    title: await seal("title", texts.title),
    body: texts.body === null ? null : await seal("body", texts.body),
    data: texts.data === null ? null : await seal("data", texts.data),
  };
}

// Rows written before encryption pass through untouched.
export async function decryptStoredText(
  column: TextColumn,
  stored: unknown,
): Promise<string | null> {
  if (typeof stored !== "string") return null;
  const kms = configuredPiiSubjectKms();
  if (!kms) return stored;
  return decryptPiiValueForSubject(kms, stored, kmsContext(), columnField(column));
}
