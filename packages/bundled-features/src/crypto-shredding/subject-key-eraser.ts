import { configuredPiiSubjectKms } from "@cosmicdrift/kumiko-framework/crypto";
import { nullBlindIndexesForSubject } from "@cosmicdrift/kumiko-framework/db";
import { defineMspApply } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { purgeSearchDocumentsAfterConsumerTurn } from "@cosmicdrift/kumiko-framework/search";
import { subjectIdFromKey } from "@cosmicdrift/kumiko-types/kms-adapter-types";
import { subjectForgottenSchema } from "./handlers/forget-subject.write.ts";

// Runs after the forget's transaction committed, so a rolled-back forget never loses its key.
// Strict error mode: a KMS outage retries and then parks the consumer as dead instead of skipping.
// The handler already nulled the blind indexes and purged the search index, but every write on a
// row with a userOwned field recomputes its index while the key lives; repeating both after the
// erase closes that window.
export const eraseForgottenSubjectKey = defineMspApply(async (event, tx, ctx) => {
  const kms = configuredPiiSubjectKms();
  if (!kms) {
    throw new InternalError({
      message:
        "[crypto-shredding] subject-key-eraser has no KMS adapter configured — pass runProdApp({ kms }) / configurePiiSubjectKms(adapter) at boot.",
    });
  }
  // parse: events written before cleanupError was dropped still carry it; zod strips it.
  const payload = subjectForgottenSchema.parse(event.payload);
  await kms.eraseKey(subjectIdFromKey(payload.subjectKey), {
    requestId: `crypto-shredding:subject-key-eraser:${event.id}`,
    userId: payload.forgottenBy,
    eraseReason: payload.reason,
  });
  await nullBlindIndexesForSubject(tx, ctx.registry.features, payload.subjectKey);
  // The handler purged the index before the erase; a re-index in between (a write on a row of the
  // subject while the key lived) put plaintext back. Without a search adapter there is no index.
  if (ctx.searchAdapter) {
    await purgeSearchDocumentsAfterConsumerTurn(
      tx,
      ctx.registry.features,
      ctx.searchAdapter,
      payload.subjectKey,
      subjectIdFromKey(payload.subjectKey),
    );
  }
});
