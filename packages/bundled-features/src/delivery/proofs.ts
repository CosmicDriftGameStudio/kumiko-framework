import { requestContext } from "@cosmicdrift/kumiko-framework/api";
import {
  configuredPiiSubjectKms,
  encryptPiiValueForSubject,
  PII_ERASED_SENTINEL,
  type SubjectId,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  type DbConnection,
  deleteMany,
  insertOnConflictDoNothing,
} from "@cosmicdrift/kumiko-framework/db";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { decryptStoredPii } from "../shared/index.ts";
import { deliveryProofsTable } from "./tables.ts";

// Part of the ciphertext's AAD: a value cut from another field cannot be opened as a proof.
const PROOF_CONTENT_FIELD = "proofContent";
const FALLBACK_REQUEST_ID = "delivery-proof";

export const proofContentSchema = z.object({
  subject: z.string(),
  html: z.string().optional(),
  text: z.string().optional(),
});

export type ProofContent = z.infer<typeof proofContentSchema>;

export type StoreProofInput = {
  readonly tenantId: string;
  readonly deliveryAttemptId: string;
  readonly recipientId: string | null;
  readonly notificationType: string;
  readonly content: ProofContent;
  readonly keepUntil: Temporal.Instant;
};

// Same key choice as recipientAddress on the attempt event: the person's key, the tenant's without an account.
function subjectOfProof(tenantId: string, recipientId: string | null): SubjectId {
  return recipientId !== null && z.uuid().safeParse(recipientId).success
    ? { kind: "user", userId: recipientId }
    : { kind: "tenant", tenantId };
}

// Without a subject KMS the text stays plain JSON, as every other PII value of this app does.
export async function sealProofContent(
  content: ProofContent,
  scope: { readonly tenantId: string; readonly recipientId: string | null },
): Promise<string> {
  const plaintext = JSON.stringify(proofContentSchema.parse(content));
  const kms = configuredPiiSubjectKms();
  if (!kms) return plaintext;
  return encryptPiiValueForSubject(
    kms,
    subjectOfProof(scope.tenantId, scope.recipientId),
    plaintext,
    { requestId: requestContext.get()?.requestId ?? FALLBACK_REQUEST_ID },
    PROOF_CONTENT_FIELD,
  );
}

// Null once the person is forgotten (their key is gone) or the stored value is not a proof.
export async function openProofContent(stored: string): Promise<ProofContent | null> {
  const plaintext = await decryptStoredPii(stored, PROOF_CONTENT_FIELD, FALLBACK_REQUEST_ID);
  if (plaintext === PII_ERASED_SENTINEL) return null;
  let decoded: unknown;
  try {
    decoded = JSON.parse(plaintext);
  } catch {
    return null;
  }
  const parsed = proofContentSchema.safeParse(decoded);
  return parsed.success ? parsed.data : null;
}

// The unique attempt id makes a retried send job a no-op instead of a second proof.
export async function storeProof(db: DbConnection, input: StoreProofInput): Promise<void> {
  const content = await sealProofContent(input.content, {
    tenantId: input.tenantId,
    recipientId: input.recipientId,
  });
  await insertOnConflictDoNothing(
    db,
    deliveryProofsTable,
    {
      tenantId: input.tenantId,
      deliveryAttemptId: input.deliveryAttemptId,
      recipientId: input.recipientId,
      notificationType: input.notificationType,
      content,
      keepUntil: input.keepUntil,
    },
    { conflictKeys: ["deliveryAttemptId"] },
  );
}

export function deleteExpiredProofs(db: DbConnection, now: Temporal.Instant): Promise<number> {
  return deleteMany(db, deliveryProofsTable, { keepUntil: { lt: now } });
}
