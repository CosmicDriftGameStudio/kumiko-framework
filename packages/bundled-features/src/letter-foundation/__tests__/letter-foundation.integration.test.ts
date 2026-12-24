// Sending, preview, approval and the monthly limit of a letter, up to the moment it is approved.

import { describe, expect, test } from "bun:test";
import { seedConfigValues } from "@cosmicdrift/kumiko-framework/db";
import { ConfigHandlers, configValueEntity, configValuesTable } from "../../config/index.ts";
import { letterSimulator } from "../../letter-provider-inmemory/simulator.ts";
import { LetterHandlers, LetterI18n, LetterQueries } from "../constants.ts";
import type { SendLetterInput } from "../payloads.ts";
import {
  APPROVED,
  APPROVER,
  CLERK,
  LETTER_PRICE,
  LETTER_SIZE,
  LIMIT_KEY,
  letterStage,
  SEND,
  SYSTEM_ADMIN,
  WAITING,
} from "./letter-harness.ts";

const {
  approve,
  approvedLetter,
  fileProvider,
  letter,
  letterInput,
  letterRow,
  letterRows,
  outcome,
  pdfBytes,
  preview,
  refusal,
  seedDocument,
  send,
  setLimit,
  stack,
} = letterStage();

const documentOf = async (pages: number, size?: [number, number]) =>
  seedDocument(await pdfBytes(pages, size));

describe("sending", () => {
  test("creates a letter awaiting approval; the same key returns the same letter", async () => {
    const input = await letterInput();
    const { letterId, created } = await send(input);
    expect(created).toBe(true);
    expect(await send(input)).toEqual({ letterId, created: false });
    expect(await outcome(letterId)).toEqual(WAITING);
  });

  test("two parallel calls with the same key end in one letter and the same id", async () => {
    const input = await letterInput();
    const [first, second] = await Promise.all([send(input), send(input)]);
    expect(second.letterId).toBe(first.letterId);
    expect([first.created, second.created].sort()).toEqual([false, true]);
    expect(await letterRows({ idempotencyKey: input.idempotencyKey })).toHaveLength(1);
  });

  test.each<[string, Partial<SendLetterInput>, () => void, string]>([
    [
      "the written form",
      { formRequirement: "schriftform" },
      () => undefined,
      LetterI18n.schriftformRejected,
    ],
    [
      "a shipping mode outside the provider capabilities",
      { shippingMode: "rueckschein" },
      () => letterSimulator.setCapabilities({ shippingModes: ["standard"] }),
      LetterI18n.shippingModeUnsupported,
    ],
    [
      "a flat envelope at a provider without it",
      { envelope: "flat" },
      () => letterSimulator.setCapabilities({ envelopes: ["folded"] }),
      LetterI18n.envelopeUnsupported,
    ],
  ])("%s is refused with a readable reason", async (_what, overrides, arrange, reason) => {
    arrange();
    expect(await refusal(SEND, await letterInput(overrides), CLERK)).toBe(`422 ${reason}`);
  });

  test("the list filters by the source record", async () => {
    const source = { entityType: "statement", entityId: "statement-7" };
    const ofSource = [await letter({ source }), await letter({ source })];
    await letter();
    const filters = [
      { field: "sourceEntityType", op: "eq", value: source.entityType },
      { field: "sourceEntityId", op: "eq", value: source.entityId },
    ];
    const { rows } = await stack().http.queryOk<{ rows: readonly { id: string }[] }>(
      LetterQueries.list,
      { filters },
      APPROVER,
    );
    expect(rows.map((row) => row.id).sort()).toEqual(ofSource.sort());
  });
});

describe("the preview", () => {
  test("shows price, sheets, limit hint; a plain letter has no form risk", async () => {
    const letterId = await letter();
    expect(await preview(letterId)).toMatchObject({
      totalNet: { amount: LETTER_PRICE },
      sheetCount: 2,
      fitsLimit: false,
      hint: LetterI18n.limitHint,
    });
    expect(await letterRow(letterId)).toMatchObject({
      envelope: "folded",
      formRiskAcknowledged: false,
    });
  });

  test("says that the risk of the written form was acknowledged", async () => {
    const form = { formRequirement: "schriftform", formRiskAcknowledged: true } as const;
    const letterId = await letter(form);
    expect(await letterRow(letterId)).toMatchObject(form);
    expect(await preview(letterId)).toMatchObject(form);
  });

  test("leaves only a flat letter above the flat limit to the provider", async () => {
    const flat = await letter({ envelope: "flat" });
    const folded = await letter({ envelope: "folded" });
    expect((await letterRow(flat))?.["envelope"]).toBe("flat");
    expect((await preview(flat)).envelopeLeftToProvider).toBe(false);
    letterSimulator.setCapabilities({ maxFlatSheets: 1 });
    expect((await preview(flat)).envelopeLeftToProvider).toBe(true);
    expect((await preview(folded)).envelopeLeftToProvider).toBe(false);
  });
});

