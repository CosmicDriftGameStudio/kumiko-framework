# Showcase

Every form field type and layout on one set of screens, to click through and compare.

Kitchen-sink demo of the Kumiko renderer surface — every field type
that DefaultInput renders, every relevant layout path, every primitive
state reachable through normal click paths. Useful for a quick visual
and functional sweep during refactoring.

**No auth** — the server runs in auto-mint-JWT mode, you land on the
edit screen without a login. To exercise auth paths, see
`samples/apps/ui-walkthrough` or `samples/apps/workspaces`.

## Start

You see a form with the field types of the renderer.

From the repo root:

```bash
bun install
docker compose up -d --wait postgres redis
cd samples/apps/showcase
bun run dev
```

Open [http://localhost:4175](http://localhost:4175). No login, you land in the app.

Port 15432 or 16379 already taken? Start the containers on other ports and tell the app where they are:

```bash
KUMIKO_PG_PORT=25432 KUMIKO_REDIS_PORT=26379 docker compose up -d --wait postgres redis
export TEST_DATABASE_URL=postgresql://kumiko:kumiko@localhost:25432/kumiko_test
export REDIS_URL=redis://localhost:26379
```

Things to try first:

- Type a title, turn on Done and watch the notes field appear.
- Open Items (Pages) to see the list.
- Open Buttons or Inputs under Primitives.

## Demo asset

**Dialog/Lightbox demo asset:** `public/screenshots/hero-app.png` (from
`recipes/apex-landing`). Regenerate via `bun run gen:feature-screenshots` at the
framework root (runs apex-landing screenshots + sync). The dev-server serves
`/screenshots/*` via `mount-public-screenshots.ts` — `public/` is not auto-static in dev.

## Click-through guide

### Empty state (list primitive)

The app opens on "New item". Click "Items (Pages)" in the sidebar → list
screen with "No entries." (`render-list-empty`).

### Form primitives + conditional visibility

Click "New item" → entityEdit screen.

- **Section "Basics"** with a 2-column layout (`Section` with
  `columns: 2`), automatically single-column on mobile (<640px)
- **`title`** as a `text` input, full-width via `span: 2` (required
  marker red, right of the label)
- **`priority`** as a `number` input, default 1
- **`isDone`** as a checkbox
- **`status`** as a shadcn/Radix select dropdown with 4 options
  (draft/active/blocked/done), default "draft", full-width
- **Section "Details"** with a 1-column layout
- **`notes`** is INVISIBLE — `visible: (d) => d.isDone === true`,
  renders as a 4-row textarea when visible (`multiline: { rows: 4 }`)
- **`dueDate`** as a native date picker

→ Tick **`isDone`**: the `notes` textarea appears with a required
marker. Proves the FieldCondition pipeline.

→ Change the status in the dropdown: form controller marks dirty,
submit button enabled.

### Validation + submit-button states

- Submit button is **disabled** while the form is unchanged
  (`isUnchanged` gate) — visibly grey
- Type into `title` → button enables
- Tick isDone, leave title empty, submit → `field-error` on title
- Submit with valid input: navigates to the list

### List primitive with data + custom renderer

After the first submit → list screen.

- **DataTable** with columns Title, Status, IsDone (renders ✓ / ✗),
  Priority (custom renderer `(v) => v === 0 ? "—" : "P{v}"`), DueDate

→ Click a row → navigates to the edit form for that exact item
(useDispatcher.detail query).

### Optimistic locking + version conflict

- Two browser tabs: both on the edit screen for the same item
- Tab A: change the title, submit → success, navigates back
- Tab B: change the title, submit → **`version_conflict`** banner
  with a "Reload" button. Click → form rebases on the new server state.

### Theme toggle

Click the theme toggle (sun/moon top-right) → `<html class>` toggles
between `light` and `dark`. Tailwind tokens (background, foreground,
border, accent) follow.

### Responsiveness

- Drag the browser window below 640px → 2-column section becomes
  single-column (mobile breakpoint sm:)
- The form stays centered with `max-w-3xl` (768px) — on large screens
  inputs don't spread the full width

## What's provable

- Form controller: dirty/changes/errors tracking
- Validation: required + conditional required
- Optimistic locking: version stamp, conflict banner, reload path
- Field conditions: visible + required as functions on `data`
- DataTable: empty state, header row, cell renderers (boolean ✓/✗,
  custom render function)
- Layout: section title, responsive columns + span, KumikoLink, NavTree
- Theme: light/dark via TokensProvider
- AppSchema injection: no hand-written clientSchema, everything comes
  from the server

## What's NOT in here

- Auth paths (see `samples/apps/ui-walkthrough/`)
- Workspaces (see `samples/apps/workspaces/`)
- TenantSwitcher with multiple tenants (see `samples/apps/ui-walkthrough/`)
- LanguageSwitcher (see `samples/apps/ui-walkthrough/`)

When a primitive lands, it belongs here.
