---
status: idea
verified: 2026-12-05
next: "Vor dem Bauauftrag Größen und Einordnung je Baustein gegenprüfen."
---

# Native App: Bausteine des Renderers und ihre Einordnung

Anhang zu `native-app-aus-dem-schema.md`, Festlegung 3 und Abschnitt 5. Bestand aus kumiko-framework, Paket `packages/renderer/src`, gelesen am 2026-12-05 am Spike-Branch `spike/native-button`. Zeilenzahlen sind grob (ohne Tests), Größen und Einordnung sind geschätzt. „unsicher“ heißt nicht geprüft.

Einordnung: A ist nativ nötig, damit eine normale Geschäfts-App (Listen, Detail, Formular, Dashboard, Dateien, Freigaben) auf dem Gerät läuft. B ist nativ sinnvoll, aber später. C bleibt im Web. Größe nativ: S einfache Darstellung, M Zustand, Eingabe oder Liste, L viele Zustände, Gesten oder eine Plattform-Funktion.

Zeilen im Web gesamt: web/primitives ~13.600 (192 Dateien inkl. Tests-frei ~90), web/widgets ~13.500, web/app ~7.200, web/layout ~8.600, web/ui ~1.900. Neutral: app ~37k (212 Dateien), components ~26k, hooks ~6k, live ~2,8k, headless (eigener Ordner).

## 1. Vertrag

`CorePrimitives` hat 45 Einträge (`Chart` optional): Button, Banner, Field, Input, DataTable, EmbeddedListInput, Form, Section, Card, Grid, GridCell, Text, Heading, Dialog, Modal, Drawer, Lightbox, ConfigSourceBadge, ConfigCascadeView, Link, Progress, StepBar, WizardStepGroup, Tabs, StatusBadge, Metric, JsonView, FileValueList, KeyValueList, FillContainer, PageHeader, MetricBand, RecordBreadcrumb, RecordSummary, PhotoGrid, StepList, Chart (optional), RecordSteps, ActionOverflowMenu, SecretReveal, StickyActionBar, CopyButton, ShareButton, PromoPanel, EmptyState.
`AppPrimitives` ist leer (Erweiterungspunkt per Module Augmentation). Der Spike erfüllt 3 davon: Button (`native/button.tsx` 103 Z.), DataTable (`native/data-table.tsx` 345 Z., nur Kern: Liste, Karten, Pager, Zeilenaktionen), StepList (`native/step-list.tsx` 142 Z.). Dazu `native/navigation.tsx` (184 Z.), das nicht im Vertrag steht. Also 3 von 45 (DataTable nur teilweise).

Der Vertrag selbst ist nicht ganz DOM-frei: `InputProps` (text) hat `onKeyDown: (event: KeyboardEvent<HTMLInputElement>)` (primitives.tsx Z. 390), `dataAttributes`/`testId` sind Web-Idiome, Kommentare nennen `FIELD_ICONS (renderer/web)`.

## 2. Bausteine

Legende Neutral: viel / teils / nichts = Anteil DOM-freier Logik im neutralen Teil oder `headless/`. Einordnung A/B/C, Größe S/M/L.

### 2a. Grundbausteine im Vertrag

