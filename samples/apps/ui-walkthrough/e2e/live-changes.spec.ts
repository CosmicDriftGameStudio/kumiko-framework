// @runtime test
// Two people work in the Lindner tenant at once. Marion Schreiber (the real browser page) has a
// screen open; Jens Brandt changes the same data through the HTTP API with his own session.
// Each test asserts what Marion sees, and with LIVE_SHOTS_DIR set it also writes the pictures of
// the story (before the change, after it) for the acceptance page.

import { join } from "node:path";
import {
  CSRF_COOKIE_NAME,
  expect,
  boundaryGuardedTest as test,
} from "@cosmicdrift/kumiko-testing/e2e";
import type { Browser, Page } from "@playwright/test";
import { z } from "zod";
import { LIVE_CLERK, LIVE_MANAGER, LIVE_PASSWORD } from "../src/app/auth-constants";
import { loginAs } from "./_helpers/login";

const DESKTOP = { width: 1280, height: 800 } as const;
const PHONE = { width: 390, height: 844 } as const;
const SHOTS_DIR = process.env["LIVE_SHOTS_DIR"];

test.use({ locale: "de-DE", viewport: DESKTOP });
// All tests change the leases of one tenant, and each one would see the others' rows come and go.
test.describe.configure({ mode: "default" });

type LeaseInput = {
  readonly mieter: string;
  readonly einheit: string;
  readonly liegenschaft: string;
  readonly beginn: string;
  readonly miete: number;
  readonly kuendigungsfrist?: string;
  readonly status?: "active" | "terminated";
  readonly ende?: string;
};

const savedRecordSchema = z.object({ data: z.object({ id: z.string() }) });
const leaseSchema = z.object({
  data: z.object({
    version: z.number(),
    einheit: z.string().nullable(),
    liegenschaft: z.string().nullable(),
    kuendigungsfrist: z.string().nullable(),
  }),
});

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS_DIR === undefined) return;
  await page.screenshot({ path: join(SHOTS_DIR, name), animations: "disabled" });
}

async function shotOnPhone(page: Page, name: string): Promise<void> {
  if (SHOTS_DIR === undefined) return;
  await page.setViewportSize(PHONE);
  await shot(page, name);
  await page.setViewportSize(DESKTOP);
}

// The second person: own browser context, own session, talks to the API only.
async function withClerk(
  browser: Browser,
  baseURL: string | undefined,
  scenario: (clerk: Clerk) => Promise<void>,
): Promise<void> {
  const context = await browser.newContext({ baseURL: baseURL ?? "" });
  const created: string[] = [];
  try {
    const login = await context.request.post("/api/auth/login", {
      data: { email: LIVE_CLERK.email, password: LIVE_PASSWORD },
    });
    expect(login.ok(), await login.text()).toBe(true);
    const csrf = (await context.cookies()).find(
      (cookie) => cookie.name === CSRF_COOKIE_NAME,
    )?.value;
    if (csrf === undefined) throw new Error(`no ${CSRF_COOKIE_NAME} cookie after the login`);
    const headers = { "X-CSRF-Token": csrf };

    const call = async (endpoint: "write" | "query", type: string, payload: object) => {
      const res = await context.request.post(`/api/${endpoint}`, {
        data: { type, payload },
        headers,
      });
      expect(res.ok(), `${type}: ${await res.text()}`).toBe(true);
      return res.json();
    };
    const readLease = async (id: string) =>
      leaseSchema.parse(await call("query", "rental:query:lease:detail", { id })).data;

    const clerk: Clerk = {
      async createLease(input) {
        const { data } = savedRecordSchema.parse(
          await call("write", "rental:write:lease:create", {
            mieter: input.mieter,
            einheit: input.einheit,
            liegenschaft: input.liegenschaft,
            beginn: input.beginn,
            ...(input.ende !== undefined && { ende: input.ende }),
            status: input.status ?? "active",
            grundmiete: { amount: input.miete * 100, currency: "EUR" },
            kuendigungsfrist: input.kuendigungsfrist ?? "3 Monate",
            zahltag: 3,
          }),
        );
        created.push(data.id);
        return data.id;
      },
      async updateLease(id, changes) {
        const { version } = await readLease(id);
        await call("write", "rental:write:lease:update", { id, version, changes });
      },
      async deleteLease(id) {
        await call("write", "rental:write:lease:delete", { id });
        created.splice(created.indexOf(id), 1);
      },
      readLease,
      async addParty(leaseId, name, rolle) {
        await call("write", "rental:write:lease-party:create", { lease: leaseId, name, rolle });
      },
      async addNote(leaseId, body) {
        await call("write", "notes-history:write:add-note", {
          entityType: "lease",
          entityId: leaseId,
          body,
        });
      },
    };

    try {
      await scenario(clerk);
    } finally {
      for (const id of [...created]) await clerk.deleteLease(id);
    }
  } finally {
    await context.close();
  }
}

