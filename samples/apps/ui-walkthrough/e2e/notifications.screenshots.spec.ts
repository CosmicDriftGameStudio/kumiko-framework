// @runtime test
// Anna Berger works in two administrations. The walk-through follows her through the notification
// screens: the bell, her settings, Thomas's team default, her devices and the mail's unsubscribe
// page. Runs only with SCREENSHOT_DIR set; every picture also exists in a phone-sized variant.
// The tests build on each other (Thomas's fixed default, Anna's choices), so they run in order.

import {
  CLIENT_IP_HEADER,
  captureScreenshot,
  expect,
  syntheticClientIpFor,
  boundaryGuardedTest as test,
} from "@cosmicdrift/kumiko-testing/e2e";
import type { APIRequestContext, Browser, BrowserContext, Page } from "@playwright/test";
import { NOTICES_PASSWORD, NOTICES_PEOPLE, NOTICES_TENANTS } from "../src/app/auth-constants";
import { signUnsubscribeLinkToken } from "./_helpers/unsubscribe-token";

const DESKTOP = { width: 1440, height: 900 } as const;
const PHONE = { width: 390, height: 844 } as const;
const ACTION_REQUIRED_QN = "notices:notify:action-required";
const SECURITY_QN = "auth-email-password:notify:password-reset";
const ANDROID_AGENT =
  "Mozilla/5.0 (Linux; Android 14; SM-X110) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const IPHONE_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";

test.use({ locale: "de-DE", viewport: DESKTOP });
test.describe.configure({ mode: "serial" });

// The last menu entry is cut off while the sidebar sits at its top, so scroll every scrollable
// element on the left edge to its end before the picture.
async function scrollSidebarToEnd(page: Page): Promise<void> {
  await page.evaluate(() => {
    for (const el of document.querySelectorAll<HTMLElement>("*")) {
      const { overflowY } = getComputedStyle(el);
      const scrollable = overflowY === "auto" || overflowY === "scroll";
      if (scrollable && el.scrollHeight > el.clientHeight && el.getBoundingClientRect().left < 20) {
        el.scrollTop = el.scrollHeight;
      }
    }
  });
}

async function shot(page: Page, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await scrollSidebarToEnd(page);
  await captureScreenshot(page, name);
  await page.setViewportSize(PHONE);
  await page.evaluate(() => document.fonts.ready);
  await captureScreenshot(page, `${name}-mobil`);
  await page.setViewportSize(DESKTOP);
}