| # | Baustein | Art | Web-Dateien / Zeilen | Neutral | AB C | Größe | Plattform-Funktion |
|---|---|---|---|---|---|---|---|
| 1 | Button | Grundbaustein | 1 Datei, 151 | teils (Props, Rollen) | A | S | **Spike fertig** |
| 2 | Banner (+reason-box, hint-reason-row) | Grundbaustein | 3, ~450 | nichts | A | S | - |
| 3 | Text, Heading, Link | Grundbaustein | in layout-elements.tsx, ~200 von 677 | nichts | A | S | Link: Router/Linking |
| 4 | Section, Grid, GridCell, FillContainer (+layout.tsx, contexts) | Grundbaustein | 3, ~900 | nichts (Kontexte neutral) | A | M | responsives Raster, Scrollen |
| 5 | Card | Grundbaustein | 2, ~210 | teils (card-options.ts) | A | S | - |
| 6 | Field (Label, Hinweis, Fehler) | Grundbaustein | 1, 620 | teils (field-issue-text, required-marker) | A | M | Tastatur-Fokus |
| 7 | Input Text-Familie (text, email, password, code, textarea, month) | Grundbaustein | ~7, ~450 | nichts | A | M | Tastatur, Autofill, OTP-Code |
| 8 | Input Zahl/Geld (number, range, money) | Grundbaustein | ~5, ~480 | viel (headless/format/money) | A | M | numerische Tastatur |
| 9 | Input Auswahl (boolean, select, segmented, combobox) | Grundbaustein | ~6, ~800 | teils (option-groups, select-presentation) | A | M | Picker / Auswahl-Sheet mit Suche |
| 10 | Input Datum/Zeit (date, timestamp, locatedTimestamp, tz) | Grundbaustein | ~10, ~850 | nichts (date-parse.ts liegt in web/) | A | L | Datumsauswahl, Zeitzone |
| 11 | Input Datei/Bild (file, image, files-dropzone) + FileValueList, Thumbnail | Grundbaustein | ~8, ~1.000 + lib/ ~300 | teils (file-ids-of, headless/view-model list-file-display) | A | L | Datei wählen, Kamera, Upload, Vorschau |
| 12 | EmbeddedListInput (Zeilen-Editor, Zellen, Karten) | Grundbaustein | 3, ~1.300 | viel (headless/view-model embedded-list*, embedded-list-types, components/embedded-list-field) | A | L | Tastatur, Zeilen hinzufügen/löschen, Einfügen |
| 13 | Form (Hülle, Footer, angeheftete Leiste, Abschnitts-Navigation) | Grundbaustein | ~6, ~1.600 | viel (headless/form, hooks/use-form, components/render-edit*) | A | L | Tastatur-Inset, Leave-Guard, Fokus |
| 14 | DataTable Kern (Zeilen, Zellen, Sortierung, Zustand) | Grundbaustein | ~15, ~3.500 (data-table-cell 987, data-table/* ~2.500) | teils (view-model, cell-text, pager-range; Zustands-Hooks DOM-frei aber in web/) | A | L | Scrollen mit Nachladen, Karten statt Tabelle; **Spike teils** |
| 15 | DataTable Zeilenaktionen + Mehrfachauswahl | Grundbaustein | ~4, ~1.000 | teils (data-table-row-action/bulk-types) | A | M | Long-Press, Aktionsblatt |
| 16 | DataTable Filter/Facetten/Pager/Suche | Grundbaustein | ~6, ~1.000 | teils (data-table-facet-types, pager-range) | A | M | Filter-Sheet |
| 17 | DataTable Spalten-Werkzeuge (Pins, Größe, Ansichten-Menü, Tastaturnavigation) | Grundbaustein | ~8, ~1.000 | teils | **C** "Maus-Spaltenwerkzeuge, Desktop-Raster" | M | - |
| 18 | DataTable Summenzeile / Aggregate | Grundbaustein | 1, 391 | teils (data-table-aggregate-types) | B | M | - |
| 19 | Dialog, Modal | Grundbaustein | 3, ~300 | nichts | A | M | RN-Modal, Rückwärts-Geste |
| 20 | Drawer (+Größen-/Resize-Hilfen) | Grundbaustein | 2, ~350 (+ Resize ~200, C) | teils (primitives-drawer-types, inside-drawer) | A | M | Bottom-Sheet, Wischgeste |
| 21 | Lightbox | Grundbaustein | 1, 98 | teils (headless/apex/lightbox.ts) | B | M | Pinch-Zoom |
| 22 | Tabs | Grundbaustein | 1, 284 | nichts | A | M | Scroll-Tabs |
| 23 | StatusBadge, Progress | Grundbaustein | 2 kleine, ~60 | viel (status-tone.ts) | A | S | - |
| 24 | Metric, MetricBand | Grundbaustein | 1, 144 | teils (metric-types) | A | S | - |
| 25 | KeyValueList, RecordSummary | Grundbaustein | 2, ~120 | teils | A | S | - |
| 26 | JsonView | Grundbaustein | 1, 93 | nichts | B | S | Entwicklersicht |
| 27 | PageHeader | Grundbaustein | 1, 101 (+page-header-slot neutral) | teils | A | M | Header-Aktionen, Überlauf-Menü |
| 28 | RecordBreadcrumb | Grundbaustein | 1, 42 | nichts | B | S | - |
| 29 | PhotoGrid | Grundbaustein | 1, 50 (+widgets photo-slots 158) | teils | B | M | Kamera, Galerie |
| 30 | StepList | Grundbaustein | ~5, ~1.300 (widgets step-list*) | teils (step-list-selection.ts DOM-frei, in web/) | A | M | **Spike fertig** (142 Z. nativ) |
| 31 | RecordSteps | Grundbaustein | 1, 185 | nichts | B | M | - |
| 32 | StepBar, WizardStepGroup | Grundbaustein | ~2, ~560 | nichts | B | M | - |
| 33 | Chart (optional) + Chart-Widgets (Linie, Fläche, Balken, Histogramm) | Grundbaustein + Widgets | ~22, ~3.400 | teils (chart-data, chart-scale, stacked-area-geometry DOM-frei, in web/) | B | L | SVG (z. B. react-native-svg), Tooltip per Touch |
| 34 | ActionOverflowMenu (+dropdown-menu) | Grundbaustein | 2, ~250 | viel (use-action-menu-items, primitives-action-menu-types) | A | M | Aktionsblatt (ActionSheet) |
| 35 | SecretReveal, CopyButton, ShareButton | Grundbaustein | 2, ~210 | teils (share-links.ts) | B | S | Zwischenablage, Teilen |
| 36 | StickyActionBar | Grundbaustein | 1, 47 | nichts | A | S | Tastatur-Inset |
| 37 | PromoPanel | Grundbaustein | 1, 51 | nichts | B | S | - |
| 38 | EmptyState | Grundbaustein | 1, 40 | nichts | A | S | - |
| 39 | ConfigSourceBadge, ConfigCascadeView | Grundbaustein | 2 (web/components), 424 | teils | B | M | Admin-Einstellungen |

### 2b. Infrastruktur und App-Hülle (nicht im Vertrag)

| # | Baustein | Art | Dateien / Zeilen | Neutral | ABC | Größe | Plattform-Funktion |
|---|---|---|---|---|---|---|---|
| 40 | Toast / Meldungen | Infrastruktur | web/primitives/toast.tsx 203 + toast-action-notifier | nichts | A | M | native Meldung (Snackbar) |
| 41 | App-Boot (`createKumikoApp`, Schema-Boot, Client-Plugin, Resolver, Fehlerhüllen, Public-Surface) | App-Hülle | web/app ~2.500, create-app.tsx allein 1.103 | teils (app/ nav, Kontexte neutral) | A | L | Provider-Verdrahtung, Session, Router |
| 42 | Navigation (Router, Nav-Baum, Breadcrumb, Link-Ziele) | App-Hülle | web/app/nav 271 + layout/nav-tree, target-url, shell-breadcrumb ~600; nativ `navigation.tsx` 184 | teils (headless/nav, app/nav.tsx als NavApi) | A | L | Stack/Tab-Navigation, Deep Links (**Spike teils**) |
| 43 | Shell-Menüs: Profil, Sprache, Theme, Mandanten-Wechsel | App-Hülle | ~10 Dateien in web/layout, ~900 | teils | A | M | - |
| 44 | Benachrichtigungen (Bell, In-App-Inbox) | App-Hülle | notification-bell, use-in-app-inbox ~250 | teils | B | M | Push (unsicher) |
| 45 | Desktop-Shell-Details (Sidebar-Breite, Focus-Rail, Editor-Panel, Workspace-Notiz) | App-Hülle | ~25 Dateien, ~5.000 | nichts | C "Desktop-Seitenleiste und Fokusmodus" | M | - |
| 46 | Live-Updates (SSE) | Infrastruktur | web/sse live-events 326 (EventSource) + neutral live/ 2,8k | viel (live/sse-stream, envelopes, query-hub) | A | M | EventSource fehlt in RN, Stream per fetch (unsicher) |
| 47 | Lokaler Zustand: Draft-Storage, List-State-Store, Locale-Erkennung | Infrastruktur | draft-storage 59, session-list-state-store 128, browser-locale 101 | viel (Schnittstellen neutral, context/draft-storage-context) | A | S | AsyncStorage, Gerätesprache |
| 48 | Export / Download / Text speichern | Infrastruktur | web/lib download, save-text-file, export-xlsx-request ~200 | teils (text-file-saver-context neutral) | B | S | Teilen / Dateisystem |
| 49 | Presence (Wer ist hier) | Infrastruktur | 7, 664 | teils | B | M | - |
| 50 | PWA, Update-Prüfung, Offline-Banner | Infrastruktur | pwa 462, version 285, offline-banner 46 | nichts | C "Service-Worker nur Browser" | M | - |
| 51 | Fehlergrenzen + Fehlerreporter | Infrastruktur | root/screen-error-fallback, client-error-reporter ~270 | teils (components/error-boundary) | A | S | - |
| 52 | Leave-Guard (ungespeicherte Änderungen) | Infrastruktur | web/app/history-leave-guard 126 | teils (leave-guard.ts, leave-guard-dialog.tsx neutral) | A | S | Zurück-Geste abfangen |
| 53 | Web-UI-Kit (shadcn/Radix: sheet, tooltip, sidebar, table ...) | Infrastruktur | web/ui 20 Dateien, 1.914 | nichts | C "Radix-Komponenten nur Web" | L | - |
| 55 | Editor-Rahmen (Workbench, Toolbar, Rail) | App-Hülle | web/editor 11 Dateien, 794 | nichts | C "Desktop-Editor-Arbeitsfläche" | L | - |
| 60 | Dashboard-Body (Kacheln, Statistikgruppen, Listen-/Text-Panel, Header) | Masken-Typ-Körper | web/app dashboard-* ~4.500 + widgets stat 465, stat-box-cell, dashboard-list 620 | teils (dashboard-shared, -visibility, -text, use-dashboard-screen-state DOM-frei, in web/) | A | L | Raster, Charts optional |

### 2c. Widgets (öffentliche Liste `web/widgets/index.ts`, ~55 Exporte; für Custom-Screens)

| # | Gruppe | Art | Dateien / Zeilen | Neutral | ABC | Größe | Plattform-Funktion |
|---|---|---|---|---|---|---|---|
| W3 | PdfPreview (pdf.js) | zusammengesetzt | ~9, ~1.550 | nichts (pdf-document/search DOM-frei, aber pdf.js-gebunden) | C "PDF-Rendering im Browser" | L | native: externer Viewer |
| W4 | Mail-Ansicht (HtmlMailFrame, MessageThread/Reader, quoted-text) | zusammengesetzt | ~7, ~750 | nichts | C "HTML-Mail im iframe" | M | WebView nötig |
| W5 | Schwebe-Panel, Resize, Pointer-Drag, Vorschau-Breite | zusammengesetzt | ~6, ~950 | nichts | C "Maus und Fenstergeometrie" | M | - |
| W6 | Formular-Widgets (form-fields, ai-text-field, composer, choice-cards, use-draft) | zusammengesetzt | ~7, ~1.050 | teils | B | M | Tastatur |
| W7 | Datei-Widgets (file-pick-button, attachment-card/chip, photo-slots, upload-zone) | zusammengesetzt | ~5, ~700 | nichts | B | M | Datei wählen, Kamera (upload-zone = Drop-Fläche, entfällt) |
| W8 | Listen-Widgets (infinity-list, query-table, side-by-side, feed-list, detail-list, progress-list, result-panel) | zusammengesetzt | ~8, ~1.100 | teils (bounded-load-cache DOM-frei) | B | M | Scrollen mit Nachladen |
| W9 | Layout-Kleinteile (section-card, collapsible, clamped-text, surfaces, states, sheet-parts, mode-switch, mobile-top-bar, public-shell, plan-card, progress-bar) | zusammengesetzt | ~12, ~1.000 | nichts | B | S | - |

(Nummern 54, 56-59, 61-65 sind frei gelassen; Masken-Typen stehen in Abschnitt 3.)

## 3. Masken-Typen (`app/kumiko-screen.tsx`, Switch über `screen.type`)

Die Masken-Logik liegt neutral in `app/` und `components/` (render-edit*, render-list*, render-field*), sie holt Bausteine nur über `usePrimitives()`. Nativ fehlen also nicht die Masken, sondern die Bausteine darunter. Ausnahme: Dashboard, dessen Körper per `DashboardBodyProvider` aus dem Web-Paket kommt (nativ ohne Körper zeigt KumikoScreen nur einen Platzhalter-Banner).

| Typ | Besteht aus (Baustein-Nr.) | Mindestens nativ nötig |
|---|---|---|
| entityList | PageHeader 27, DataTable 14/15/16, Input Text (Suche) 7, Banner 2, Text 3, Button 1, Dialog 19, EmptyState 38, ActionOverflowMenu 34, Drawer 20 (Detail), Toast 40 | A-Teil der Liste |
| entityEdit | Form 13, Section/Grid/GridCell 4, Field 6, Input 7-11, EmbeddedListInput 12, Banner 2, Button 1, StickyActionBar 36, Dialog 19, StatusBadge 23, Tabs 22, optional PhotoGrid 29, StepBar 32 | alle Input-Arten, Form, Leave-Guard 52 |
| projectionList | DataTable 14/16, Banner 2, Text 3 | wie entityList ohne Schreiben |
| projectionDetail | FillContainer/Grid/Card 4/5, PageHeader 27, Tabs 22, Metric/MetricBand 24, Text/Link 3, StatusBadge 23, Button 1, Dialog 19, ActionOverflowMenu 34, Form 13 (Inplace) | Header-Region, Tabs |
| dashboard | Dashboard-Body 60 (Provider), optional Chart 33 | eigener nativer Körper |
| actionForm | Form 13, Field 6, Input 7-11, Banner 2, Drawer 20, Text/Grid 3/4, Link 3, Metric 24, KeyValueList 25, FileValueList 11, DataTable 14, Section 4, StatusBadge 23 | Form + Input + Vorschau-Teile |
| secretMint | Card 5, Heading 3, Banner 2, Button 1, Section 4, SecretReveal 35, Field 6, Input 7 | B (Admin) |
| configEdit | ConfigCascadeView 39, FillContainer 4, Field 6, Button 1, Banner 2, Text/Grid 3/4, Card 5, Heading 3 | B (Admin) |
| secretsEdit | Banner 2, Dialog 19, Section 4, Field 6, Input 7, Button 1, Text/Grid 3/4 | B (Admin) |
| custom | App-eigene Komponente per `CustomScreensProvider` (`app/custom-screens.tsx`) | nur Provider-Anbindung (S) |

Erste lauffähige Liste: 1, 2, 3, 4, 14, 27, 38, 40, 42 (teils im Spike). Erste lauffähige Edit-Maske: zusätzlich 6, 7, 8, 9, 13, 19, 36, 52; Datum 10 und Datei 11 nur, wenn die Maske solche Felder hat.

## 4. Summen

62 Bausteine in den Tabellen 2a-2c (Masken-Typ-Körper nur Dashboard mitgezählt).

| | A | B | C | Summe |
|---|---|---|---|---|
| Grundbausteine (2a, 39 Zeilen) | 27 | 11 | 1 | 39 |
| Infrastruktur/Hülle (2b, 16 Zeilen) | 9 | 3 | 4 | 16 |
| Widgets (2c, 7 Zeilen) | 0 | 4 | 3 | 7 |
| **Gesamt** | **36** | **18** | **8** | **62** |

| Größe | S | M | L | Summe |
|---|---|---|---|---|
| Grundbausteine | 13 | 20 | 6 | 39 |
| Infrastruktur/Hülle | 4 | 7 | 5 | 16 |
| Widgets | 1 | 5 | 1 | 7 |
| **Gesamt** | **18** | **32** | **12** | **62** |

Die Einteilung in Bausteine ist eine Gruppierung (z. B. Input in fünf Gruppen, DataTable in fünf); eine andere Gruppierung ändert die Summen. Schon gedeckt durch den Spike: 1 (Button), 30 (StepList), 14 (DataTable, teils), 42 (Navigation, teils).

Teuerste fünf:
1. **DataTable gesamt (14-16)**: ~5.500 Web-Zeilen, Zellarten, Sortierung, Facetten, Mehrfachauswahl, Zeilenaktionen, Nachladen; der Spike deckt nur den Kern.
2. **Form (13) mit Input-Datum/Zeit (10)**: Tastatur-Inset, angeheftete Fußleiste, Abschnitts-Navigation, Leave-Guard; Datum braucht Plattform-Picker.
3. **EmbeddedListInput (12)**: ~1.300 Zeilen, Zeilen-Editor mit Zellarten, Einfügen und Karten; fast jede Inputart steckt darin.
4. **Dashboard-Body (60)**: ~5.000 Zeilen nur im Web, Panels, Kacheln, Charts, Raster; dazu Chart-Familie (33, ~3.400 Zeilen, braucht SVG).
5. **Input Datei/Bild (11)**: Datei wählen, Kamera, Upload mit Fortschritt, Thumbnails, Resize; mehrere Plattform-Module.

## 5. Auffälligkeiten (Logik in der Web-Bindung, die neutral sein müsste; nichts geändert)

1. **DataTable-Zustand liegt in web/**: `web/primitives/data-table/use-data-table-state.ts` (220), `use-row-selection.ts`, `use-bulk-selection.tsx` (163), `use-column-pins.ts`, `use-column-sizing.ts`, `use-view-columns.ts` sind DOM-frei (kein document/window), nur React. `native/data-table.tsx` baut Auswahl und Zustand deshalb selbst. Ähnlich `web/widgets/step-list-selection.ts` (198, DOM-frei), `web/widgets/bounded-load-cache.ts`.
2. **Dashboard-Logik in web/app**: `dashboard-shared.tsx` (486), `dashboard-visibility.tsx` (197), `dashboard-text.ts`, `dashboard-narrow-order.ts`, `use-dashboard-screen-state.ts`, `dashboard-panel-columns.tsx` sind DOM-frei, aber der ganze Körper wird über `app/dashboard-body.tsx` nur als Web-Provider eingehängt. Kein neutraler Panel-Baum.
3. **Eingabe-Hilfen in web/primitives**: `date-parse.ts` (163), `locale-number.ts`, `option-groups.ts`, `input-select-presentation.ts`, `tz-options.ts` sind DOM-frei, werden von Datum/Zahl/Auswahl gebraucht. Dazu der Vertrag selbst: `InputProps.onKeyDown` nutzt `KeyboardEvent<HTMLInputElement>`, `dataAttributes`, `FieldIconKey` aus Web-Registry (primitives.tsx Z. 380, 390).
4. Weitere DOM-freie Dateien in web/layout: `shell-breadcrumb.ts`, `filter-app-schema-navs.ts`, `target-url.ts`, `header-overflow-menu.ts`, `use-in-app-inbox.ts` (Navigation und Inbox, native Navigation müsste sie sonst nachbauen); `web/app/relative-time.ts`; `web/presence/use-presence.ts`.
5. `web/app/create-app.tsx` (1.103 Zeilen) mischt Boot-Verdrahtung (Provider, Schema, Live, Resolver) mit Browser-Kram (react-dom, Toast, PWA, Version). Ein nativer Boot müsste Teile kopieren (unsicher, wie viel davon rein verdrahtend ist).
6. Live-Events: `web/sse/live-events.ts` ist an `EventSource` gebunden, während `live/sse-stream.ts` (neutral) POST-Streams schon über Textframes parst. Ob RN-Live-Events über das neutrale Parsing laufen können, ist unsicher.
7. Neutral sauber: `app/`, `components/`, `hooks/`, `context/`, `headless/` enthalten praktisch keine Browser-APIs (nur Kommentare); `web`-Importe aus dem neutralen Teil gibt es nicht (geprüft per Suche, nur Kommentar-Treffer). `native/__tests__/no-web-imports.test.ts` sichert das umgekehrt für den Spike.
