import * as z from "zod";

export const TEST_INVOICE_TEXT = [
  "Rechnung Nr. 2026-0042",
  "Musterlieferant GmbH, Hafenstraße 12, 20457 Hamburg",
  "Rechnungsdatum: 14.03.2026",
  "Beratungsleistung, 1 x 100,00 EUR netto",
  "Umsatzsteuer 19 %: 19,00 EUR",
  "Gesamtbetrag: 119,00 EUR",
].join("\n");

export const TEST_INVOICE_PROMPT =
  'Read the invoice. Answer with one JSON object and nothing else: {"supplier": string, "date": "YYYY-MM-DD", "total": number}. "total" is the gross amount to pay, written with a decimal point.';

const EXPECTED = { supplier: "musterlieferant gmbh", date: "2026-03-14", total: 119 } as const;

const answerSchema = z.object({
  supplier: z.string(),
  date: z.string(),
  total: z.union([z.number(), z.string()]),
});

function jsonObjectIn(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) return undefined;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

export function isTestInvoiceAnswer(text: string): boolean {
  const parsed = answerSchema.safeParse(jsonObjectIn(text));
  if (!parsed.success) return false;
  const { supplier, date, total } = parsed.data;
  return (
    supplier.trim().toLowerCase() === EXPECTED.supplier &&
    date.trim() === EXPECTED.date &&
    Number(String(total).replace(",", ".")) === EXPECTED.total
  );
}
