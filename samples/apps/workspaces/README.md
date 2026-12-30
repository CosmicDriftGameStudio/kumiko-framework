# Workspaces

One app for admins, dispatchers and drivers: each role gets its own menu and screens.

Demo of `WorkspaceShell` — the alternative to `DefaultAppShell` for
multi-persona apps. A user sees different "workspaces" depending on
their role (admin / dispatch / driver), each with its own sidebar nav.
The active workspace lives in the URL (`/<workspace>/<screen>`) so
bookmarks, reloads, and shared links land on the same surface.

Plus: cross-feature membership — a nav from the `demo-driver` feature
belongs to the `driver` workspace owned by the `demo` feature. The
server registry resolves the merge, the browser loads the assembled
AppSchema itself via the authenticated `GET /api/schema`.

## Start

You see an order app with one menu per role: admin, dispatch and driver.

From the repo root:

```bash
bun install
docker compose up -d --wait postgres redis
cd samples/apps/workspaces
bun run dev
```

Open [http://localhost:4174](http://localhost:4174). Sign in as `admin@kumiko.dev` with password `kumiko-admin`.

Port 15432 or 16379 already taken? Start the containers on other ports and tell the app where they are:

```bash
KUMIKO_PG_PORT=25432 KUMIKO_REDIS_PORT=26379 docker compose up -d --wait postgres redis
export TEST_DATABASE_URL=postgresql://kumiko:kumiko@localhost:25432/kumiko_test
export REDIS_URL=redis://localhost:26379
```

Things to try first:

- Create an order with New order.
- Switch the workspace above the menu and watch the menu and address change.

The admin has the `Admin` role and sees all three workspaces. Specialized roles
(Dispatcher, Driver) would only see their own. The `access.roles` settings of the
workspaces in `feature.ts` control this.

## What to try

**Workspace switch**

- Three workspaces: System Admin, Cockpit and Driver.
- Clicking switches → URL is rewritten to `/dispatch/order-list`,
  sidebar navs filter to the members of the active workspace.

**Cross-feature nav**

- Click the "Driver" workspace → you see "New Order" (from `demo`) +
  "My Tour" (from `demo-driver`). Both features each register a nav,
  and the engine merges them into the Driver workspace.

**Default resolution**

- URL without a workspace segment → lands on `admin` (default-flagged).
- URL with an unknown workspace → falls back to default.
- URL with `/admin` (no screen) → auto-fills the first nav member.

**URL = source of truth**

- Reload mid-`dispatch`-workspace → stays there.
- Browser back after a workspace switch → returns to the previous
  workspace (replaceState is used for initial fills, pushState for
  user clicks).

## Tests

```bash
# Unit (registry compose)
bun test

# Playwright E2E
bun kumiko test e2e samples/apps/workspaces
```