type Clerk = {
  createLease(input: LeaseInput): Promise<string>;
  updateLease(id: string, changes: Record<string, unknown>): Promise<void>;
  deleteLease(id: string): Promise<void>;
  readLease(id: string): Promise<z.infer<typeof leaseSchema>["data"]>;
  addParty(leaseId: string, name: string, rolle: string): Promise<void>;
  addNote(leaseId: string, body: string): Promise<void>;
};

const fieldInput = (page: Page, field: string) =>
  page.getByTestId(`field-${field}`).locator("input, textarea");
const cellOf = (page: Page, id: string, field: string) => page.getByTestId(`cell-${id}-${field}`);
const rowOf = (page: Page, id: string) => page.getByTestId(`row-${id}`);

async function rowTop(page: Page, id: string): Promise<number> {
  const box = await rowOf(page, id).boundingBox();
  if (box === null) throw new Error(`row ${id} is not on screen`);
  return box.y;
}

test("form: fields the person did not touch take the other person's value", async ({
  page,
  browser,
  baseURL,
}) => {
  await withClerk(browser, baseURL, async (clerk) => {
    const id = await clerk.createLease({
      mieter: "Familie Schmitt",
      einheit: "WE 4, 2. OG rechts",
      liegenschaft: "Birkenweg 9",
      beginn: "2025-06-01",
      miete: 910,
    });
    await loginAs(page, LIVE_MANAGER.email, LIVE_PASSWORD);
    await page.goto(`/lease-edit/${id}`);
    const frist = fieldInput(page, "kuendigungsfrist");
    await expect(fieldInput(page, "einheit")).toHaveValue("WE 4, 2. OG rechts");
    await frist.fill("6 Monate zum Quartalsende");
    await expect(page.getByTestId("render-edit-live-notice")).toHaveCount(0);
    await shot(page, "01-formular-vorher.png");

    await clerk.updateLease(id, { einheit: "WE 4, 2. OG links", liegenschaft: "Birkenweg 9a" });

    const notice = page.getByTestId("render-edit-live-notice");
    await expect(notice).toContainText("Inzwischen geändert");
    await expect(notice).toContainText("Einheit");
    await expect(notice).toContainText("Liegenschaft");
    await expect(notice).not.toContainText("Kündigungsfrist");
    await expect(notice).toBeInViewport();
    await expect(fieldInput(page, "einheit")).toHaveValue("WE 4, 2. OG links");
    await expect(fieldInput(page, "liegenschaft")).toHaveValue("Birkenweg 9a");
    await expect(frist).toHaveValue("6 Monate zum Quartalsende");
    await expect(frist).toBeFocused();
    await shot(page, "02-formular-nachher.png");

    await page.getByTestId("render-edit-submit").click();
    await expect(page.getByTestId("render-list-table")).toBeVisible();
    await expect
      .poll(async () => {
        const saved = await clerk.readLease(id);
        return [saved.einheit, saved.liegenschaft, saved.kuendigungsfrist];
      })
      .toEqual(["WE 4, 2. OG links", "Birkenweg 9a", "6 Monate zum Quartalsende"]);
  });
});

