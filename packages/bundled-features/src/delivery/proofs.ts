import { requestContext } from "@cosmicdrift/kumiko-framework/api";
import {
  configuredPiiSubjectKms,
  encryptPiiValueForSubject,
  PII_ERASED_SENTINEL,
  type SubjectId,
} from "@cosmicdrift/kumiko-framework/crypto";
import { type DbConnection, deleteMany, upsertOnConflict } from "@cosmicdrift/kumiko-framework/db";
import type { Registry, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { type EnvelopeCipher, isStoredEnvelope } from "@cosmicdrift/kumiko-framework/secrets";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { decryptStoredPii } from "../shared/index.ts";
import { EMAIL_CHANNEL_NAME } from "./constants.ts";
import { catalogEntryOf, proofKeepDaysOf } from "./notification-catalog.ts";
import { deliveryProofsTable } from "./tables.ts";

// Part of the ciphertext's AAD: a value cut from another field cannot be opened as a proof.
const PROOF_CONTENT_FIELD = "proofContent";
const FALLBACK_REQUEST_ID = "delivery-proof";

export const proofContentSchema = z.object({
  subject: z.string(),
  // The address the mail really went to; sealed with the text so it goes with the account.
  address: z.string(),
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

const PROOF_SEAL_PURPOSE = "delivery.proof";

const sealedProofSchema = z.object({
  purpose: z.literal(PROOF_SEAL_PURPOSE),
  tenantId: z.string(),
  content: proofContentSchema,
});

type ProofScope = { readonly tenantId: string; readonly recipientId: string | null };

// With a subject KMS the text lives under the person's key (gone with "forget person"). Without one it
// is sealed under the app master key, never stored as plain JSON; the tenant is bound inside the
// authenticated plaintext because the env key provider ignores the encrypt scope.
export async function sealProofContent(
  content: ProofContent,
  scope: ProofScope,
  cipher: EnvelopeCipher | undefined,
): Promise<string> {
  const parsed = proofContentSchema.parse(content);
  const kms = configuredPiiSubjectKms();
  if (kms) {
    return encryptPiiValueForSubject(
      kms,
      subjectOfProof(scope.tenantId, scope.recipientId),
      JSON.stringify(parsed),
      { requestId: requestContext.get()?.requestId ?? FALLBACK_REQUEST_ID },
      PROOF_CONTENT_FIELD,
    );
  }
  if (!cipher) {
    throw new InternalError({
      message:
        "delivery proof: no subject KMS and no master key (configEncryption); the mail text is never stored unencrypted",
    });
  }
  return cipher.encrypt(
    JSON.stringify({ purpose: PROOF_SEAL_PURPOSE, tenantId: scope.tenantId, content: parsed }),
    { tenantId: scope.tenantId as TenantId },
  );
}

function parseJsonContent(plaintext: string): ProofContent | null {
  let decoded: unknown;
  try {
    decoded = JSON.parse(plaintext);
  } catch {
    return null;
  }
  const parsed = proofContentSchema.safeParse(decoded);
  return parsed.success ? parsed.data : null;
}

// The cipher stores its envelope as a JSON string; the subject-KMS format is not JSON.
function isEnvelopeString(stored: string): boolean {
  try {
    return isStoredEnvelope(JSON.parse(stored));
  } catch {
    return false;
  }
}

// Null once the person is forgotten (their key is gone), when this caller has no master key for an
// app-key-sealed value, or when the stored value is not a proof of this tenant.
export async function openProofContent(
  stored: string,
  scope: { readonly tenantId: string },
  cipher: EnvelopeCipher | undefined,
): Promise<ProofContent | null> {
  if (isEnvelopeString(stored)) {
    if (!cipher) return null;
    let plaintext: string;
    try {
      plaintext = await cipher.decrypt(stored, { tenantId: scope.tenantId as TenantId });
    } catch {
      return null;
    }
    let decoded: unknown;
    try {
      decoded = JSON.parse(plaintext);
    } catch {
      return null;
    }
    const sealed = sealedProofSchema.safeParse(decoded);
    return sealed.success && sealed.data.tenantId === scope.tenantId ? sealed.data.content : null;
  }
  const plaintext = await decryptStoredPii(stored, PROOF_CONTENT_FIELD, FALLBACK_REQUEST_ID);
  if (plaintext === PII_ERASED_SENTINEL) return null;
  return parseJsonContent(plaintext);
}

// One proof per attempt: a retry renders anew, so the latest try replaces text and keep date.
export async function storeProof(
  db: DbConnection,
  input: StoreProofInput,
  cipher: EnvelopeCipher | undefined,
): Promise<void> {
  const content = await sealProofContent(
    input.content,
    { tenantId: input.tenantId, recipientId: input.recipientId },
    cipher,
  );
  await upsertOnConflict(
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
    { conflictKeys: ["deliveryAttemptId"], update: { content, keepUntil: input.keepUntil } },
  );
}

export function deleteExpiredProofs(db: DbConnection, now: Temporal.Instant): Promise<number> {
  return deleteMany(db, deliveryProofsTable, { keepUntil: { lt: now } });
}

export type SealMailProofInput = {
  readonly registry: Registry;
  readonly channelName: string;
  readonly notificationType: string;
  readonly tenantId: string;
  readonly deliveryAttemptId: string;
  readonly recipientId: string | null;
  readonly address: string;
  readonly rendered: { readonly subject: string; readonly html?: string; readonly text?: string };
  readonly now: () => Temporal.Instant;
};

// The one place that seals the text of a mail before it leaves, for the queued and the direct send.
// A no-op for anything that is not a mail of a catalog entry with a proof. Throws when the text
// cannot be stored: callers treat that like a failed send, so the mail never leaves unproven.
export async function sealMailProof(
  db: DbConnection,
  input: SealMailProofInput,
  cipher: EnvelopeCipher | undefined,
): Promise<void> {
  if (input.channelName !== EMAIL_CHANNEL_NAME) return;
  const entry = catalogEntryOf(input.registry, input.notificationType);
  const keepDays = entry === undefined ? undefined : proofKeepDaysOf(entry);
  if (keepDays === undefined) return;
  await storeProof(
    db,
    {
      tenantId: input.tenantId,
      deliveryAttemptId: input.deliveryAttemptId,
      recipientId: input.recipientId,
      notificationType: input.notificationType,
      content: {
        subject: input.rendered.subject,
        address: input.address,
        html: input.rendered.html,
        ...(input.rendered.text !== undefined && { text: input.rendered.text }),
      },
      keepUntil: input.now().add({ hours: keepDays * 24 }),
    },
    cipher,
  );
}
