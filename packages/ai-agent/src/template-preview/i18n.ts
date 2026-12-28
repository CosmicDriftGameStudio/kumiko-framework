// @runtime client

import { TemplateRecordPreviewKeys as Keys, UNMAPPED_TEMPLATE_ERROR_KEY } from "./constants.ts";

type LocalizedString = { readonly de: string; readonly en: string; readonly es: string };

export const TEMPLATE_RECORD_PREVIEW_I18N: Readonly<Record<string, LocalizedString>> = {
  [Keys.pick]: {
    de: "Datensatz wählen",
    en: "Choose a record",
    es: "Elegir un registro",
  },
  [Keys.searchLabel]: {
    de: "Datensatz suchen",
    en: "Search records",
    es: "Buscar registros",
  },
  [Keys.unmapped]: {
    de: "Für diese Vorlage ist keine Datenart hinterlegt, deshalb gibt es keine echten Datensätze zur Auswahl.",
    en: "This template has no data type assigned, so there are no real records to choose from.",
    es: "Esta plantilla no tiene un tipo de datos asignado, por eso no hay registros reales para elegir.",
  },
  [Keys.empty]: {
    de: "Keine passenden Datensätze gefunden. Die Suche prüft nur die 200 neuesten.",
    en: "No matching records found. Search only covers the 200 newest.",
    es: "No se encontraron registros. La búsqueda solo revisa los 200 más recientes.",
  },
  [Keys.loading]: {
    de: "Datensätze werden geladen …",
    en: "Loading records …",
    es: "Cargando registros …",
  },
  [Keys.loadFailed]: {
    de: "Die Datensätze konnten nicht geladen werden.",
    en: "The records could not be loaded.",
    es: "No se pudieron cargar los registros.",
  },
  [Keys.previewFailed]: {
    de: "Mit diesem Datensatz lässt sich keine Vorschau erstellen.",
    en: "A preview could not be created with this record.",
    es: "No se pudo crear una vista previa con este registro.",
  },
  [UNMAPPED_TEMPLATE_ERROR_KEY]: {
    de: "Für diese Vorlage ist keine Datenart hinterlegt, deshalb kann sie nicht mit einem echten Datensatz angezeigt werden.",
    en: "This template has no data type assigned, so it cannot be shown with a real record.",
    es: "Esta plantilla no tiene un tipo de datos asignado, por eso no se puede mostrar con un registro real.",
  },
};