test("form: a field both changed keeps the input, shows the other value and must be decided before saving", async ({
  page,
  browser,
  baseURL,
}) => {
  await withClerk(browser, baseURL, async (clerk) => {
    const id = await clerk.createLease({
      mieter: "Dr. Hannah Albers",
      einheit: "Praxis 1. OG",
      liegenschaft: "Hafenstraße 31",
      beginn: "2024-04-01",
      miete: 1380,
      kuendigungsfrist: "3 Monate",
    });
    await loginAs(page, LIVE_MANAGER.email, LIVE_PASSWORD);
    await page.goto(`/lease-edit/${id}`);
    const frist = fieldInput(page, "kuendigungsfrist");
    await expect(frist).toHaveValue("3 Monate");
    await frist.fill("6 Monate");
    await shot(page, "03-konflikt-vorher.png");

    await clerk.updateLease(id, { kuendigungsfrist: "1 Monat", einheit: "Praxis 2. OG" });

    const notice = page.getByTestId("render-edit-live-notice");
    await expect(notice).toContainText("Inzwischen geändert");
    await expect(notice).toContainText("Kündigungsfrist");
    await expect(notice).toContainText("Einheit");
    await expect(notice).toBeInViewport();
    await expect(frist).toHaveValue("6 Monate");
    await expect(fieldInput(page, "einheit")).toHaveValue("Praxis 2. OG");
    await expect(page.getByTestId("render-edit-live-theirs-kuendigungsfrist")).toHaveText(
      "Von jemand anderem geändert in: 1 Monat",
    );
    await expect(page.getByTestId("render-edit-live-take-kuendigungsfrist")).toHaveText(
      "Diesen Wert nehmen",
    );
    await expect(page.getByTestId("render-edit-live-keep-kuendigungsfrist")).toHaveText(
      "Meinen behalten",
    );
    await shot(page, "04-konflikt-nachher.png");
    if (SHOTS_DIR !== undefined) {
      await page.setViewportSize(PHONE);
      await page.getByTestId("render-edit-live-keep-kuendigungsfrist").scrollIntoViewIfNeeded();
      await shot(page, "05-konflikt-nachher-mobil.png");
      await page.setViewportSize(DESKTOP);
    }
    await expect(notice).toBeInViewport();

    await page.getByTestId("render-edit-submit").click();
    await expect(page.getByTestId("render-edit-live-refused")).toContainText(
      "Bitte wähle erst, welcher Wert gilt: Kündigungsfrist",
    );
    expect((await clerk.readLease(id)).kuendigungsfrist).toBe("1 Monat");
    await expect(frist).toHaveValue("6 Monate");
    await shot(page, "06-konflikt-speichern-haelt-an.png");

    await page.getByTestId("render-edit-live-keep-kuendigungsfrist").click();
    await expect(page.getByTestId("render-edit-live-theirs-kuendigungsfrist")).toHaveCount(0);
    await expect(page.getByTestId("render-edit-live-mine-kuendigungsfrist")).toHaveText(
      "Beim Speichern gilt dein Wert.",
    );
    await shot(page, "06b-konflikt-entschieden.png");

    await page.getByTestId("render-edit-submit").click();
    await expect(page.getByTestId("render-list-table")).toBeVisible();
    await expect
      .poll(async () => {
        const saved = await clerk.readLease(id);
        return [saved.kuendigungsfrist, saved.einheit];
      })
      .toEqual(["6 Monate", "Praxis 2. OG"]);
  });
});

