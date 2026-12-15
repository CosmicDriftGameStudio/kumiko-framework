import { saveBlobAsFile } from "./file-ref-download.ts";

// The BOM makes Excel read a UTF-8 CSV with umlauts correctly.
export function saveCsvTextAsFile(fileName: string, text: string): void {
  saveBlobAsFile(fileName, new Blob([text], { type: "text/csv;charset=utf-8" }), { bom: true });
}

// A text type gets the BOM too, so Excel does not read a UTF-8 CSV as Latin-1.
export function saveTextAsFile(fileName: string, mimeType: string, text: string): void {
  saveBlobAsFile(fileName, new Blob([text], { type: mimeType }), {
    bom: mimeType.startsWith("text/"),
  });
}
