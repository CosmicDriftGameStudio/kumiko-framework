// @runtime test
// Assert-E2E for the MCP token screens: an admin mints tokens, an MCP client is refused, the hourly
// token-alerts job (run once through the job runner) warns in the bell, the warning opens the token
// log filtered to that token, the token is revoked with a confirmation and the next call shows up as
// "Token wurde widerrufen". Both token screens must fit the viewport without sideways scrolling,
// at 1440x900 next to the open sidebar and as cards at 390x844.
//
// Run: `bun run mcp-flow` from samples/apps/use-all-bundled. SCREENSHOT_DIR=<dir> additionally
// writes the whole sequence as 01.png ... (desktop first, then phone) plus ablauf.md with one line
// per image into <dir>; without it nothing is written.

import { appendFileSync, mkdirSync, rmSync } from "node:fs";
import {
  CLIENT_IP_HEADER,
  CSRF_COOKIE_NAME,
  captureScreenshot,
  expect,
  boundaryGuardedTest as test,
} from "@cosmicdrift/kumiko-testing/e2e";
import {
  type APIRequestContext,
  type Browser,
  type Page,
  request as playwrightRequest,
} from "@playwright/test";
import { loginAsAdmin } from "../e2e/_helpers/login";
import { ADMIN_PASSWORD } from "../src/app/auth-constants";
import { MCP_OWNER, RUN_TOKEN_ALERTS_ROUTE, TENANT_ADMIN_NAME } from "./mcp-constants";

const TOKEN_NAME = "n8n Wachstumsteam";
const REVOKED_BY = `von ${TENANT_ADMIN_NAME}`;
const PHONE_TOKEN_NAME = "Alt-Skript Lager";
const TOKEN_SCREEN = "/tenant-admin/api-tokens-admin";
const LOG_SCREEN = "/tenant-admin/token-access";
const DESKTOP = { width: 1440, height: 900 } as const;
const PHONE = { width: 390, height: 844 } as const;
const BELL =
  'button[aria-label*="achricht"], button[aria-label*="enachricht"], [data-testid*="notification-bell"]';
const MCP_HEADERS = {
  "Content-Type": "application/json",
  Accept: "application/json, text/event-stream",
} as const;

type WriteResponse = { readonly isSuccess?: boolean; readonly data?: Record<string, unknown> };

async function csrfHeader(ctx: APIRequestContext): Promise<Record<string, string>> {
  const { cookies } = await ctx.storageState();
  const value = cookies.find((cookie) => cookie.name === CSRF_COOKIE_NAME)?.value;
  if (value === undefined) throw new Error("no CSRF cookie after login");
  return { "X-CSRF-Token": value };
}

async function write(
  ctx: APIRequestContext,
  type: string,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const res = await ctx.post("/api/write", {
    headers: await csrfHeader(ctx),
    data: { type, payload },
  });
  const body = (await res.json()) as WriteResponse;
  if (!res.ok() || body.isSuccess === false) {
    throw new Error(`${type} -> ${res.status()} ${JSON.stringify(body)}`);
  }
  return body.data ?? {};
}

async function unreadCount(ctx: APIRequestContext): Promise<number> {
  const res = await ctx.post("/api/query", {
    headers: await csrfHeader(ctx),
    data: { type: "channel-in-app:query:unread-count", payload: {} },
  });
  const body = (await res.json()) as { data?: { count?: number } };
  return body.data?.count ?? 0;
}

async function mintToken(
  ctx: APIRequestContext,
  name: string,
  scopes: string[],
  password: string,
): Promise<string> {
  const data = await write(ctx, "personal-access-tokens:write:create", {
    name,
    kind: "mcp",
    scopes,
    expiresInDays: 30,
    currentPassword: password,
  });
  return String(data["token"]);
}

// Both measurements read the live layout: the last cell of every row must end inside the
// viewport, and nothing may be a horizontal scroller with hidden content.
async function expectNoSidewaysScroll(page: Page, viewportWidth: number): Promise<void> {
  const layout = await page.evaluate(() => {
    const right = (selector: string): number[] =>
      Array.from(document.querySelectorAll(selector)).map((el) => el.getBoundingClientRect().right);
    const scrollers = Array.from(document.querySelectorAll("*")).filter(
      (el) =>
        ["auto", "scroll"].includes(getComputedStyle(el).overflowX) &&
        el.scrollWidth > el.clientWidth + 2,
    );
    return {
      cellRight: Math.max(0, ...right("td, [role=cell], th, [role=columnheader]")),
      scrollers: scrollers.length,
    };
  });
  expect(layout.cellRight).toBeLessThanOrEqual(viewportWidth);
  expect(layout.scrollers).toBe(0);
}

async function openPhonePage(browser: Browser, admin: Page): Promise<Page> {
  const context = await browser.newContext({
    viewport: PHONE,
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    storageState: await admin.context().storageState(),
    baseURL: String(test.info().project.use.baseURL),
  });
  return context.newPage();
}

