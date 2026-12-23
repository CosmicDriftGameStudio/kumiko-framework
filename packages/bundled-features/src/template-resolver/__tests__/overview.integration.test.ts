import { beforeAll, describe, expect, test } from "bun:test";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { storedAccount, storedTenant } from "../../__tests__/account-stage.ts";
import { TenantHandlers } from "../../tenant/index.ts";
import type { LayoutSourceResponse, OverviewResponse } from "../index.ts";
import {
  layout,
  mail,
  mailerFeature,
  mailRenderer,
  pdf,
  says,
  templateSuite,
} from "./template-stage.ts";

const MAIL = "billing-ov:notify:invoice-issued";
const REMINDER = "billing-ov:notify:payment-reminder";
const PDF = "billing-ov:invoice";
const COUNTED = "overrides-count";
const MULTI = "overrides-multi";
const DIFFED = "overrides-diff";
const FORBIDDEN = "403 access_denied";
const active = { status: "active" };

const MJML_LAYOUT =
  "<mjml><mj-body><mj-section><mj-column><mj-raw>{{{content}}}</mj-raw></mj-column>" +
  "</mj-section></mj-body></mjml>";
const TENANT_LAYOUT =
  "<div data-header><p>Nordlicht Kopf</p></div><div data-content></div>" +
  "<div data-signature><p>Mit freundlichen Grüßen</p></div>" +
  "<div data-footer><p>Impressum</p></div>";

const notification = (body: string) => ({
  template: { de: { body: `<p>${body}</p>` } },
  meta: { de: { subject: body } },
});
const { stack, as, system } = templateSuite({
  identity: true,
  openSlugs: [MAIL, REMINDER, PDF, "default", COUNTED, MULTI, DIFFED],
  features: [
    mailerFeature("billing-ov", {
      "invoice-issued": notification("Rechnung"),
      "payment-reminder": notification("Erinnerung"),
    }),
    ...mailRenderer(),
  ],
});

const adminA = as();
const adminB = as();
const overview = (user: typeof adminA, payload: object = {}) =>
  user.call<OverviewResponse>("overview", payload);
const rowOf = async (user: typeof adminA, id: string) =>
  (await overview(user)).rows.find((row) => row.id === id);
const isIn = (field: string, ...value: string[]) => ({ field, op: "in", value });

beforeAll(async () => {
  await system.saveSystem(mail(MAIL, says("System", { title: "Rechnung" })));
  await system.saveSystem(mail(MAIL, says("System", { locale: "en" })));
  await system.saveSystem(pdf(PDF, { title: "Rechnung (PDF)" }));
  const mjml = { locale: "en", contentFormat: "mjml", content: MJML_LAYOUT };
  await system.saveSystem(layout("mail-layout", "default", mjml));
  await adminA.save(mail(MAIL, says("Eigene", { title: "Rechnung versendet" })));
  await adminA.save(mail(REMINDER, { title: "Zahlungserinnerung", ...active }));
  await adminA.save(layout("mail-layout", "default", { content: TENANT_LAYOUT }));
});

