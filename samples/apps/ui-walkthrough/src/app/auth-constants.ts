// Pure constants — no framework import. Read both by seed.ts
// (server side, idempotent admin creation) and by the E2E helper
// `e2e/_helpers/login.ts`.
//
// Why separate: e2e specs run in the Playwright worker, which cannot tolerate anything from
// `@cosmicdrift/kumiko-testing/helpers` (pulls in `vitest`) or
// `@cosmicdrift/kumiko-bundled-features/.../testing` (pulls that in too) —
// Vitest's expect redefines Object.prototype symbols and collides
// with Playwright's expect. This file stays import-chain-empty and is the
// only safe shared source for the login strings.

export const ADMIN_EMAIL = "admin@kumiko.dev";
export const ADMIN_PASSWORD = "kumiko-admin";

// Tenant IDs mirrored between server.ts (TenantId cast) and client.tsx
// (plain string for tenantName mapping). Kept centrally here as plain strings
// since this file stays framework-free — server.ts does the
// `as TenantId` cast locally.
export const DEV_TENANT_ID = "00000000-0000-4000-8000-000000000001";
export const BETA_TENANT_ID = "00000000-0000-4000-8000-000000000002";

// Nordlicht Immobilien GmbH: the tenant the document-designer walkthrough runs
// in. Both users are new; the admin above stays untouched.
export const NORDLICHT_TENANT_ID = "00000000-0000-4000-8000-000000000003";
export const NORDLICHT_TENANT_NAME = "Nordlicht Immobilien GmbH";
export const TENANT_ADMIN_EMAIL = "a.berger@nordlicht-immobilien.de";
export const TENANT_ADMIN_PASSWORD = "nordlicht-berger";
export const PLATFORM_ADMIN_EMAIL = "plattform@kumiko.dev";
export const PLATFORM_ADMIN_PASSWORD = "kumiko-plattform";
export const SECOND_OPERATOR_EMAIL = "betrieb2@kumiko.dev";
export const SECOND_OPERATOR_PASSWORD = "kumiko-betrieb-zwei";

// Tenants of the print-editor e2e specs. Specs may share a tenant they only read; whatever a test
// writes lives in a tenant no parallel test reads, so no test sees a layout, template or setting
// change mid-run.
export type PrintEditorTenant = {
  readonly tenantId: string;
  readonly tenantKey: string;
  readonly tenantName: string;
  readonly adminEmail: string;
  readonly adminName: string;
};
export const PRINT_EDITOR_PASSWORD = "druckeditor-verwaltung";
export const PRINT_EDITOR_TENANTS = {
  editor: {
    tenantId: "00000000-0000-4000-8000-000000000011",
    tenantKey: "hafenkontor",
    tenantName: "Hafenkontor Verwaltung GmbH",
    adminEmail: "t.brandt@hafenkontor-verwaltung.de",
    adminName: "T. Brandt",
  },
  appearance: {
    tenantId: "00000000-0000-4000-8000-000000000012",
    tenantKey: "werftstrasse",
    tenantName: "Werftstraße Immobilien KG",
    adminEmail: "s.otto@werftstrasse-immobilien.de",
    adminName: "S. Otto",
  },
  applySelected: {
    tenantId: "00000000-0000-4000-8000-000000000013",
    tenantKey: "gartenstadt",
    tenantName: "Gartenstadt Wohnbau eG",
    adminEmail: "m.krause@gartenstadt-wohnbau.de",
    adminName: "M. Krause",
  },
  applyAll: {
    tenantId: "00000000-0000-4000-8000-000000000014",
    tenantKey: "marschland",
    tenantName: "Marschland Hausverwaltung GmbH",
    adminEmail: "j.feddersen@marschland-hausverwaltung.de",
    adminName: "J. Feddersen",
  },
  // Same seed as `editor`. The print-editor tests that save a draft use it, so the parallel tests
  // and specs reading `editor` never see a draft appear mid-test.
  drafts: {
    tenantId: "00000000-0000-4000-8000-000000000015",
    tenantKey: "lotsenhaus",
    tenantName: "Lotsenhaus Verwaltung GmbH",
    adminEmail: "h.lange@lotsenhaus-verwaltung.de",
    adminName: "H. Lange",
  },
} as const satisfies Record<string, PrintEditorTenant>;

// Signs the unsubscribe links of the sample's mails; the e2e signs its own links with it.
// A real app reads it from its secret store.
export const UNSUBSCRIBE_SECRET = "ui-walkthrough-unsubscribe-secret-sample-only";