test("list: a changed row swaps in place, new and dropped entries wait behind the button until it is pressed", async ({
  page,
  browser,
  baseURL,
}) => {
  await withClerk(browser, baseURL, async (clerk) => {
    const ahlers = await clerk.createLease({
      mieter: "Tischlerei Ahlers",
      einheit: "Werkstatt 1",
      liegenschaft: "Hafenstraße 29",
      beginn: "2026-02-01",
      miete: 1120,
    });
    const krueger = await clerk.createLease({
      mieter: "Gärtnerei Krüger",
      einheit: "Gewächshaus",
      liegenschaft: "Hafenstraße 29",
      beginn: "2026-01-01",
      miete: 640,
    });
    await loginAs(page, LIVE_MANAGER.email, LIVE_PASSWORD);
    await page.goto("/lease-list");
    await expect(cellOf(page, ahlers, "einheit")).toHaveText("Werkstatt 1");
    await expect(rowOf(page, krueger)).toBeVisible();
    const ahlersTop = await rowTop(page, ahlers);
    await shot(page, "07-liste-vorher.png");

    await clerk.updateLease(ahlers, { einheit: "Werkstatt 2 und Lager" });

    await expect(cellOf(page, ahlers, "einheit")).toHaveText("Werkstatt 2 und Lager");
    await expect(page.getByTestId("render-list-new-data")).toHaveCount(0);
    expect(await rowTop(page, ahlers)).toBe(ahlersTop);
    await shot(page, "08-liste-zeile-getauscht.png");

    await clerk.createLease({
      mieter: "Praxis Dr. Albers",
      einheit: "EG",
      liegenschaft: "Lindenhof 4",
      beginn: "2026-03-01",
      miete: 1290,
    });
    await clerk.deleteLease(krueger);

    const showChanges = page.getByTestId("render-list-new-data");
    await expect(showChanges).toContainText("1 neu, 1 weg");
    await expect(page.getByText("Praxis Dr. Albers")).toHaveCount(0);
    await expect(rowOf(page, krueger)).toBeVisible();
    await expect(cellOf(page, krueger, "mieter")).toHaveClass(/line-through/);
    expect(await rowTop(page, ahlers)).toBe(ahlersTop);
    await shot(page, "09-liste-knopf.png");
    await shotOnPhone(page, "10-liste-knopf-mobil.png");

    await showChanges.click();
    await expect(page.getByText("Praxis Dr. Albers")).toBeVisible();
    await expect(rowOf(page, krueger)).toHaveCount(0);
    await expect(showChanges).toHaveCount(0);
    await shot(page, "11-liste-nachher.png");
  });
});

test("searched list: a row that no longer matches stays struck until the button is pressed", async ({
  page,
  browser,
  baseURL,
}) => {
  await withClerk(browser, baseURL, async (clerk) => {
    const petersen = await clerk.createLease({
      mieter: "Familie Petersen",
      einheit: "WE 6, 3. OG",
      liegenschaft: "Lindenhof 4",
      beginn: "2026-02-01",
      miete: 870,
    });
    await loginAs(page, LIVE_MANAGER.email, LIVE_PASSWORD);
    await page.goto("/lease-list");
    await page.locator("#render-list-search").fill("Lindenhof");
    await expect(rowOf(page, petersen)).toBeVisible();
    await expect(page.getByText("Hafenstraße 31")).toHaveCount(0);
    await shot(page, "12-suche-vorher.png");

    await clerk.updateLease(petersen, { liegenschaft: "Rosenweg 3" });
    const bergmann = await clerk.createLease({
      mieter: "Frau Bergmann",
      einheit: "WE 8, DG",
      liegenschaft: "Lindenhof 4",
      beginn: "2026-03-01",
      miete: 905,
    });

    const showChanges = page.getByTestId("render-list-new-data");
    await expect(showChanges).toContainText("1 neu, 1 weg");
    await expect(rowOf(page, petersen)).toBeVisible();
    await expect(cellOf(page, petersen, "mieter")).toHaveClass(/line-through/);
    await expect(rowOf(page, bergmann)).toHaveCount(0);
    await shot(page, "13-suche-verblasst.png");

    await showChanges.click();
    await expect(rowOf(page, bergmann)).toBeVisible();
    await expect(rowOf(page, petersen)).toHaveCount(0);
    await expect(page.locator("#render-list-search")).toHaveValue("Lindenhof");
    await shot(page, "14-suche-nachher.png");
  });
});