describe("approval", () => {
  test("needs the approver right", async () => {
    const letterId = await letter();
    const anonymous = await stack().http.raw("POST", "/api/write", {
      type: LetterHandlers.approve,
      payload: { letterId },
    });
    expect(anonymous.status).toBeGreaterThanOrEqual(400);
    expect(await refusal(LetterHandlers.approve, { letterId }, CLERK)).toMatch(/^403 /);
    expect(await outcome(letterId)).toEqual(WAITING);
  });

  test("stores price, sheet count and the document hash and submits nothing yet", async () => {
    await setLimit(100_000);
    const letterId = await approvedLetter();
    const row = await letterRow(letterId);
    expect({ ...row, quotedNet: Number(row?.["quotedNet"]) }).toMatchObject({
      pageCount: 3,
      sheetCount: 2,
      quotedNet: LETTER_PRICE,
      quotedNetCurrency: "EUR",
      priceSource: "simulated",
    });
    expect(String(row?.["documentSha256"])).toMatch(/^[0-9a-f]{64}$/);
    expect(await outcome(letterId)).toEqual(APPROVED);
  });

  test.each([
    ["duplex: each file starts on a new sheet, so the blank page counts", true, 4, 2],
    ["simplex adds no blank page", false, 3, 3],
  ])("two files, %s", async (_what, duplex, pageCount, sheetCount) => {
    await setLimit(100_000);
    const fileRefIds = [await documentOf(1), await documentOf(2)];
    const row = await letterRow(await approvedLetter({ fileRefIds, duplex }));
    expect(row).toMatchObject({ pageCount, sheetCount });
    expect(Number(row?.["quotedNet"])).toBe(85 + sheetCount * 12);
  });

  const maxOneSheet = () => letterSimulator.setCapabilities({ maxSheets: 1 });
  test.each<[string, () => Promise<Partial<SendLetterInput>>, string]>([
    ["no monthly limit", async () => ({}), LetterI18n.monthlyLimitNotCovered],
    [
      "too many sheets",
      async () => {
        maxOneSheet();
        return {};
      },
      LetterI18n.tooManySheets,
    ],
    [
      "a source with too many pages",
      async () => {
        maxOneSheet();
        return { fileRefIds: [await documentOf(5)] };
      },
      LetterI18n.tooManySheets,
    ],
    [
      "a document that is not A4",
      async () => ({ fileRefIds: [await documentOf(1, LETTER_SIZE)] }),
      LetterI18n.documentRejected,
    ],
    [
      "stored sizes over the limit, before any file is read",
      async () => {
        const half = new Uint8Array(Math.floor(10 * 1024 * 1024 * 0.6));
        const fileRefIds = [await seedDocument(half), await seedDocument(half)];
        // With the stored objects gone, a read would end as "document unreadable" instead.
        fileProvider.clear();
        return { fileRefIds };
      },
      LetterI18n.documentRejected,
    ],
    [
      "oversized parts, before a later part is read",
      async () => {
        const big = await pdfBytes(3);
        letterSimulator.setCapabilities({ maxBytes: big.length + 10 });
        // An unknown file leaves the stored sizes unknown; reading it would end as "unreadable".
        const unknownFile = crypto.randomUUID();
        return { fileRefIds: [await seedDocument(big), await seedDocument(big), unknownFile] };
      },
      LetterI18n.documentRejected,
    ],
  ])("is refused for %s and the letter keeps waiting", async (_what, arrange, reason) => {
    const letterId = await letter(await arrange());
    const refused = await refusal(LetterHandlers.approve, { letterId }, APPROVER);
    expect(refused).toBe(`422 ${reason}`);
    expect(await outcome(letterId)).toEqual(WAITING);
  });

  test("is an outbound agent write and the boot accepted it", () => {
    const handler = stack().registry.getWriteHandler(LetterHandlers.approve);
    expect(handler?.agent?.effect).toBe("outbound");
  });
});

describe("the monthly limit", () => {
  test("is used up by an approved letter before its handover, not for itself", async () => {
    await setLimit(150);
    const second = await letter();
    const first = await approvedLetter();
    expect(await preview(first)).toMatchObject({ usedCents: 0, fitsLimit: true });

    const refused = await refusal(LetterHandlers.approve, { letterId: second }, APPROVER);
    expect(refused).toBe(`422 ${LetterI18n.monthlyLimitNotCovered}`);
    expect(await outcome(second)).toEqual(WAITING);
    expect(await preview(second)).toMatchObject({ usedCents: LETTER_PRICE, fitsLimit: false });

    await setLimit(300);
    await approve(second);
    expect(await outcome(second)).toEqual(APPROVED);
  });

  test("a system row applies to a tenant without one; a tenant admin cannot write it", async () => {
    const seed = [{ key: LIMIT_KEY, value: 500 }];
    const { registry, db } = stack();
    await seedConfigValues(seed, configValuesTable, configValueEntity, registry, db);
    expect(await preview(await letter())).toMatchObject({ limitCents: 500, fitsLimit: true });

    const row = { key: LIMIT_KEY, value: 99999, scope: "tenant" };
    expect(await refusal(ConfigHandlers.set, row, CLERK)).toMatch(/^403 /);
  });

  test("a SystemAdmin sets the system row and a tenant row", async () => {
    const letterId = await letter();
    const setRow = (scope: "system" | "tenant", value: number) =>
      stack().http.writeOk(ConfigHandlers.set, { key: LIMIT_KEY, value, scope }, SYSTEM_ADMIN);

    await setRow("system", 700);
    expect((await preview(letterId)).limitCents).toBe(700);
    await setRow("tenant", 1200);
    expect((await preview(letterId)).limitCents).toBe(1200);
  });
});
