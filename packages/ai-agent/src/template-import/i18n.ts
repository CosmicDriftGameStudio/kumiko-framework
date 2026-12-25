// @runtime client

import { TemplateImportErrorKeys as Keys } from "./constants.ts";

type LocalizedString = { readonly de: string; readonly en: string; readonly es: string };

export const TEMPLATE_IMPORT_I18N: Readonly<Record<string, LocalizedString>> = {
  [Keys.notPdf]: {
    de: "Der Anhang ist keine PDF-Datei.",
    en: "The attachment is not a PDF file.",
    es: "El adjunto no es un archivo PDF.",
  },
  [Keys.pdfTooLarge]: {
    de: "Die PDF-Datei ist größer als 10 MB.",
    en: "The PDF file is larger than 10 MB.",
    es: "El archivo PDF supera los 10 MB.",
  },
  [Keys.notImage]: {
    de: "Der Anhang ist weder PDF noch Bild.",
    en: "The attachment is neither a PDF nor an image.",
    es: "El adjunto no es ni un PDF ni una imagen.",
  },
  [Keys.imageNotFound]: {
    de: "Im Anhang gibt es kein eingebettetes Bild mit diesem Index.",
    en: "The attachment has no embedded image with this index.",
    es: "El adjunto no tiene una imagen incrustada con este índice.",
  },
  [Keys.cropOutsidePage]: {
    de: "Der Zuschnitt liegt außerhalb der Seite.",
    en: "The crop box lies outside the page.",
    es: "El recorte queda fuera de la página.",
  },
  "ai-agent-template-import:write:attachment-image:title": {
    de: "Bild aus Anhang speichern",
    en: "Store image from attachment",
    es: "Guardar imagen del adjunto",
  },
  "ai-agent-template-import:write:attachment-image:field:attachment": {
    de: "Anhang",
    en: "Attachment",
    es: "Adjunto",
  },
  "ai-agent-template-import:write:attachment-image:field:imageIndex": {
    de: "Bildnummer",
    en: "Image index",
    es: "Índice de imagen",
  },
  "ai-agent-template-import:write:attachment-image:field:crop": {
    de: "Zuschnitt",
    en: "Crop box",
    es: "Recorte",
  },
};
