---
status: reference
verified: 2026-11-08
evidence: "packages/framework/src/engine/boot-validator/screens.ts (primaryAction, emptyState action, redirect tab); kumiko-framework#2509 (screen field refs vs query handler outputSchema); engine/boot-validator/*"
---

# Boot-Validator: Screen-Field-Refs + Query-OutputSchema

Der Boot-Validator (`packages/framework/src/engine/boot-validator/`) prüft beim
Boot die gesamte App-Deklaration und läuft **laut**, statt zur Laufzeit still zu
versagen. Ein Fehler fällt beim Boot-Schema-Check durch und stoppt den Start mit
einer präzisen Meldung — nicht als NPE/leere Zelle im fertigen Screen.

## Was validiert wird

Jede Screen-Referenz auf eine Query-Query-Spalte/Feld wird gegen das
`outputSchema` des passenden Query-Handlers abgeglichen
(`validateQueryOutputColumns`). Deckt der Handler das referenzierte Feld nicht
ab, schlägt der Boot fehl.

Betroffen je Screen-Typ:

- **`projectionList`** — jede List-Column (`rows[].<field>`) muss im Row-Shape des
  query-Handlers existieren (`checkProjectionListOutputColumns`); dasselbe gilt für
  `rowLink.screenField` und `rowLink.paramsField`.
- **`projectionDetail`** — Header-Felder (`title` / `subtitle` / `status`) und die
  Detail-Output-Felder müssen in der Handler-OutputSchema existieren
  (`checkProjectionDetailOutputFields`).
- **`dashboard`** — jedes Stat-Panel-Feld muss im outputSchema existieren
  (`checkDashboardStatPanelFields`).
- **`edit`-Layouts** — formular-Feld-Refs gegen den passenden handler
  (`checkEditLayoutOutputColumns`).
- Alle Screen-Typen global (`checkScreenOutputColumns`).

## Paged Handler: Envelope-Shape

`definePagedQueryHandler`-Handler müssen ihr outputSchema als **Paged-Envelope**
`{ rows: [...], nextCursor, total? }` beschreiben — nicht das nackte
Row-Schema. Fehlt das `rows`-Feld, meldet der Validator:

> Query handler "…" is a paged handler (definePagedQueryHandler) but its
> outputSchema does not describe the paged envelope { rows, nextCursor, total? }
> — it has no "rows" field. Did you pass the row schema instead of wrapping it
> in the envelope?

Das ist der typische Fehler: man übergibt das Row-Schema statt der Envelope.
(`checkPagedHandlerOutputSchemaShape`)

## Action-Icons (fw#3234)

Jede Action, die als Button in einer `projectionDetail`/`entityEdit`-Card-
Titelzeile landet — Screen-`actions`, Section-`actions`, und `relatedList`
`emptyState.action` (auch der von `entityList`/`projectionList`) — muss ein auflösbares Icon haben
(`validateActionHasIcon`, `packages/framework/src/engine/boot-validator/screens-actions.ts`).
Auflösung: explizites `icon` auf der Action, sonst ein Default über die
`id`-Konvention (z. B. ein `deletion`-Segment in der id → `trash`). Fehlt
beides, stoppt der Boot mit einer Meldung, die Screen, Section (falls
zutreffend) und Action-id nennt.

## Board-Optionen (Screens)

Weitere Boot-Regeln für deklarative Screen-Optionen, Details in `docs/reference/screen-layout.md` und `docs/reference/dashboard-panel-texts.md`:

- Dashboard: `column` braucht `layout: "main-side"` und ist auf einem Stat-Group-Kind nicht erlaubt; eine Stat-Group, deren Kinder alle `hideOnNarrow` setzen, wird abgelehnt.
- `projectionDetail`: das `field` einer `stepList`-Sektion und einer Sektions-`visibleWhen` muss im Output der Detail-Query stehen.
- `actionForm`: `{ key, params }` in `fieldLabels` / `fieldDescriptions` darf nur Felder des Formulars nennen; `summary.paramsFromLoad` braucht `load` und Felder aus dem `outputSchema` der Load-Query; `fieldBadges` und `aiAssist.contextFields` müssen Formularfelder nennen.
- Formularfelder: unbekannte Felder, falsche Feldtypen und ungültige Chips bei `aiAssist` / `valueChips` schlagen fehl.
- `relativeTime`: ungültiger `style`, nicht ganzzahliges `absoluteAfterDays` unter 1, nicht-boolesches `withTime` und unbekannte `timeZone` schlagen fehl.
- Config: ein Key mit `mask.readOnly: true`, der zugleich `required` ist, schlägt fehl.

## Kernregel für Feature-Autoren

- Query-Handler immer mit vollständigem `outputSchema` deklarieren; Screen-Refs
  nur auf Felder, die darin vorkommen.
- Paged-Listen: outputSchema **immer** als Envelope wrappen.
- Boot-Test (`npm`/`bun` boot-test des Scaffolds) fängt Verstöße sofort — kein
  Commit ohne grünen Boot-Test.

Siehe auch: `docs/reference/app-feature-structure.md` (Screen-/Feature-Struktur),
`docs/guides/handler-context-and-embedded-fields.md` (Query-Handler-Kontext).