// One numbered image per step, desktop first and then phone; ablauf.md says what each one shows.
function sequenceRecorder(): (
  page: Page,
  device: "Desktop" | "Handy",
  what: string,
) => Promise<void> {
  const dir = process.env["SCREENSHOT_DIR"];
  const active = dir !== undefined && dir !== "";
  if (active) {
    mkdirSync(dir, { recursive: true });
    rmSync(`${dir}/ablauf.md`, { force: true });
  }
  let count = 0;
  return async (page, device, what) => {
    if (!active) return;
    const id = String(++count).padStart(2, "0");
    await captureScreenshot(page, id);
    appendFileSync(`${dir}/ablauf.md`, `${id}.png ${what} (${device})\n`);
  };
}

async function revokeToken(page: Page, name: string, shot: (what: string) => Promise<void>) {
  const row = page.getByRole("row", { name: new RegExp(name) });
  // Phone cards have no rows: the innermost element holding the name and a revoke button is the card.
  const card = page
    .locator("li, article, div")
    .filter({ hasText: name })
    .filter({ has: page.getByRole("button", { name: "Token widerrufen" }) })
    .last();
  const target = (await row.count()) > 0 ? row : card;
  await target.getByRole("button", { name: "Token widerrufen" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(name);
  await shot(`Rückfrage: Token „${name}“ widerrufen?`);
  await dialog.getByRole("button", { name: "Token widerrufen" }).click();
  await expect(page.getByText(new RegExp(`„${name}“ widerrufen\\.`)).first()).toBeVisible();
  await shot(`Erfolgsmeldung nach dem Widerruf von „${name}“`);
  await expect(dialog).toHaveCount(0);
}

test("MCP tokens: refusals warn in the bell, the log opens filtered, a revoked token is refused", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(10 * 60_000);
  const record = sequenceRecorder();
  await page.setViewportSize(DESKTOP);
  await loginAsAdmin(page);
  const admin = page.request;
  const sabine = TENANT_ADMIN_NAME;

  // Sabine never touches the language switcher: her browser is German, and the app stores
  // that language on her user at first sign-in, so the job writes her warning in German.
  await page.goto("/tenant-admin");
  await expect(page.getByRole("link", { name: "Zugriffstokens" })).toBeVisible();

  const owner = await playwrightRequest.newContext({ baseURL });
  const login = await owner.post("/api/auth/login", {
    data: { email: MCP_OWNER.email, password: MCP_OWNER.password },
    headers: { [CLIENT_IP_HEADER]: "203.0.113.31" },
  });
  expect(login.ok()).toBe(true);

  await mintToken(admin, "Buchhaltungs-Export", ["ledger:read"], ADMIN_PASSWORD);
  const adminToken = await mintToken(admin, "Claude Desktop Sabine", ["tags:read"], ADMIN_PASSWORD);
  const phoneToken = await mintToken(admin, PHONE_TOKEN_NAME, ["tags:read"], ADMIN_PASSWORD);
  const ownerToken = await mintToken(owner, TOKEN_NAME, ["tags:read"], MCP_OWNER.password);

  const mcp = await playwrightRequest.newContext({ baseURL });
  let nextId = 1;
  const rpc = async (token: string, method: string, params: unknown, origin?: string) => {
    const res = await mcp.post("/api/mcp", {
      headers: {
        ...MCP_HEADERS,
        Authorization: `Bearer ${token}`,
        ...(origin !== undefined && { Origin: origin }),
      },
      data: { jsonrpc: "2.0", id: nextId++, method, params },
    });
    return { status: res.status(), text: await res.text() };
  };
  const init = {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "e2e-client", version: "1" },
  };
  for (const token of [adminToken, ownerToken, phoneToken]) {
    await rpc(token, "initialize", init);
    await rpc(token, "tools/list", {});
    for (const tool of ["list_tag", "list_tag-assignment"]) {
      await rpc(token, "tools/call", { name: tool, arguments: {} });
    }
  }
  // 30 calls of a tool the token's scope does not cover trip the 20 per hour alert threshold.
  for (let i = 0; i < 30; i++) {
    await rpc(ownerToken, "tools/call", { name: "list_account", arguments: {} });
  }
  for (let i = 0; i < 6; i++) {
    await rpc(ownerToken, "tools/list", {}, "https://fremde-seite.example");
  }

  const run = await mcp.post(RUN_TOKEN_ALERTS_ROUTE, { data: {} });
  expect(run.status()).toBe(200);
  await expect.poll(() => unreadCount(admin), { timeout: 60_000 }).toBeGreaterThan(0);

  // Desktop: the warning names the token and opens the token log filtered to it.
  const desk = (what: string) => record(page, "Desktop", `${sabine} ${what}`);
  await page.goto("/tenant-admin");
  await page.locator(BELL).first().click();
  const warning = page.getByText(new RegExp(`${TOKEN_NAME}: \\d+ Zugriffe abgelehnt`)).first();
  await expect(warning).toBeVisible();
  await desk("sieht die Warnung in der Glocke");
  await warning.click();
  await expect(page).toHaveURL(new RegExp(LOG_SCREEN));
  await expect(page.getByRole("button", { name: /Token$/ })).toBeVisible();
  const refusedRow = page.getByRole("row", { name: /list_account/ }).first();
  await expect(refusedRow).toBeVisible();
  await expect(page.getByRole("row", { name: /Claude Desktop Sabine/ })).toHaveCount(0);
  await expectNoSidewaysScroll(page, DESKTOP.width);
  await desk("tippt die Warnung an: Protokoll, gefiltert auf das Token");

  // The row action leads from the log to the same token in the token list.
  await refusedRow
    .getByRole("link", { name: "Token verwalten" })
    .or(refusedRow.getByRole("button", { name: "Token verwalten" }))
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(TOKEN_SCREEN));
  await expect(page.getByRole("row", { name: new RegExp(TOKEN_NAME) })).toBeVisible();
  await expectNoSidewaysScroll(page, DESKTOP.width);
  await desk("wählt „Token verwalten“: Token-Liste, gefiltert auf das Token");

  await revokeToken(page, TOKEN_NAME, (what) => desk(what));
  await page.reload();
  const revokedRow = page.getByRole("row", { name: new RegExp(TOKEN_NAME) });
  // One "Widerrufen" column: the date on the first line, "von <name>" on the second.
  await expect(revokedRow).toContainText(REVOKED_BY);
  await expectNoSidewaysScroll(page, DESKTOP.width);
  await desk("sieht in der Liste „Widerrufen“ mit Datum und „von“");

  await page.getByRole("button", { name: "Alle Tokens widerrufen" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await desk("sieht die Rückfrage „Alle widerrufen“ und bricht ab");
  await page.getByRole("dialog").getByRole("button", { name: "Abbrechen" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  expect((await rpc(ownerToken, "tools/call", { name: "list_tag", arguments: {} })).status).toBe(
    401,
  );
  await page.goto(LOG_SCREEN);
  await expect(page.getByText("Token wurde widerrufen").first()).toBeVisible();
  await expectNoSidewaysScroll(page, DESKTOP.width);
  await desk("sieht im Protokoll den Folgeaufruf: „Token wurde widerrufen“");

  // Phone: the same sequence as cards, this time revoking a second token so the single revoke is real.
  const phone = await openPhonePage(browser, page);
  const hand = (what: string) => record(phone, "Handy", `${sabine} ${what}`);
  await phone.goto("/tenant-admin");
  await phone.locator(BELL).first().click();
  const phoneWarning = phone
    .getByText(new RegExp(`${TOKEN_NAME}: \\d+ Zugriffe abgelehnt`))
    .first();
  await expect(phoneWarning).toBeVisible();
  await hand("sieht die Warnung in der Glocke");
  await phoneWarning.click();
  await expect(phone).toHaveURL(new RegExp(LOG_SCREEN));
  await expect(phone.getByText("list_account").first()).toBeVisible();
  await expectNoSidewaysScroll(phone, PHONE.width);
  await hand("tippt die Warnung an: Protokoll, gefiltert auf das Token");

  await phone
    .locator("li, article, div")
    .filter({ hasText: "list_account" })
    .getByRole("button", { name: "Token verwalten" })
    .or(phone.getByRole("link", { name: "Token verwalten" }))
    .first()
    .click();
  await expect(phone).toHaveURL(new RegExp(TOKEN_SCREEN));
  await expectNoSidewaysScroll(phone, PHONE.width);
  await hand("wählt „Token verwalten“: Token-Liste, gefiltert auf das Token");

  // Reset the token filter chip, then revoke the second token.
  await phone
    .getByRole("button", { name: /Zurücksetzen/ })
    .first()
    .click();
  await expect(phone.getByText(PHONE_TOKEN_NAME).first()).toBeVisible();
  await expectNoSidewaysScroll(phone, PHONE.width);
  await revokeToken(phone, PHONE_TOKEN_NAME, hand);
  await phone.reload();
  await expect(phone.getByText(REVOKED_BY).first()).toBeVisible();
  await expectNoSidewaysScroll(phone, PHONE.width);
  await hand("sieht in der Liste „Widerrufen“ mit Datum und „von“");

  expect((await rpc(phoneToken, "tools/call", { name: "list_tag", arguments: {} })).status).toBe(
    401,
  );
  await phone.goto(LOG_SCREEN);
  await expect(phone.getByText("Token wurde widerrufen").first()).toBeVisible();
  await expectNoSidewaysScroll(phone, PHONE.width);
  await hand("sieht im Protokoll den Folgeaufruf: „Token wurde widerrufen“");
});
