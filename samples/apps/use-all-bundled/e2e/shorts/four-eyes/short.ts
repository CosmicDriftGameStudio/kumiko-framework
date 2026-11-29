// @runtime test
import { ROLES } from "@cosmicdrift/kumiko-framework/auth";
import { apiWrite } from "@cosmicdrift/kumiko-testing/e2e";
import type { ShortDefinition } from "@cosmicdrift/kumiko-testing/video";
import { expect, type Page } from "@playwright/test";
import { ACCOUNTANT_ROLE } from "../../../src/app/shorts-demo-feature.ts";
import { ANNA_NAME, JONAS_NAME, rememberStage, SHORTS_COMPANY_NAME, stageOf } from "../stage.ts";

const SUPPLIER_CREATE = "shorts-demo:write:supplier:create";
const SUPPLIER_NAME = "Nordwind Spedition GmbH";
const OLD_IBAN = "DE02120300000000202051";
const NEW_IBAN = "DE89370400440532013000";

const supplierEditPath = (id: string): string => `/tenant-admin/supplier-edit/${id}`;

async function openSupplier(page: Page, id: string): Promise<void> {
  await page.goto(supplierEditPath(id));
  await page.getByTestId("field-iban").waitFor();
}

const short: ShortDefinition = {
  id: "four-eyes",
  texts: {
    de: {
      hook: ["Eine geänderte", "IBAN, und das", "Geld ist weg."],
      title: "Vier Augen für heikle Felder.",
      claim: "Ein Merkmal am Feld genügt.",
      shots: [
        "Beantragen statt ändern",
        "Der neue Wert wartet sichtbar",
        "Erst Freigabe, dann gültig",
      ],
      benefit: "Freigabe ohne eigenen Workflow",
      outroLink: "kumiko.rocks/features",
    },
    en: {
      hook: ["One changed", "IBAN, and the", "money is gone."],
      title: "Four eyes on sensitive fields.",
      claim: "One trait on the field is enough.",
      shots: ["Request, don't edit", "The new value waits in sight", "Approved first, then valid"],
      benefit: "Approval without a workflow of your own",
      outroLink: "kumiko.rocks/features",
    },
  },
  setup: async (page, ctx) => {
    const tenant = await ctx.seedTenant({ name: SHORTS_COMPANY_NAME });
    const anna = await tenant.addUser([ROLES.TenantAdmin, ACCOUNTANT_ROLE], {
      displayName: ANNA_NAME,
    });
    const jonas = await tenant.addUser([ROLES.TenantAdmin], { displayName: JONAS_NAME });
    await tenant.loginAs(page, anna);
    const supplier = await apiWrite<{ id: string }>(page.request, SUPPLIER_CREATE, {
      name: SUPPLIER_NAME,
      iban: OLD_IBAN,
    });
    rememberStage(ctx, { tenant, anna, jonas, recordId: supplier.id });
    await tenant.loginAs(page, jonas);
  },
  shots: [
    {
      capture: async (page, ctx) => openSupplier(page, stageOf(ctx).recordId),
      highlight: "field-iban",
    },
    {
      capture: async (page, ctx) => {
        await openSupplier(page, stageOf(ctx).recordId);
        await page.getByTestId("field-approval-request-iban").click();
        const drawer = page.getByTestId("render-edit-field-approval-drawer");
        await drawer.getByTestId("field-iban").locator("input").fill(NEW_IBAN);
        await drawer.getByTestId("render-edit-submit").click();
        await page.getByTestId("field-approval-pending-iban").waitFor();
      },
      highlight: "field-approval-pending-iban",
    },
    {
      capture: async (page, ctx) => {
        const stage = stageOf(ctx);
        await stage.tenant.loginAs(page, stage.anna);
        await page.goto("/tenant-admin/field-change-requests");
        await page.locator('[data-testid$="-action-approve"]').first().click();
        await page.locator('[data-testid$="-action-approve-dialog-confirm"]').click();
        await page.locator('[data-testid$="-action-approve"]').waitFor({ state: "detached" });
        await openSupplier(page, stage.recordId);
        const input = page.getByTestId("field-iban").locator("input");
        await expect.poll(async () => (await input.inputValue()).replace(/\s/g, "")).toBe(NEW_IBAN);
      },
      highlight: "field-iban",
    },
  ],
};

export default short;
