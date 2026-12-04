import { formatReceivedAt } from "../consumer-protection/termination-mail.ts";

export const REVOKE_LINK_PARAGRAPH =
  /<p>[^<]*<a href="[^"]*zuruecknehmen[^"]*"[^>]*>[^<]*<\/a><\/p>/;
export const CONTRACT_END_ROW =
  /<tr[^>]*>(?:(?!<\/tr>)[\s\S])*Vertragsende:(?:(?!<\/tr>)[\s\S])*<\/tr>/;

// Strips what legitimately differs per request so receipts of different
// branches can be compared byte for byte. The revoke link and the contract end
// row are the intended differences: they only go to the entered address, and
// only for a match.
export function normalizedReceipt(
  html: string,
  receipt: { readonly requestId: string; readonly receivedAtIso: string },
  email: string,
): string {
  return html
    .replace(REVOKE_LINK_PARAGRAPH, "")
    .replace(CONTRACT_END_ROW, "")
    .replaceAll(receipt.requestId, "<REQUEST_ID>")
    .replaceAll(formatReceivedAt(receipt.receivedAtIso, "de"), "<RECEIVED_AT>")
    .replaceAll(email, "<EMAIL>");
}
