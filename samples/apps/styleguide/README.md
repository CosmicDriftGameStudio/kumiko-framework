# Styleguide

The UI building blocks at a glance: colors, spacing, buttons, cards, inputs and charts.

A visual catalog of the Kumiko UI: foundations (colors, radius, elevation, spacing), basic building blocks (buttons, cards, inputs) and the **widget kit** (StatCard, SectionCard, StatusBadge, charts, ModeSwitch and more). The browser tests of the widgets run on it, so a widget change shows here at once whether it still works everywhere.

## Start

You see a gallery of UI building blocks with a menu.

From the repo root:

```bash
bun install
docker compose up -d --wait postgres redis
cd samples/apps/styleguide
bun run dev
```

Open [http://localhost:4180](http://localhost:4180). No login, you land in the app.

Port 15432 or 16379 already taken? Start the containers on other ports and tell the app where they are:

```bash
KUMIKO_PG_PORT=25432 KUMIKO_REDIS_PORT=26379 docker compose up -d --wait postgres redis
export TEST_DATABASE_URL=postgresql://kumiko:kumiko@localhost:25432/kumiko_test
export REDIS_URL=redis://localhost:26379
```

Things to try first:

- Open Widgets to see each widget.
- Open Catalog, All items for a list with data.
- Open Dashboard (declarative) to compare both ways.

## The UI catalog to open before you design a screen

The styleguide is Kumiko's visual design reference. It shows the pieces an app
can reuse, the states they support, and how the same visual language works in a
custom screen and in a declarative dashboard.

The catalog covers foundations, primitives, widgets, forms, and complete
composition examples. Use it as a design guild: choose an existing primitive
or widget before inventing a new one, then compare the custom and declarative
implementations. App UI guards enforce the same discipline in app repositories.

The declarative board recreations (list, detail, drawer, form, wizard, mobile) live in `samples/apps/ui-walkthrough`, see its section "Design review #3381".

Two widget pages show the same building blocks in two ways:

- **`/widgets`**: the catalog as a custom screen, each widget composed by hand (StatCard grid, uptime and time series charts, status tones, ModeSwitch with DetailList, CollapsibleSection with EmptyState).
- **`/widgets-dashboard`**: the same content **declared** as `r.screen({ type: "dashboard" })` with stat, chart and list panels fed by demo queries. No JSX, labels are i18n keys, and the boot validator checks that every key exists.

## Tests

```bash
cd samples/apps/styleguide && bunx --bun playwright test
```

`e2e/widgets.spec.ts` checks both widget pages (all sections render, ModeSwitch works, dashboard panels show the demo data).