test("grouped list: groups never open or close by themselves, a closed group shows its new count at once", async ({
  page,
  browser,
  baseURL,
}) => {
  await withClerk(browser, baseURL, async (clerk) => {
    await loginAs(page, LIVE_MANAGER.email, LIVE_PASSWORD);
    await page.goto("/lease-list-grouped");
    const activeToggle = page.getByTestId("row-group-active-toggle");
    const terminatedToggle = page.getByTestId("row-group-terminated-toggle");
    const terminatedCount = page.getByTestId("row-group-terminated-count");
    await expect(activeToggle).toHaveAttribute("aria-expanded", "true");
    await expect(terminatedToggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByText("Bäckerei Vogt GmbH")).toBeVisible();
    await expect(page.getByText("Familie Kowalski")).toHaveCount(0);
    const countBefore = Number(await terminatedCount.textContent());
    await shot(page, "15-gruppen-vorher.png");

    await clerk.createLease({
      mieter: "Familie Demir",
      einheit: "WE 9, 1. OG",
      liegenschaft: "Lindenhof 4",
      beginn: "2023-01-01",
      ende: "2026-01-31",
      status: "terminated",
      miete: 810,
    });
    const newcomer = await clerk.createLease({
      mieter: "Praxis Dr. Albers",
      einheit: "EG",
      liegenschaft: "Lindenhof 4",
      beginn: "2026-03-01",
      miete: 1290,
    });

    await expect(terminatedCount).toHaveText(String(countBefore + 1));
    await expect(activeToggle).toHaveAttribute("aria-expanded", "true");
    await expect(terminatedToggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByText("Familie Demir")).toHaveCount(0);
    const showChanges = page.getByTestId("render-list-new-data");
    await expect(showChanges).toContainText("1 neu");
    await expect(rowOf(page, newcomer)).toHaveCount(0);
    await shot(page, "16-gruppen-nachher.png");

    await showChanges.click();
    await expect(rowOf(page, newcomer)).toBeVisible();
    await expect(activeToggle).toHaveAttribute("aria-expanded", "true");
    await expect(terminatedToggle).toHaveAttribute("aria-expanded", "false");
    await shot(page, "17-gruppen-aktualisiert.png");
  });
});

test("detail page: parties and notes of someone else arrive by themselves, a half-typed note stays", async ({
  page,
  browser,
  baseURL,
}) => {
  await withClerk(browser, baseURL, async (clerk) => {
    const id = await clerk.createLease({
      mieter: "Familie Schmitt",
      einheit: "WE 4, 2. OG rechts",
      liegenschaft: "Birkenweg 9",
      beginn: "2025-06-01",
      miete: 910,
    });
    await loginAs(page, LIVE_MANAGER.email, LIVE_PASSWORD);
    await page.goto(`/lease-detail/${id}`);

    await page.getByRole("tab", { name: /Vertragsparteien/ }).click();
    await clerk.addParty(id, "Mehmet Schmitt", "Hauptmieter");
    await expect(page.getByText("Mehmet Schmitt")).toBeVisible();
    await expect(page.getByRole("tab", { name: /Vertragsparteien/ })).toContainText("1");

    await page.getByRole("tab", { name: "Notizverlauf" }).click();
    const draft = page.locator("#notes-section-draft");
    await draft.fill("Heizungsablesung am 12.01. mit Frau Schmitt vereinbart, Zugang über den");
    await expect(draft).toBeFocused();
    await shot(page, "18-detail-vorher.png");

    await clerk.addNote(id, "Kaution ist am 03.01. eingegangen, Quittung liegt im Ordner.");

    const history = page.getByTestId("notes-section-history");
    await expect(history).toContainText("Kaution ist am 03.01. eingegangen");
    await expect(history).toContainText(LIVE_CLERK.name);
    await expect(draft).toHaveValue(
      "Heizungsablesung am 12.01. mit Frau Schmitt vereinbart, Zugang über den",
    );
    await expect(draft).toBeFocused();
    await shot(page, "19-detail-nachher.png");
  });
});
