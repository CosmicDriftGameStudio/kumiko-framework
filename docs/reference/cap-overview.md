---
status: reference
verified: 2026-11-17
evidence: "kumiko-framework#2496 (feat/cap-overview); #2503 (drei Caps, Tone); #2515 (not-measured); admin-shell Opt-in Nav (602174b77); bundled-features/cap-overview; fw#2854"
---

# cap-overview: Tier- und Cap-Usage-Dashboards

Read-only-Dashboards über Plan-Tier, Billing und Cap-Usage, für Sysadmins
(Plattform) und Tenant-Admins (eigenes Tenant). Baut auf `tenant`,
`tier-engine`, `billing-foundation` und `cap-counter` auf. Bundled Feature:
`packages/bundled-features/src/cap-overview/`.

## Nutzung

`createCapOverviewFeature({ caps, listCaps?, tiers? })` registriert die
Dashboards.

- **`caps: readonly CapSpec[]`** (Pflicht) — die zu überwachenden Usage-Caps.
- **`listCaps?`** — welche Caps als Spalten auf dem Platform-Screen
  (`tenant-cap-list`) erscheinen; Default = die ersten drei, wenn weggelassen.
- **`CapSpec.unit?`** (`"count"`, `"mb"`, `"tokens"`) — steuert die Anzeige:
  `mb` erscheint als MB/GB, sonst als Zahl im Locale-Format. Ein Limit von
  `0` zeigt „Nicht enthalten“ statt eines Balkens.
- **`CapSpec.showLimit?`** (Default `true`): `false` zeigt nur den Zähler.
  Das Limit geht dann gar nicht an den Client (`limit: null` im
  `caps-usage`-Ergebnis), die Durchsetzung bleibt bei `cap-counter`. Bild und
  Beispiel: `docs/guides/billing-plans-and-checkout.md`.
- **Cap-Karten auf eigenen Dashboards**: das Panel `CAP_CARDS_PANEL_COMPONENT`
  nimmt `params: { capKeys: [...] }` und zeigt nur diese Caps; siehe
  `docs/reference/screen-layout.md`.
- **`tiers?`** — optionale Werte für den Tier-Facet-Filter der Platform-Liste.
  Weggelassen → **kein** Facet (die Engine trägt keine eigene Tier-Vokabular-
  Enumeration, aus der man eines ableiten könnte; "Filter by tier" war explizit
  angefragt — `tiers` weglassen droppt den Filter bewusst, kein Default).

### Usage-Callbacks

In `caps:usage` (Kacheln des eigenen Tenants und SystemAdmin-Override) bekommen
`CapSpec.usage` und `CapSpec.limit` eine **tenant-mode** `TenantDb`, gefiltert auf
den Ziel-Tenant; `unsafeRaw()` ist dort nicht freigegeben, Summen laufen über
`db.aggregate`. `tenant-caps:list` (SystemAdmin-Liste über viele Tenants) übergibt
`usage`, `usageBatch`, `limit` und `limitBatch` weiterhin die **system-mode**
`TenantDb` ohne Tenant-Filter. Deshalb immer explizit `tenantId` übergeben:

```ts
usage: (db, tenantId) => db.count(table, { tenantId, ... }),
usage: (db, tenantId) => db.fetchOne(table, { tenantId, ... }),
```

Für ein Rolling-Window-Cap (z.B. AI-Tokens/7d) das `cap-counter`-Feature
nutzen: Buchen per `ctx.dispatch.write(CapCounterHandlers.incrementRolling, { capName, amount })`
(SystemAdmin-only Handler, Konstante aus `cap-counter`; `withRollingCapEnforcement`
verdrahtet das für Handler), `readRollingCapUsage(db, tenantId, { capName, windowDays })`
als `usage`-Callback.

### Anlegen sperren bei vollem Kontingent

`createCap: "<CapSpec.id>"` auf einem `entityList`-Screen koppelt dessen
Anlegen-Knopf (Web „Neu“, native Kopfleiste, Android-Button, leerer Zustand und
Eintrag im Anlegen-Menü der Startseite) an die Query `caps:usage`. Ist
`used >= limit`, ist der Knopf deaktiviert und nennt „Grenze erreicht“, statt ein
Formular zu öffnen, das erst beim Speichern scheitert. Die Usage lädt nach jedem
Write der Liste und bei Live-Events der Entity neu (ein Schwall als eine Anfrage);
auf der nativen Startseite folgen die Live-Events aller Listen mit `createCap`.

Den Grund „Grenze erreicht“ zeigt das Web als Tooltip und beschreibt den Knopf
damit. Nativ ist der Knopf ausgegraut und trägt den Grund im Accessibility-Label;
als Text steht er nur unter dem Knopf im leeren Zustand und als Untertitel des
Menüeintrags auf der Startseite. Beispiel: `samples/recipes/list-create-cap`.

- Passt nur zu Kontingenten ohne Toleranz (harter Slot oder eigene harte
  Zählung). Bei `burstable`, `storage` oder `egress` nimmt der Server über dem
  Limit noch Writes an.
- Ein Kontingent mit `showLimit: false` sperrt nie: `caps:usage` sendet dafür kein
  Limit, der Knopf bleibt aktiv.
- Ohne `usageVisibleTo` an `createCapOverviewFeature` lesen nur Admin-Rollen die
  Usage; für normale Mitglieder bleibt der Knopf aktiv.
- Ohne `cap-overview`, bei Fehler oder solange die Usage lädt, bleibt der Knopf
  aktiv; der Server lehnt weiterhin ab.

## Registrierte Screens

| Screen | Zweck |
|---|---|
| `tenant-cap-list` | Plattform-Liste aller Tenants, eine Cap-Spalte pro `listCaps`-Eintrag, optionaler Tier-Facet. |
| `my-caps` | Cap-Usage-Dashboard des eigenen Tenants (Tenant-Admin). |
| `platform-tenant-caps` | Drilldown für einen einzelnen Tenant über dessen Caps. |

## UI-Anbindung

- **Opt-in Nav** (fw#2505): Einbindung in den `admin-shell`-Nav ist opt-in
  über `includeCapOverview` — wird nicht automatisch eingeblendet.
  `includeTenantOverview: false` lässt den admin-shell-Screen
  `tenant-overview` samt Nav weg.
- **Over-Cap-Tone**: Der `Progress`-Primitive (renderer) trägt jetzt einen
  `tone` (`default`/`warn`/`danger`), damit usage-Bars jenseits des Caps als
  Over-Cap lesen statt nur als voller Balken.
- Dashboard-Stat-Panels greifen auf Usage-Query-Handler zu
  (`caps-usage.query`, `tenant-caps-list.query`, `tenant-options.query`),
  deren Felder vom Boot-Validator gegen das outputSchema geprüft werden
  (siehe `docs/reference/boot-validator.md`).

Siehe auch: `docs/reference/boot-validator.md` (Dashboard-Output-Felder gegen
outputSchema), `docs/reference/tier-composition-boot-vs-runtime.md`.