// The end of a substitute entry in the form's own format, relative to the day the pictures are taken.
function daysFromToday(days: number): string {
  return new Date(Date.now() + days * 24 * 3600 * 1000).toLocaleDateString("de-DE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

type LoggedIn = { readonly userId: string; readonly csrf: string };

async function login(request: APIRequestContext, email: string): Promise<LoggedIn> {
  const res = await request.post("/api/auth/login", {
    data: { email, password: NOTICES_PASSWORD },
    headers: { [CLIENT_IP_HEADER]: syntheticClientIpFor(email) },
  });
  expect(res.ok()).toBe(true);
  const body: { user: { id: string } } = await res.json();
  const csrf =
    (await request.storageState()).cookies.find((c) => c.name === "kumiko_csrf")?.value ?? "";
  return { userId: body.user.id, csrf };
}

async function registerDevice(
  browser: Browser,
  email: string,
  device: {
    readonly name: string;
    readonly permission: "granted" | "denied";
    readonly platform: "ios" | "android";
  },
): Promise<BrowserContext> {
  const context = await browser.newContext({
    userAgent: device.platform === "ios" ? IPHONE_AGENT : ANDROID_AGENT,
    locale: "de-DE",
  });
  const { csrf } = await login(context.request, email);
  const res = await context.request.post("/api/write", {
    headers: { "x-csrf-token": csrf },
    data: {
      type: "channel-push:write:register-device",
      payload: {
        platform: device.platform,
        permission: device.permission,
        deviceName: device.name,
        ...(device.permission === "granted" && { token: `ExponentPushToken[${device.name}]` }),
      },
    },
  });
  expect(res.ok()).toBe(true);
  return context;
}

const SETTINGS_PAGE_HEIGHT = 1100;

async function setTeamDefault(
  request: APIRequestContext,
  csrf: string,
  state: { readonly mode: "when-unread" | null; readonly locked: boolean },
): Promise<void> {
  const res = await request.post("/api/write", {
    headers: { "x-csrf-token": csrf },
    data: {
      type: "delivery:write:set-policy",
      payload: { category: "action-required", channel: "email", ...state },
    },
  });
  expect(res.ok()).toBe(true);
}

async function setOwnMail(
  request: APIRequestContext,
  csrf: string,
  tenantId: string,
  mode: "when-unread" | "never" | "default",
): Promise<void> {
  const res = await request.post("/api/write", {
    headers: { "x-csrf-token": csrf },
    data: {
      type: "delivery:write:set-preference",
      payload: {
        notificationType: "category:action-required",
        channel: "email",
        mode,
        scope: "all-memberships",
        tenantIds: [tenantId],
      },
    },
  });
  expect(res.ok()).toBe(true);
}

type Phones = { readonly close: () => Promise<void> };

// Anna's browser is the current device; every other session is ended first, so the list shows
// exactly this browser, the iPhone and the tablet.
async function signInPhones(
  page: Page,
  browser: Browser,
): Promise<{ anna: LoggedIn; phones: Phones }> {
  const anna = await login(page.request, NOTICES_PEOPLE.anna.email);
  const others = await page.request.post("/api/write", {
    headers: { "x-csrf-token": anna.csrf },
    data: { type: "channel-push:write:sign-out-other-devices", payload: {} },
  });
  expect(others.ok()).toBe(true);
  const iphone = await registerDevice(browser, NOTICES_PEOPLE.anna.email, {
    name: "iPhone 15",
    permission: "granted",
    platform: "ios",
  });
  const tablet = await registerDevice(browser, NOTICES_PEOPLE.anna.email, {
    name: "Galaxy Tab A9",
    permission: "denied",
    platform: "android",
  });
  return {
    anna,
    phones: {
      close: async () => {
        await iphone.close();
        await tablet.close();
      },
    },
  };
}

async function clearTeamDefaultAsThomas(browser: Browser): Promise<void> {
  const context = await browser.newContext({ locale: "de-DE" });
  const thomas = await login(context.request, NOTICES_PEOPLE.thomas.email);
  await setTeamDefault(context.request, thomas.csrf, { mode: null, locked: false });
  await context.close();
}

async function openSettings(page: Page): Promise<void> {
  await page.goto("/notification-settings");
  await expect(page.locator("#notification-action-required-email")).toBeVisible();
}

test("bell lists the messages of both administrations", async ({ page }) => {
  const { berger, nord } = NOTICES_TENANTS;
  await login(page.request, NOTICES_PEOPLE.anna.email);
  await page.goto("/");
  const bell = page.locator('[data-kumiko-layout="notification-bell"]');
  await expect(page.locator('[data-kumiko-layout="notification-bell-badge"]')).toBeVisible();
  await shot(page, "glocke-zaehler");
  await bell.click();
  await expect(page.getByText(berger.tenantName).first()).toBeVisible();
  await expect(page.getByText(nord.tenantName).first()).toBeVisible();
  await shot(page, "w1");

  await page.getByText("Handwerker Am Markt 3").first().click();
  await expect(page.getByText(nord.tenantName).first()).toBeVisible();
  await shot(page, "nachricht-angetippt");
});

test("bell keeps a resolved message in the list", async ({ page }) => {
  const anna = await login(page.request, NOTICES_PEOPLE.anna.email);
  const write = async (type: string, payload: Record<string, unknown>): Promise<void> => {
    const res = await page.request.post("/api/write", {
      headers: { "x-csrf-token": anna.csrf },
      data: { type, payload },
    });
    expect(res.ok()).toBe(true);
  };
  const send = (title: string, detail: string, subjectKey?: string): Promise<void> =>
    write("notices:write:notice:send", {
      to: anna.userId,
      kind: "action-required",
      title,
      detail,
      firstName: "Anna",
      buttonLabel: "Ansehen",
      ...(subjectKey !== undefined && { subjectKey }),
    });

  // Everything from the earlier cases counts as read, so the counter shows only the open message.
  await write("channel-in-app:write:mark-all-read", {});
  await send(
    "Freigabe Rechnung Elektro Brandt",
    "Bitte bis Freitag prüfen",
    "approval:brandt-2026",
  );
  await send("Frist in 5 Tagen: Heizkostenabrechnung Gartenweg 2", "Unterlagen fehlen noch");
  await write("notices-resolve:write:notice:resolve", { subjectKey: "approval:brandt-2026" });

  await page.goto("/");
  const badge = page.locator('[data-kumiko-layout="notification-bell-badge"]');
  await expect(badge).toHaveText("1");
  await page.locator('[data-kumiko-layout="notification-bell"]').click();
  const resolvedRow = page.getByRole("button", { name: /Freigabe Rechnung Elektro Brandt/ });
  const openRow = page.getByRole("button", { name: /Heizkostenabrechnung Gartenweg 2/ });
  await expect(resolvedRow.getByText(/^Erledigt, .+ Uhr$/)).toBeVisible();
  await expect(resolvedRow).not.toHaveAttribute("data-unread", "true");
  await expect(openRow).toHaveAttribute("data-unread", "true");
  await expect(openRow.getByText(/Erledigt/)).toHaveCount(0);
  await shot(page, "glocke-erledigt");
});

test("settings apply to both administrations", async ({ page, browser }) => {
  await clearTeamDefaultAsThomas(browser);
  const { phones } = await signInPhones(page, browser);
  await openSettings(page);
  await shot(page, "w2");
  await page.setViewportSize({ width: DESKTOP.width, height: SETTINGS_PAGE_HEIGHT });
  await scrollSidebarToEnd(page);
  await captureScreenshot(page, "w2-ganze-seite");
  await page.setViewportSize(DESKTOP);
  await page.locator("#notification-action-required-email").click();
  await shot(page, "w3");
  await page.getByRole("option", { name: /Nur wenn ungelesen/ }).click();
  await expect(page.getByText("Gespeichert für beide Verwaltungen", { exact: true })).toBeVisible();
  await shot(page, "w4");
  await phones.close();
});

test("settings for one administration only", async ({ page }) => {
  const { nord } = NOTICES_TENANTS;
  await login(page.request, NOTICES_PEOPLE.anna.email);
  await openSettings(page);
  await page.locator("#notification-scope").click();
  await page.getByRole("option", { name: new RegExp(`Nur ${nord.tenantName}`) }).click();
  await page.locator("#notification-action-required-email").click();
  await page.getByRole("option", { name: /^Sofort/ }).click();
  await expect(
    page.getByText(`Gespeichert, nur für ${nord.tenantName}`, { exact: true }),
  ).toBeVisible();
  await shot(page, "w8");
});

test("team default: empty, then fixed for everyone", async ({ browser }) => {
  const context = await browser.newContext({ locale: "de-DE", viewport: DESKTOP });
  const page = await context.newPage();
  const thomas = await login(context.request, NOTICES_PEOPLE.thomas.email);
  const emailChoice = page.locator("#team-action-required-email");
  const changeSwitch = page.locator("#team-action-required-change");

  await setTeamDefault(context.request, thomas.csrf, { mode: null, locked: false });
  await page.goto("/team-notification-settings");
  await expect(emailChoice).toBeVisible();
  await shot(page, "t1");

  // The default is chosen beforehand, so only the "fix it" toast is on screen in the picture.
  await setTeamDefault(context.request, thomas.csrf, { mode: "when-unread", locked: false });
  await page.reload();
  await expect(emailChoice).toBeVisible();
  await changeSwitch.click();
  await expect(page.getByText(/Weniger kann niemand wählen/).first()).toBeVisible();
  await shot(page, "t2");

  await page.reload();
  await expect(emailChoice).toBeVisible();
  const whoChanged = page.getByRole("button", { name: /selbst etwas geändert|mehr gewählt/ });
  for (const button of await whoChanged.all()) await button.click();
  await expect(page.getByText(/Jonas Berger „Sofort“/).first()).toBeVisible();
  await shot(page, "t2-namen");
  await context.close();
});

test("an own choice stands next to what the team has", async ({ page, browser }) => {
  const { berger } = NOTICES_TENANTS;
  const context = await browser.newContext({ locale: "de-DE", viewport: DESKTOP });
  const thomas = await login(context.request, NOTICES_PEOPLE.thomas.email);
  await setTeamDefault(context.request, thomas.csrf, { mode: "when-unread", locked: false });
  const anna = await login(page.request, NOTICES_PEOPLE.anna.email);
  await setOwnMail(page.request, anna.csrf, berger.tenantId, "never");
  await openSettings(page);
  await page.locator("#notification-scope").click();
  await page.getByRole("option", { name: new RegExp(`Nur ${berger.tenantName}`) }).click();
  await expect(page.getByText("Im Team gilt: Nur wenn ungelesen")).toBeVisible();
  await shot(page, "eigene-neben-team");
  // The menu group, over a default that everyone may still change.
  const menuPage = await context.newPage();
  await menuPage.goto("/team-notification-settings");
  await menuPage.getByRole("link", { name: "Vertretungen" }).scrollIntoViewIfNeeded();
  await menuPage.evaluate(() => document.fonts.ready);
  await captureScreenshot(menuPage, "menue");
  // The next test looks at the fixed default without an own choice.
  await setOwnMail(page.request, anna.csrf, berger.tenantId, "default");
  await setTeamDefault(context.request, thomas.csrf, { mode: "when-unread", locked: true });
  await context.close();
});

test("the fixed default shows in Anna's settings", async ({ page }) => {
  const { berger } = NOTICES_TENANTS;
  await login(page.request, NOTICES_PEOPLE.anna.email);
  await openSettings(page);
  await expect(page.getByText(/festgelegt von Thomas Berger/).first()).toBeVisible();
  await shot(page, "w2-verschieden");
  await page.locator("#notification-scope").click();
  await page.getByRole("option", { name: new RegExp(`Nur ${berger.tenantName}`) }).click();
  await expect(page.getByText(/Festgelegt von Thomas Berger/).first()).toBeVisible();
  await shot(page, "t3");
  await page.locator("#notification-action-required-email").click();
  await expect(page.getByRole("option", { name: /^Nie/ })).toHaveAttribute("aria-disabled", "true");
  await shot(page, "t3-auswahl");
});

test("the team view of one role under the fixed default", async ({ page }) => {
  await login(page.request, NOTICES_PEOPLE.thomas.email);
  await page.goto("/team-notification-settings");
  await page.getByLabel("Gilt für").click();
  await page.getByRole("option", { name: /Praktikum/ }).click();
  await expect(page.getByText(/Für alle festgelegt/).first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await captureScreenshot(page, "team-rolle");
  await page.setViewportSize(PHONE);
  await page.evaluate(() => document.fonts.ready);
  await captureScreenshot(page, "team-rolle-handy");
});

test("a new substitute entry proposes a person", async ({ page }) => {
  await login(page.request, NOTICES_PEOPLE.anna.email);
  await page.goto("/delivery-absences");
  await page.getByRole("button", { name: "Vertretung eintragen" }).first().click();
  await expect(page.getByText("Wer ist weg")).toBeVisible();
  await expect(page.getByText("Jonas Berger").first()).toBeVisible();
  await expect(page.getByText("Ab heute heißt: gilt sofort.")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await captureScreenshot(page, "vertretung-vorschlag");
  await page.getByRole("textbox", { name: "bis (einschließlich)" }).fill(daysFromToday(10));
  await captureScreenshot(page, "vertretung-neu");
  await page.setViewportSize(PHONE);
  await page.evaluate(() => document.fonts.ready);
  await captureScreenshot(page, "vertretung-neu-handy");
});

test("devices: three, one signed out", async ({ page, browser }) => {
  const { phones } = await signInPhones(page, browser);

  await page.goto("/my-devices");
  await expect(page.getByText("Galaxy Tab A9")).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: /Abmelden/ })).toHaveCount(2);
  await shot(page, "w9");
  await page
    .getByRole("listitem")
    .filter({ hasText: "Galaxy Tab A9" })
    .getByRole("button", { name: "Abmelden" })
    .click();
  await shot(page, "w10");
  await page.getByRole("dialog").getByRole("button", { name: "Abmelden" }).click();
  // The toast is a listitem with the device name too, and an open dialog hides the list from getByRole.
  await expect(page.getByText("Galaxy Tab A9 ist abgemeldet.", { exact: true })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("main").getByRole("listitem").filter({ hasText: "Galaxy Tab A9" }),
  ).toHaveCount(0);
  await shot(page, "w11");
  await phones.close();
});

test("the mail's unsubscribe page", async ({ browser }) => {
  const { berger, nord } = NOTICES_TENANTS;
  const context = await browser.newContext({ locale: "de-DE", viewport: DESKTOP });
  const { userId, csrf } = await login(context.request, NOTICES_PEOPLE.anna.email);
  // The undo button names the value from before, so the mail under test is an "only if unread" one.
  await setOwnMail(context.request, csrf, nord.tenantId, "when-unread");
  const link = (tenantId: string, notificationType: string): string =>
    `/api/delivery/unsubscribe?token=${encodeURIComponent(
      signUnsubscribeLinkToken({ locale: "de", subscriber: userId, tenantId, notificationType }),
    )}`;
  const mailPage = await context.newPage();
  await mailPage.goto(link(nord.tenantId, ACTION_REQUIRED_QN));
  await shot(mailPage, "w6");
  await mailPage.getByRole("button", { name: "Nicht mehr per E-Mail" }).click();
  await expect(
    mailPage.getByRole("heading", { name: /kommt nicht mehr per E-Mail/ }),
  ).toBeVisible();
  await shot(mailPage, "w7");
  await mailPage.getByRole("button", { name: /^Wieder einschalten/ }).click();
  await expect(mailPage.getByRole("heading", { name: "Wieder angemeldet" })).toBeVisible();
  await shot(mailPage, "abbestellen-wieder-eingeschaltet");
  await mailPage.goto(link(berger.tenantId, SECURITY_QN));
  await expect(
    mailPage.getByRole("heading", { name: "Diese E-Mails kommen weiter" }),
  ).toBeVisible();
  await shot(mailPage, "abbestellen-kommt-weiter");
  await mailPage.goto(link(berger.tenantId, ACTION_REQUIRED_QN));
  await expect(
    mailPage.getByText(/Aus dieser Verwaltung kommen diese E-Mails weiter/),
  ).toBeVisible();
  await expect(
    mailPage.getByText(/^Aus deinen anderen Verwaltungen kommen sie dann nicht mehr/),
  ).toBeVisible();
  await shot(mailPage, "abbestellen-hier-fest");
  await mailPage.getByRole("button", { name: "Nicht mehr per E-Mail" }).click();
  await expect(
    mailPage.getByText(/^Aus deinen anderen Verwaltungen kommen sie nicht mehr/),
  ).toBeVisible();
  await shot(mailPage, "abbestellt-hier-fest");
  await context.close();
});