// The two administrations of the notification walkthrough. Anna works in both; Thomas owns the
// first. Every account here is new, the accounts and tenants above stay untouched.
export const NOTICES_PASSWORD = "mitteilungen-verwaltung";
export const NOTICES_TENANTS = {
  berger: {
    tenantId: "00000000-0000-4000-8000-000000000021",
    tenantKey: "hv-berger",
    tenantName: "Hausverwaltung Berger",
  },
  nord: {
    tenantId: "00000000-0000-4000-8000-000000000022",
    tenantKey: "weg-nord",
    tenantName: "WEG-Verwaltung Nord",
  },
} as const;
export const NOTICES_PEOPLE = {
  anna: { email: "anna@hv-berger.example", displayName: "Anna Berger" },
  thomas: { email: "thomas@hv-berger.example", displayName: "Thomas Berger" },
  jonas: { email: "jonas@hv-berger.example", displayName: "Jonas Berger" },
  petra: { email: "petra@hv-berger.example", displayName: "Petra Lang" },
  sabine: { email: "sabine@hv-berger.example", displayName: "Sabine Roth" },
  markus: { email: "markus@hv-berger.example", displayName: "Markus Keller" },
  lena: { email: "lena@hv-berger.example", displayName: "Lena Fischer" },
  stefan: { email: "stefan@hv-berger.example", displayName: "Stefan Hoff" },
} as const;

// Lindner Hausverwaltung: the tenant of the live-changes e2e. Two people work in it at the same
// time; no other spec reads or writes here, so the lists show only what that spec put there.
export const LIVE_TENANT = {
  tenantId: "00000000-0000-4000-8000-000000000031",
  tenantKey: "lindner",
  tenantName: "Lindner Hausverwaltung GmbH",
} as const;
export const LIVE_PASSWORD = "lindner-live-changes";
export const LIVE_MANAGER = {
  email: "m.schreiber@lindner-hausverwaltung.de",
  name: "Marion Schreiber",
} as const;
export const LIVE_CLERK = {
  email: "j.brandt@lindner-hausverwaltung.de",
  name: "Jens Brandt",
} as const;

// Seeblick Hausverwaltung: the tenant of the delivery admin walk-through. Every mail of the sample
// goes to one address (see run-config), so the address blocked here is blocked for this tenant only.
export const DELIVERY_ADMIN_TENANT = {
  tenantId: "00000000-0000-4000-8000-000000000041",
  tenantKey: "seeblick",
  tenantName: "Seeblick Hausverwaltung",
} as const;

// A switched-off administration with two people: a message to every administration lists it under "Nicht dabei".
export const PAUSED_TENANT = {
  tenantId: "00000000-0000-4000-8000-000000000051",
  tenantKey: "hv-sonnental",
  tenantName: "Hausverwaltung Sonnental",
} as const;
export const PAUSED_PEOPLE = [
  { email: "karin@hv-sonnental.example", displayName: "Karin Sommer" },
  { email: "tobias@hv-sonnental.example", displayName: "Tobias Wirth" },
] as const;

// The broadcast mail that really went through the send job and the mail renderer: the seed writes
// it here, the screenshot spec opens it. Both resolve the name against the temp directory.
export const BROADCAST_MAIL_FILE_NAME = "kumiko-walkthrough-broadcast-mail.html";

// Two administrations and one person who works in both: the walkthrough of links that name the
// other administration. No other spec signs this person in or writes here.
export const LINKED_TENANTS = {
  first: {
    tenantId: "00000000-0000-4000-8000-000000000061",
    tenantKey: "kranich",
    tenantName: "Kranich Hausverwaltung",
  },
  second: {
    tenantId: "00000000-0000-4000-8000-000000000062",
    tenantKey: "rheinblick",
    tenantName: "Rheinblick Immobilien",
  },
} as const;
export const LINKED_PASSWORD = "verwaltung-wechsel";
export const LINKED_PERSON = {
  email: "k.vogel@kranich-hausverwaltung.de",
  name: "Karin Vogel",
} as const;
export const LINKED_LEASE = { mieter: "Familie Aydin", liegenschaft: "Tulpenweg 5" } as const;

// Falkenried Hausverwaltung: the clerk and the administrator of the removed-files walkthrough.
// No other spec signs these two in or writes here.
export const INVOICE_TENANT = {
  tenantId: "00000000-0000-4000-8000-000000000071",
  tenantKey: "falkenried",
  tenantName: "Falkenried Hausverwaltung",
} as const;
export const INVOICE_PASSWORD = "falkenried-rechnungen";
export const INVOICE_CLERK = {
  email: "s.krueger@falkenried-hv.de",
  name: "Sabine Krüger",
} as const;
export const INVOICE_ADMIN = {
  email: "t.reimann@falkenried-hv.de",
  name: "Thomas Reimann",
} as const;