describe("the overview", () => {
  test("groups rows per slug and kind with origin, locales, status and version", async () => {
    const { rows, total } = await overview(adminA);
    expect(total).toBe(rows.length);
    const invoiceMail = rows.find((row) => row.id === `mail|${MAIL}`);
    expect(invoiceMail).toMatchObject({
      title: "Rechnung versendet",
      titleKey: "Rechnung versendet",
      origin: "tenant",
      locales: ["de"],
      status: "draft",
      kindGroup: "mail",
      layoutSlug: "default",
      usedBy: [{ qualifiedName: MAIL }],
    });
    expect(invoiceMail?.systemVersion).toBeGreaterThan(0);
    expect(rows.find((row) => row.id === `mail|${REMINDER}`)).toMatchObject({
      origin: "tenant",
      status: "active",
      systemVersion: null,
    });
    expect(rows.find((row) => row.id === `document-pdf|${PDF}`)).toMatchObject({
      origin: "system",
      title: "Rechnung (PDF)",
      titleKey: "Rechnung (PDF)",
      titleFallback: "Rechnung (PDF)",
      usedByCount: 0,
    });
  });

  test("system rows keep their locales, a tenant layout counts who uses it", async () => {
    const system = { origin: "system", locales: ["de", "en"] };
    expect(await rowOf(adminB, `mail|${MAIL}`)).toMatchObject(system);
    const systemLayout = { origin: "system", locales: ["en"] };
    expect(await rowOf(adminB, "mail-layout|default")).toMatchObject(systemLayout);
    const ownLayout = { origin: "tenant", usedByCount: 2 };
    expect(await rowOf(adminA, "mail-layout|default")).toMatchObject(ownLayout);
  });

  test("a tenant never sees the rows of another", async () => {
    expect(await rowOf(adminB, `mail|${REMINDER}`)).toBeUndefined();
    const filtered = await overview(adminB, { filters: [isIn("slug", REMINDER)] });
    expect(filtered).toMatchObject({ rows: [], total: 0 });
  });

  test.each<[string, object, string[]]>([
    ["search", { search: "erinnerung" }, [REMINDER]],
    ["facets", { filters: [isIn("kindGroup", "mail"), isIn("status", "active")] }, [REMINDER]],
    ["the slug", { filters: [isIn("kind", "mail"), isIn("slug", REMINDER)] }, [REMINDER]],
    ["the layout", { layoutSlug: "default", filters: [isIn("kind", "mail")] }, [MAIL, REMINDER]],
    ["an unknown layout", { layoutSlug: "no-such-layout" }, []],
  ])("%s narrows the list and its total", async (_name, payload, slugs) => {
    const { rows, total } = await overview(adminA, payload);
    expect(rows.map((row) => row.id).sort()).toEqual(slugs.map((slug) => `mail|${slug}`));
    expect(total).toBe(slugs.length);
  });

  test("paging walks through the sorted list", async () => {
    const sorted = { sort: "slug", sortDirection: "asc" };
    const all = await overview(adminA, sorted);
    const first = await overview(adminA, { ...sorted, limit: 1 });
    const second = await overview(adminA, { ...sorted, limit: 1, offset: 1 });
    expect([...first.rows, ...second.rows]).toEqual(all.rows.slice(0, 2));
    expect([first.total, second.total]).toEqual([all.total, all.total]);
  });
});

describe("layout-source", () => {
  const source = (user: typeof adminA, payload: object = {}) =>
    user.call<LayoutSourceResponse>("layoutSource", { kind: "mail-layout", ...payload });

  test("a TenantAdmin gets the regions of the own html version and no mjml source", async () => {
    expect(await source(adminA)).toMatchObject({
      tenant: { locale: "de", status: "draft" },
      system: { locale: "en", contentFormat: "mjml" },
      effectiveFormat: "html",
      regions: {
        header: "<p>Nordlicht Kopf</p>",
        signature: "<p>Mit freundlichen Grüßen</p>",
        footer: "<p>Impressum</p>",
      },
      mjmlSource: null,
      locale: "de",
    });
  });

  test("without an own version the regions are empty and the system locale is used", async () => {
    expect(await source(adminB)).toMatchObject({
      tenant: null,
      effectiveFormat: "mjml",
      regions: { header: "", signature: "", footer: "" },
      mjmlSource: null,
      locale: "en",
    });
  });

  test("only a SystemAdmin reads the mjml source, and only of the system scope", async () => {
    expect(await source(system)).toMatchObject({ tenant: null, mjmlSource: MJML_LAYOUT });
    expect(await source(system, { scope: "tenant" })).toMatchObject({
      mjmlSource: null,
      system: { contentFormat: "mjml" },
    });
    const payload = { kind: "mail-layout", scope: "system" };
    expect(await adminA.refusal("layoutSource", payload)).toBe(
      "403 access_denied system_admin_required",
    );
  });

  test("a missing layout falls back to the requested locale", async () => {
    expect(await source(adminA, { kind: "pdf-layout", locale: "fr" })).toMatchObject({
      tenant: null,
      system: null,
      effectiveFormat: null,
      locale: "fr",
    });
  });
});

