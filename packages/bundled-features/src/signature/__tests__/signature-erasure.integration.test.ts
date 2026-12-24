// The personal data of signers: export and erasure for a signer with an account, erasure by the
// tenant and after the retention for one without.
import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { UserDataHookCtx } from "@cosmicdrift/kumiko-framework/engine";
import {
  colleagueOf,
  createTenantDb,
  outcomeOf,
  setupTestStackForSuite,
  storedEvents,
} from "@cosmicdrift/kumiko-testing/helpers";
import { storedAccount } from "../../__tests__/account-stage.ts";
import { signatureSignerTable } from "../entity.ts";
import { signatureDeleteHook, signatureExportHook } from "../user-data.ts";
import {
  SIGNATURE_SIGNER_ENTITY,
  SignatureEvents,
  SignatureHandlers,
  SignatureJobs,
} from "../web/constants.ts";
import { printServiceForSuite, provider, signatureApp, signaturesOf } from "./signature-stage.ts";

const printer = printServiceForSuite();
const stack = setupTestStackForSuite(() => signatureApp());

const ANONYMIZED = {
  name: "anonymized",
  email: null,
  imageFileId: null,
  signedFromIp: null,
  status: "signed",
};

/** Ada has an account and has signed, Grace has not yet. */
async function signedByAda() {
  const signatures = signaturesOf(stack);
  const { tenantId } = signatures.user;
  const account = await storedAccount(stack, { tenants: [tenantId] });
  const { requestId, signerIds } = await signatures.request(["Ada", "Grace"], {
    signers: [
      { name: "Ada", email: account.email.toUpperCase() },
      { name: "Grace", email: "grace@example.test" },
    ],
  });
  const [ada, grace] = signerIds;
  expect(await signatures.signInPerson(ada)).toBe("200");
  const { imageFileId } = await signatures.storedSigner(ada);
  expect(await signatures.files({ id: imageFileId })).toHaveLength(1);
  const hookCtx: UserDataHookCtx = {
    db: createTenantDb({ db: stack.db, tenantId, mode: "tenant" }),
    registry: stack.registry,
    tenantId,
    userId: account.id,
    buildStorageProvider: async () => provider,
  };
  return {
    ...signatures,
    requestId,
    ada,
    grace,
    hookCtx,
    status: async () => (await signatures.storedRequest(requestId)).status,
    adasImage: () => signatures.files({ id: imageFileId }),
    adasRow: () => selectMany(stack.db, signatureSignerTable, { id: ada }),
  };
}

describe("a signer with an account", () => {
  test("exports only the own signatures, found by email in any case", async () => {
    const { hookCtx, requestId } = await signedByAda();
    const exported = await signatureExportHook(hookCtx);
    expect(exported?.entity).toBe(SIGNATURE_SIGNER_ENTITY);
    expect(exported?.rows).toMatchObject([{ requestId, name: "Ada" }]);
    expect(exported?.rows).toHaveLength(1);
  });

  test("is anonymized with the image; the signature and the others stay", async () => {
    const { ada, adasImage, grace, hookCtx, storedSigner } = await signedByAda();
    await signatureDeleteHook(hookCtx, "anonymize");
    expect(await storedSigner(ada)).toMatchObject(ANONYMIZED);
    expect(await adasImage()).toEqual([]);
    expect(await storedSigner(grace)).toMatchObject({ name: "Grace" });
  });

  test("is deleted, which cancels the open request", async () => {
    const { adasRow, grace, hookCtx, status, storedSigner } = await signedByAda();
    expect(await status()).toBe("open");
    await signatureDeleteHook(hookCtx, "delete");
    expect(await adasRow()).toEqual([]);
    expect(await storedSigner(grace)).toMatchObject({ name: "Grace" });
    expect(await status()).toBe("cancelled");
  });

  test("is deleted after the last signature, before the document is sealed", async () => {
    const { events, grace, hookCtx, run, signInPerson, status } = await signedByAda();
    expect(await signInPerson(grace)).toBe("200");
    expect(await status()).toBe("all-signed");
    await signatureDeleteHook(hookCtx, "delete");
    await run(SignatureJobs.sweep);
    expect(await status()).toBe("cancelled");
    expect(await events(SignatureEvents.completed)).toEqual([]);
    expect(printer.printed).toEqual([]);
  });

  test("is anonymized while the document is printed: no sealed PDF stays behind", async () => {
    const { events, files, grace, hookCtx, run, signInPerson, status } = await signedByAda();
    expect(await signInPerson(grace)).toBe("200");
    printer.whilePrinting = () => signatureDeleteHook(hookCtx, "anonymize");
    await run(SignatureJobs.sweep);
    expect(printer.printed).toHaveLength(1);
    expect(await status()).toBe("cancelled");
    expect(await events(SignatureEvents.completed)).toEqual([]);
    expect(await files({ entityType: "signatureRequest" })).toEqual([]);
    expect(await files({ mimeType: "application/pdf" })).toHaveLength(1);
  });
});

describe("a signer without an account", () => {
  test("is anonymized once by the retention when the request has ended unfinished", async () => {
    const cancelled = await signedByAda();
    const { ada, adasImage, grace, outcome, requestId, run, status, storedSigner } = cancelled;
    expect(await outcome(SignatureHandlers.cancel, { requestId })).toBe("200");
    const open = await cancelled.request(["Linus"]);

    await run(SignatureJobs.eraseUnfinishedSigners);
    expect(await storedSigner(ada)).toMatchObject(ANONYMIZED);
    expect(await adasImage()).toEqual([]);
    expect(await storedSigner(grace)).toMatchObject({ name: "anonymized" });
    expect(await storedSigner(open.signerIds[0])).toMatchObject({ name: "Linus" });
    expect(await status()).toBe("cancelled");

    const { tenantId } = cancelled.user;
    const events = await storedEvents(stack.db, { tenantId });
    await run(SignatureJobs.eraseUnfinishedSigners);
    expect(await storedEvents(stack.db, { tenantId })).toHaveLength(events.length);
  });

  test("is forgotten by an admin with row, image and open request, not by a member", async () => {
    const forgotten = await signedByAda();
    const { ada: signerId, adasImage, adasRow, grace, outcome, status, storedSigner } = forgotten;
    const { forgetSigner } = SignatureHandlers;
    const member = { ...colleagueOf(forgotten.user, ["TenantMember"]), claims: { team: "team-a" } };
    const refused = await stack.http.write(forgetSigner, { signerId }, member);
    expect(await outcomeOf(refused)).toBe("403 access_denied");
    expect(await storedSigner(signerId)).toMatchObject({ name: "Ada" });

    expect(await outcome(forgetSigner, { signerId })).toBe("200");
    expect(await adasRow()).toEqual([]);
    expect(await adasImage()).toEqual([]);
    expect(await status()).toBe("cancelled");
    expect(await storedSigner(grace)).toMatchObject({ name: "Grace" });
  });
});
