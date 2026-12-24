// A request from the document to the sealed PDF over HTTP: the signed-in handlers run as a tenant
// user, the link handlers as an anonymous caller in the default tenant.
import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import {
  createRecordingProvider,
  createTenantDb,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { PDFDocument } from "pdf-lib";
import { BOMB_DECODED_BYTES, objectStreamPdf } from "../../shared/__tests__/pdf-bomb-fixture.ts";
import {
  signatureRequestTable,
  signatureSignerTable,
  signerExecutor,
  ungatedRequestExecutor,
} from "../entity.ts";
import {
  SIGNATURE_SIGNER_STATUS,
  SignatureEvents,
  SignatureHandlers,
  SignatureInternalHandlers,
  SignatureJobs,
} from "../web/constants.ts";
import { makePng, toBase64 } from "./png-fixture.ts";
import {
  anonymously,
  linkHolder,
  pdfOf,
  printServiceForSuite,
  provider,
  signatureApp,
  signaturesOf,
} from "./signature-stage.ts";

const NON_WIN_ANSI_NAME = "Žofia Şahin 山田";
const INVALID_LINK = "422 invalid_or_expired_link";
const NOTHING_SIGNED = "422 signature_not_possible";

const printer = printServiceForSuite();
const recorder = createRecordingProvider();
const stack = setupTestStackForSuite(() => ({ ...signatureApp(), observability: recorder }));
const holder = linkHolder(stack);

type Signatures = ReturnType<typeof signaturesOf>;

/** Everybody has signed in person, the document is not sealed yet. */
async function allSigned() {
  const signatures = signaturesOf(stack);
  const { requestId, signerIds } = await signatures.request(["Ada"]);
  const [ada] = signerIds;
  expect(await signatures.signInPerson(ada)).toBe("200");
  expect(await signatures.storedRequest(requestId)).toMatchObject({ status: "all-signed" });
  return { signatures, requestId, ada, sweep: () => signatures.run(SignatureJobs.sweep) };
}

const systemDb = ({ user: { tenantId } }: Signatures) =>
  createTenantDb({
    db: stack.db,
    tenantId,
    mode: "system",
    reason: "test changes a deadline or a signer without the handler, so only the sweep reacts",
  });

describe("a request that everybody signs", () => {
  test("in person or by link ends as one PDF with a signature page", async () => {
    const signatures = signaturesOf(stack);
    const { requestId, signerIds } = await signatures.request(["Ada", NON_WIN_ANSI_NAME, "Grace"]);
    const [inPerson, linkOne, linkTwo] = signerIds;
    expect(await signatures.signInPerson(inPerson)).toBe("200");
    const token = await signatures.link(linkOne);
    const otherToken = await signatures.link(linkTwo);

    const opened = await anonymously(stack, SignatureHandlers.openByLink, { token });
    expect(await opened.json()).toMatchObject({
      isSuccess: true,
      data: { title: "Rental agreement", signerName: NON_WIN_ANSI_NAME },
    });
    expect(await holder.sign(token)).toBe("200");
    expect(await signatures.storedRequest(requestId)).toMatchObject({ status: "open" });
    expect(await holder.sign(otherToken)).toBe("200");
    expect(await signatures.storedRequest(requestId)).toMatchObject({ status: "all-signed" });

    await signatures.run(SignatureJobs.sweep);
    await signatures.run(SignatureJobs.sweep);
    const { completedFileId, documentSha256, status } = await signatures.storedRequest(requestId);
    expect(status).toBe("completed");
    expect(await signatures.events(SignatureEvents.completed)).toHaveLength(1);
    expect(printer.printed).toEqual([expect.stringContaining(documentSha256)]);
    expect(printer.printed).toEqual([expect.stringContaining(NON_WIN_ANSI_NAME)]);
    const sealed = await signatures.files({ id: completedFileId });
    expect(sealed).toMatchObject([{ entityType: "signatureRequest", entityId: requestId }]);
    const pdf = await PDFDocument.load(await provider.read(sealed[0]?.storageKey ?? ""));
    expect(pdf.getPageCount()).toBe(2);
  });

  test("reads the same after a rebuild", async () => {
    const signatures = signaturesOf(stack);
    const { signerIds } = await signatures.request(["Ada", "Grace"]);
    expect(await signatures.signInPerson(signerIds[0])).toBe("200");
    expect(await holder.sign(await signatures.link(signerIds[1]))).toBe("200");
    await signatures.run(SignatureJobs.sweep);

    const { tenantId } = signatures.user;
    const orderBy = { col: "id", direction: "asc" } as const;
    const stored = async () => {
      const requests = await selectMany(stack.db, signatureRequestTable, { tenantId });
      const signers = await selectMany(stack.db, signatureSignerTable, { tenantId }, { orderBy });
      // As text: `toEqual` does not see a difference between two Temporal values.
      return [...requests, ...signers].map((row) =>
        Object.entries(row).map(
          ([column, value]) =>
            `${column}: ${typeof value === "object" ? JSON.stringify(value) : value}`,
        ),
      );
    };
    const before = await stored();
    expect(before).toHaveLength(3);
    for (const entity of ["signature-request", "signature-signer"]) {
      const { db, registry } = stack;
      await rebuildProjection(`signature:projection:${entity}-entity`, { db, registry });
    }
    expect(await stored()).toEqual(before);
  });

  test("is sealed by a later sweep when the print service was down", async () => {
    const { requestId, signatures, sweep } = await allSigned();
    printer.refusal = 503;
    await sweep();
    expect(await signatures.storedRequest(requestId)).toMatchObject({ status: "all-signed" });
    expect(await signatures.events(SignatureEvents.completed)).toEqual([]);

    printer.refusal = undefined;
    await sweep();
    expect(await signatures.storedRequest(requestId)).toMatchObject({ status: "completed" });
    expect(await signatures.events(SignatureEvents.completed)).toHaveLength(1);
  });

  type Signed = Awaited<ReturnType<typeof allSigned>>;
  test.each<[string, (signed: Signed) => Promise<unknown>]>([
    [
      "signature-page-too-large",
      async () => {
        printer.refusal = 413;
      },
    ],
    [
      "document-changed",
      async ({ requestId, signatures }) => {
        const { documentFileId } = await signatures.storedRequest(requestId);
        const [document] = await signatures.files({ id: documentFileId });
        const changed = await pdfOf([300, 300], [300, 300]);
        await provider.write(document?.storageKey ?? "", changed, "application/pdf");
      },
    ],
    [
      "signature-image-missing",
      async ({ ada, signatures }) => {
        const { imageFileId } = await signatures.storedSigner(ada);
        expect(await signatures.deleteFile(imageFileId)).toMatchObject({ isSuccess: true });
      },
    ],
  ])("fails once with %s instead of being sealed", async (reason, breakIt) => {
    const signed = await allSigned();
    await breakIt(signed);
    await signed.sweep();
    await signed.sweep();
    const { requestId, signatures } = signed;
    expect(await signatures.storedRequest(requestId)).toMatchObject({ status: "failed" });
    expect(await signatures.events(SignatureEvents.failed)).toMatchObject([{ reason }]);
    expect(await signatures.events(SignatureEvents.completed)).toEqual([]);
    expect(printer.printed).toEqual([]);
  });

  test("is reconciled by the sweep once every signer has signed, not before", async () => {
    const signatures = signaturesOf(stack);
    const { requestId, signerIds } = await signatures.request(["Ada", "Bob"]);
    const { Signed: status } = SIGNATURE_SIGNER_STATUS;
    const signAndSweep = async (id: string) => {
      const signed = await signerExecutor.update(
        { id, changes: { status } },
        createSystemUser(signatures.user.tenantId),
        systemDb(signatures),
        { skipOptimisticLock: true },
      );
      expect(signed.isSuccess).toBe(true);
      recorder.reset();
      await signatures.run(SignatureJobs.sweep);
      return recorder
        .spansByName("kumiko.dispatcher.handler")
        .map(({ attributes }) => attributes["kumiko.handler"])
        .filter((handler) => handler === SignatureInternalHandlers.reconcile);
    };
    expect(await signAndSweep(signerIds[0])).toEqual([]);
    expect(await signatures.storedRequest(requestId)).toMatchObject({ status: "open" });
    expect(await signAndSweep(signerIds[1])).toHaveLength(1);
    // No signature images were stored, so the same sweep cannot seal the document.
    expect(await signatures.storedRequest(requestId)).toMatchObject({ status: "failed" });
  });
});

describe("a request that ends early", () => {
  async function openRequest() {
    const signatures = signaturesOf(stack);
    const { requestId, signerIds } = await signatures.request(["Ada", "Grace"]);
    const token = await signatures.link(signerIds[0]);
    expect(await holder.open(token)).toBe("200");
    return { signatures, requestId, grace: signerIds[1], token };
  }

  test("by a signer who declines, once; the other links die", async () => {
    const { grace, requestId, signatures, token } = await openRequest();
    const otherToken = await signatures.link(grace);
    expect(await holder.decline(token, "Not my document")).toBe("200");
    expect(await signatures.storedRequest(requestId)).toMatchObject({ status: "declined" });
    expect(await holder.open(otherToken)).toBe(INVALID_LINK);
    expect(await holder.decline(token)).toBe(INVALID_LINK);
    expect(await signatures.events(SignatureEvents.declined)).toHaveLength(1);
  });

  test("by being cancelled can be signed neither by link nor in person", async () => {
    const { grace, requestId, signatures, token } = await openRequest();
    expect(await signatures.outcome(SignatureHandlers.cancel, { requestId })).toBe("200");
    expect(await signatures.storedRequest(requestId)).toMatchObject({ status: "cancelled" });
    expect(await holder.open(token)).toBe(INVALID_LINK);
    expect(await signatures.signInPerson(grace)).toBe(NOTHING_SIGNED);
  });

  test("by its deadline expires in the sweep, once; its links die", async () => {
    const { requestId, signatures, token } = await openRequest();
    const expiresAt = Temporal.Now.instant().subtract({ hours: 1 });
    const moved = await ungatedRequestExecutor.update(
      { id: requestId, changes: { expiresAt } },
      createSystemUser(signatures.user.tenantId),
      systemDb(signatures),
      { skipOptimisticLock: true },
    );
    expect(moved.isSuccess).toBe(true);
    await signatures.run(SignatureJobs.sweep);
    await signatures.run(SignatureJobs.sweep);
    expect(await signatures.storedRequest(requestId)).toMatchObject({ status: "expired" });
    expect(await signatures.events(SignatureEvents.expired)).toHaveLength(1);
    expect(await holder.open(token)).toBe(INVALID_LINK);
  });
});

describe("what is refused", () => {
  test.each([
    ["an empty drawing", toBase64(makePng({ drawn: false }))],
    ["a file that is no PNG", toBase64(new TextEncoder().encode("this is not an image"))],
    ["text that is not base64", "%%%"],
  ])("%s as a signature, in person and by link", async (_label, image) => {
    const signatures = signaturesOf(stack);
    const { signerIds } = await signatures.request(["Ada"]);
    const [ada] = signerIds;
    const token = await signatures.link(ada);
    // The reason names the image, not the link: the signer can draw again.
    expect(await signatures.signInPerson(ada, image)).toBe("422 invalid_signature_image");
    expect(await holder.sign(token, image)).toBe("422 invalid_signature_image");
    expect(await signatures.storedSigner(ada)).toMatchObject({ status: "pending" });
  });

  // Its trailer points at an /Encrypt dictionary: pdf-lib does not load it.
  const ENCRYPTED_PDF = [
    "%PDF-1.4",
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 10 10] >>\nendobj",
    "4 0 obj\n<< /Filter /Standard /V 1 /R 2 >>\nendobj",
    "trailer\n<< /Root 1 0 R /Encrypt 4 0 R /Size 5 >>",
    "%%EOF",
  ].join("\n");
  const bomb = { decodedBytesPerStream: BOMB_DECODED_BYTES, streamCount: 1 };

  test.each([
    ["a text file", () => new TextEncoder().encode("plain text"), "text/plain"],
    ["an encrypted PDF", () => new TextEncoder().encode(ENCRYPTED_PDF), "application/pdf"],
    ["a PDF that decodes past the budget", () => objectStreamPdf(bomb), "application/pdf"],
  ])("%s as the document", async (_label, content, mimeType) => {
    const signatures = signaturesOf(stack);
    const documentFileId = await signatures.upload(content(), mimeType);
    const payload = await signatures.requestPayload({ documentFileId });
    const refused = await signatures.outcome(SignatureHandlers.request, payload);
    expect(refused).toBe("422 document_not_a_pdf");
    expect(await signatures.list()).toMatchObject({ rows: [] });
  });

  test("a request from a caller without a session", async () => {
    const { status } = await anonymously(stack, SignatureHandlers.request, {});
    expect(status).toBe(401);
  });
});