describe("what a SystemAdmin sees of the tenants' overrides", () => {
  type Overrides = {
    rows: { tenantId: string; tenantName: string; version: number; changedAt: string }[];
    diff: { identical: boolean; blocks: { change: string }[] } | null;
  };
  const adminOf = (tenantId: TenantId) => as({ ...userOfNewTenant(), tenantId });
  const overridesOf = (slug: string, more: object = {}) =>
    system.call<Overrides>("tenantOverrides", { slug, kind: "mail", ...more });
  let tenants: Record<"T1" | "T2" | "T3" | "disabled", TenantId>;

  beforeAll(async () => {
    tenants = {
      T1: await storedTenant(stack, "T1"),
      T2: await storedTenant(stack, "T2"),
      T3: await storedTenant(stack, "T3"),
      disabled: await storedTenant(stack, "T4"),
    };
    await system.call(TenantHandlers.disable, { id: tenants.disabled });

    await system.saveSystem(mail(COUNTED));
    // Tenant 1 has two locales and counts once, as active.
    await adminOf(tenants.T1).save(mail(COUNTED, active));
    await adminOf(tenants.T1).save(mail(COUNTED, { locale: "en" }));
    await adminOf(tenants.T2).save(mail(COUNTED, active));
    await adminOf(tenants.T3).save(mail(COUNTED));
    await adminOf(tenants.disabled).save(mail(COUNTED, active));
  });

  test("counts enabled tenants only, a locale narrows the rows counted", async () => {
    const all = { activeOverrides: 2, draftOverrides: 1, totalTenants: 3 };
    expect(await overridesOf(COUNTED)).toMatchObject(all);
    const english = { activeOverrides: 0, draftOverrides: 1, totalTenants: 3 };
    expect(await overridesOf(COUNTED, { locale: "en" })).toMatchObject(english);
  });

  test("the overview says how many tenants override a system template", async () => {
    const id = `mail|${COUNTED}`;
    const counted = { origin: "system", overriddenBy: { active: 2, total: 3 } };
    expect(await rowOf(system, id)).toMatchObject(counted);
    const ownRow = await rowOf(adminOf(tenants.T3), id);
    expect(ownRow).toBeDefined();
    expect(ownRow).not.toHaveProperty("overriddenBy");
  });

  test("a tenant counts once across locales, a draft-only override does not count", async () => {
    await system.saveSystem(mail(MULTI));
    await adminOf(tenants.T2).save(mail(MULTI, active));
    await adminOf(tenants.T2).save(mail(MULTI, { locale: "en", ...active }));
    await adminOf(tenants.T3).save(mail(MULTI));
    type Counts = { totalTenants: number; counts: { slug: string }[] };
    const { counts, totalTenants } = await system.call<Counts>("tenantOverrideCounts");
    const expected = { slug: MULTI, kind: "mail", activeOverrides: 1 };
    expect(counts.filter((count) => count.slug === MULTI)).toEqual([expected]);
    expect(totalTenants).toBe(3);
  });

  test.each([
    ["tenantOverrides", { slug: COUNTED, kind: "mail" }],
    ["tenantOverrideCounts", {}],
  ])("a TenantAdmin is refused: %s", async (query, payload) => {
    expect(await adminOf(tenants.T1).refusal(query, payload)).toBe(FORBIDDEN);
  });

  test("lists each enabled tenant once, sorted by name", async () => {
    const { rows, diff } = await overridesOf(COUNTED);
    // The test users are not in the user table, so there is no name to show.
    expect(rows).toMatchObject([
      { tenantId: tenants.T1, tenantName: "T1", status: "active", changedBy: null },
      { tenantId: tenants.T2, tenantName: "T2", status: "active", changedBy: null },
      { tenantId: tenants.T3, tenantName: "T3", status: "draft", changedBy: null },
    ]);
    expect(rows[0]?.version).toBeGreaterThanOrEqual(1);
    expect(Date.parse(rows[0]?.changedAt ?? "")).not.toBeNaN();
    expect(diff).toBeNull();
  });

  test("diffTenantId compares that tenant's blocks with the system template", async () => {
    await system.saveSystem(mail(DIFFED, { content: "<p>Hallo</p><p>Gleich</p>" }));
    const anna = { displayName: "Anna Berger", tenants: [tenants.T2], roles: ["TenantAdmin"] };
    const changed = { content: "<p>Guten Tag</p><p>Gleich</p>", ...active };
    await as(await storedAccount(stack, anna)).save(mail(DIFFED, changed));

    const { rows, diff } = await overridesOf(DIFFED, { diffTenantId: tenants.T2 });
    expect(rows).toMatchObject([{ changedBy: "Anna Berger" }]);
    expect(diff?.identical).toBe(false);
    expect(diff?.blocks.map((block) => block.change)).toEqual(["removed", "added", "same"]);
  });

  test("there is no diff for a tenant whose override does not count", async () => {
    const { diff } = await overridesOf(COUNTED, { diffTenantId: tenants.disabled });
    expect(diff).toBeNull();
  });
});
