# UI Walkthrough

A task list with the full app frame: sign-in, language, light and dark theme, and switching between tenants.

Full-stack demo of the Kumiko renderer: `DefaultAppShell` +
`LanguageSwitcher` + `ThemeToggle` + `emailPasswordClient` +
`TenantSwitcher` + tasks CRUD. Boots via `runDevApp` from
`@cosmicdrift/kumiko-dev-server` in auth mode (login screen before
access) with two dev tenants so the TenantSwitcher is visible.

## Start

You see a task app with login, side menu and tenant data.

From the repo root:

```bash
bun install
docker compose up -d --wait postgres redis
cd samples/apps/ui-walkthrough
bun run dev
```

Open [http://localhost:4173](http://localhost:4173). Sign in as `admin@kumiko.dev` with password `kumiko-admin`.

Port 15432 or 16379 already taken? Start the containers on other ports and tell the app where they are:

```bash
KUMIKO_PG_PORT=25432 KUMIKO_REDIS_PORT=26379 docker compose up -d --wait postgres redis
export TEST_DATABASE_URL=postgresql://kumiko:kumiko@localhost:25432/kumiko_test
export REDIS_URL=redis://localhost:26379
```

Things to try first:

- Create a task under New task.
- Open Leases to see a list with many rows.
- Switch light and dark with the moon button.

The admin is a member of two tenants. The tenant switcher in the top bar toggles
between "Dev Tenant" (role Admin) and "Beta Tenant" (role User), which shows that
memberships are isolated per tenant.

Set `KUMIKO_DEV_DB_NAME=tasks_demo` to keep your data between restarts.

## Design review #3381

Features `rental` (319 leases, 19 board rows first) and `vehicles`
(Octavia + 4 campaigns) mirror the design board masks.

| Mask   | Route                                                                                           |
| ------ | ----------------------------------------------------------------------------------------------- |
| List   | `/lease-list` (pager check: `/lease-list-short`, 3 rows)                                        |
| Detail | click "Max Nachmieter" (`/lease-detail/00000000-0000-4000-8000-000000003103`), tab "Positionen" |
| Drawer | Positionen tab, button "Miete anpassen" (adjust rent)                                           |
| Form   | `/vehicle-list`, click "Octavia" (`/vehicle-edit`)                                              |
| Wizard | `/vehicle-list`, row menu "Schritt für Schritt" (`/vehicle-wizard`), 3x "Weiter" for step 4     |
| Mobile | `/campaign-list` at 390 px width                                                                |

Screenshots (light 1440x900, mobile 390x844, dark for list and detail):

```bash
SCREENSHOT_DIR=/path/to/shots bun x playwright test e2e/screenshots.spec.ts --config=playwright.config.ts
```

## Schema

`src/run-config.ts` holds `APP_FEATURES` + `HAS_AUTH`. `kumiko/schema.ts`
derives `ENTITY_METAS` from the same compose path as the dev server — the
pattern used by `kumiko new app` and production apps like publicstatus.

```bash
# From this directory — static schema/boot alignment check (no DB)
bun test src/__tests__/schema-alignment.test.ts
```

## What to try

**Form + validation**

- Type into **Title** — the form controller pins `dirty` + `changes`.
- Empty title + submit → `required` validation blocks, no network call.
- Tick **Is urgent** → the `notes` field appears with a required marker.
- Submit with urgent + empty notes → field error.

**Optimistic locking**

- Open the form for a task in tab A.
- Edit the same task in tab B, save.
- Tab A: save → banner "Version conflict, reload".

**Tenant switch**

- Click the tenant switcher in the topbar → switches to the Beta tenant.
- Task list is empty (Beta has none), role flips to User.

**Theme toggle**

- Click sun/moon top-right — `<html>` class toggles between `light`
  and `dark`, Tailwind tokens follow.

**Language**

- LanguageSwitcher → de/en, nav labels switch instantly
  (`tasks.nav.list` → "Aufgaben" / "Tasks").

## Tests

```bash
# From repo root
bun kumiko test e2e samples/apps/ui-walkthrough
```

Six Playwright specs: smoke + create flow + update flow + 4 generated
specs (from the registry-driven E2E generator).
