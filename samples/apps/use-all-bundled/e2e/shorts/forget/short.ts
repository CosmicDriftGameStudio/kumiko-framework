// @runtime test
import { ROLES } from "@cosmicdrift/kumiko-framework/auth";
import { apiWrite } from "@cosmicdrift/kumiko-testing/e2e";
import type { ShortDefinition } from "@cosmicdrift/kumiko-testing/video";
import { expect, type Page } from "@playwright/test";
import { ANNA_NAME, JONAS_NAME, rememberStage, SHORTS_COMPANY_NAME } from "../stage.ts";

const CUSTOMER_CREATE = "shorts-demo:write:customer:create";
const INVOICE_CREATE = "shorts-demo:write:customer-invoice:create";
const CUSTOMER_LIST_PATH = "/tenant-admin/customer-list";
const INVOICE_LIST_PATH = "/tenant-admin/customer-invoice-list";

interface Customer {
  readonly name: string;
  readonly email: string;
  readonly phone: string;
  readonly city: string;
  readonly invoiceNumber: string;
  readonly amount: string;
}

// The first customer is the one who asks to be forgotten.
const CUSTOMERS: readonly Customer[] = [
  {
    name: "Katrin Lindner",
    email: "katrin.lindner@lindner-reisen.example",
    phone: "+49 30 5550 1423",
    city: "Berlin",
    invoiceNumber: "RE-2026-0412",
    amount: "1.280,00 EUR",
  },
  {
    name: "Markus Weber",
    email: "m.weber@weber-bau.example",
    phone: "+49 89 5550 8871",
    city: "München",
    invoiceNumber: "RE-2026-0413",
    amount: "640,00 EUR",
  },
  {
    name: "Sabine Hoffmann",
    email: "sabine.hoffmann@hoffmann-optik.example",
    phone: "+49 40 5550 3306",
    city: "Hamburg",
    invoiceNumber: "RE-2026-0414",
    amount: "2.150,00 EUR",
  },
];

const FORGET_ROW_ACTION = '[data-testid$="-action-forget"]';

async function openList(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.getByTestId("render-list-table").getByRole("row").nth(CUSTOMERS.length).waitFor();
}

const short: ShortDefinition = {
  id: "forget",
  texts: {
    de: {
      hook: ["Gelöscht?", "Im Protokoll", "steht es noch."],
      title: "Vergessen heißt wirklich vergessen.",
      claim: "Der Schlüssel der Person wird vernichtet.",
      shots: ["Jede Person, ein Schlüssel", "Schlüssel vernichtet", "Rechnung bleibt, Person weg"],
      benefit: "Löschpflicht erfüllt, Rechnungen bleiben",
      outroLink: "kumiko.rocks/features",
    },
    en: {
      hook: ["Deleted?", "Still in the log", "and the backup."],
      title: "Forgotten means truly forgotten.",
      claim: "The person's key is destroyed.",
      shots: ["One person, one key", "Key destroyed", "Invoice stays, person gone"],
      benefit: "Erasure duty met, invoices stay",
      outroLink: "kumiko.rocks/features",
    },
  },
  setup: async (page, ctx) => {
    const tenant = await ctx.seedTenant({ name: SHORTS_COMPANY_NAME });
    const anna = await tenant.addUser([ROLES.TenantAdmin, ROLES.DataProtectionOfficer], {
      displayName: ANNA_NAME,
    });
    const jonas = await tenant.addUser([ROLES.TenantAdmin], { displayName: JONAS_NAME });
    await tenant.loginAs(page, anna);
    let firstCustomerId = "";
    for (const customer of CUSTOMERS) {
      const created = await apiWrite<{ id: string }>(page.request, CUSTOMER_CREATE, {
        name: customer.name,
        email: customer.email,
        phone: customer.phone,
        city: customer.city,
      });
      firstCustomerId ||= created.id;
      await apiWrite(page.request, INVOICE_CREATE, {
        number: customer.invoiceNumber,
        amount: customer.amount,
        customerId: created.id,
        recipient: customer.name,
      });
    }
    rememberStage(ctx, { tenant, anna, jonas, recordId: firstCustomerId });
  },
  shots: [
    {
      capture: (page) => openList(page, CUSTOMER_LIST_PATH),
      highlight: "render-list-table",
    },
    {
      capture: async (page) => {
        await openList(page, CUSTOMER_LIST_PATH);
        await page.locator(FORGET_ROW_ACTION).first().click();
        await page.getByRole("dialog").waitFor();
      },
      highlight: (page) => page.getByRole("dialog"),
    },
    {
      capture: async (page) => {
        await page.locator('[data-testid$="-dialog-confirm"]').click();
        await page.getByRole("dialog").waitFor({ state: "detached" });
        await openList(page, INVOICE_LIST_PATH);
        const erased = page.getByTestId("render-list-table").getByText(/^(Gelöscht|Deleted)$/);
        await expect(erased).toHaveCount(1);
      },
      highlight: "render-list-table",
    },
  ],
};

export default short;
