import type { ClientActionHandler } from "@cosmicdrift/kumiko-renderer";

// The browser's own print dialog prints the open page, and offers "save as PDF" itself.
export const printProofAction: ClientActionHandler = async () => {
  globalThis.print();
  return { ok: true };
};
