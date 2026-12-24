import { describe, expect, test } from "bun:test";
import type { NotificationCatalogEntry } from "@cosmicdrift/kumiko-types/config";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import { defineFeature } from "../define-feature.ts";
import { createRegistry } from "../registry.ts";
import { templateVariable } from "../template-variables.ts";
import { stubWrite, textEntity } from "./boot-fixtures.ts";

type Declaration = Omit<Parameters<FeatureRegistrar["notification"]>[0], "name">;

/** Registers a feature per entry; its keys are "<feature>:<notification>". */
function register(declarations: Readonly<Record<string, Declaration>>) {
  const features = Object.entries(declarations).map(([key, declaration]) => {
    const [feature = "", name = ""] = key.split(":");
    return defineFeature(feature, (r) => {
      if (declaration.record) r.entity(textEntity(`${feature}-contact`, ["name", "city"]));
      r.writeHandler(stubWrite("create", { access: { roles: ["TenantAdmin"] } }));
      r.notification({ name, ...declaration });
    });
  });
  return createRegistry(features).getAllNotifications();
}
const registered = (declaration: Declaration) =>
  register({ "shop:message": declaration }).get("shop:notify:message");

const notice: NotificationCatalogEntry = {
  kind: "notice",
  category: "quota",
  channels: { inApp: "on", email: "off" },
  timeToLiveMinutes: 60,
};
const alarm: NotificationCatalogEntry = {
  kind: "alarm",
  category: "outage",
  channels: { email: "on" },
  timeToLiveMinutes: 5,
};
const security: NotificationCatalogEntry = { ...alarm, kind: "security", category: "sign-in" };
const marketing: NotificationCatalogEntry = {
  kind: "marketing",
  category: "tips",
  channels: { email: "off" },
  timeToLiveMinutes: 4320,
};
const consented = { requiresOptIn: true, unsubscribe: true } as const;
const roles = (...recipientRoles: string[]) => ({ catalog: { ...notice, recipientRoles } });
const withoutCodes = { reason: "confirms a contract and carries no code or sign-in link" };

describe("r.notification catalog entry", () => {
  test.each<[string, Declaration]>([
    ["no catalog entry", {}],
    ["notice", { catalog: notice }],
    ["security", { catalog: security }],
    ["marketing with consent", { catalog: marketing, ...consented }],
    [
      "marketing without email needs no unsubscribe",
      { catalog: { ...marketing, channels: { push: "off" } }, requiresOptIn: true },
    ],
    ["alarm with sound", { catalog: { ...alarm, sound: true } }],
    ["alarm with proof and substitute", { catalog: { ...alarm, proof: {}, substitute: true } }],
    ["proof with keepDays", { catalog: { ...alarm, proof: { keepDays: 365 } } }],
    ["security proof", { catalog: { ...security, proof: { noCredentials: withoutCodes } } }],
    ["recipientRoles", roles("TenantAdmin")],
    // for a message only some members ever receive
    ["security recipientRoles", { catalog: { ...security, recipientRoles: ["TenantAdmin"] } }],
  ])("registers and keeps: %s", (_name, declaration) => {
    expect(registered(declaration)?.catalog).toEqual(declaration.catalog);
  });

  test.each<[string, Declaration, RegExp]>([
    [
      "category not in kebab-case",
      { catalog: { ...notice, category: "Quota Left" } },
      /shop:notify:message.*category "Quota Left" must be kebab-case/,
    ],
    ["empty channels", { catalog: { ...notice, channels: {} } }, /channels is empty/],
    [
      "security with an off channel",
      { catalog: { ...security, channels: { email: "on", push: "off" } } },
      /every channel must be "on"/,
    ],
    [
      "security with unsubscribe",
      { catalog: security, unsubscribe: true },
      /never carries an unsubscribe link or needs an opt-in/,
    ],
    [
      "security with opt-in",
      { catalog: security, requiresOptIn: true },
      /never carries an unsubscribe link or needs an opt-in/,
    ],
    [
      "notice with opt-in",
      { catalog: notice, requiresOptIn: true },
      /cannot use requiresOptIn: true.*"off"/,
    ],
    [
      "alarm with opt-in",
      { catalog: alarm, requiresOptIn: true },
      /cannot use requiresOptIn: true.*"off"/,
    ],
    ["marketing without opt-in", { catalog: marketing, unsubscribe: true }, /requiresOptIn: true/],
    [
      "marketing with an on channel",
      { catalog: { ...marketing, channels: { email: "on" } }, ...consented },
      /every channel must be "off"/,
    ],
    [
      "marketing mail without unsubscribe",
      { catalog: marketing, requiresOptIn: true },
      /unsubscribe: true/,
    ],
    [
      "notice with sound",
      { catalog: { ...notice, sound: true } },
      /sound is only for kind "alarm"/,
    ],
    [
      "security with sound",
      { catalog: { ...security, sound: true } },
      /sound is only for kind "alarm"/,
    ],
    [
      "marketing with sound",
      { catalog: { ...marketing, sound: true }, ...consented },
      /sound is only for kind "alarm"/,
    ],
    [
      "proof without email",
      { catalog: { ...notice, channels: { inApp: "on" }, proof: {} } },
      /proof keeps the text of a mail, but the channels have no "email"/,
    ],
    [
      "security proof without noCredentials",
      { catalog: { ...security, proof: {} } },
      /proof for kind "security" needs proof\.noCredentials/,
    ],
    [
      "placeholder reason in noCredentials",
      { catalog: { ...security, proof: { noCredentials: { reason: "todo" } } } },
      /proof\.noCredentials: the reason "todo" is a placeholder/,
    ],
    [
      "marketing proof",
      { catalog: { ...marketing, proof: {} }, ...consented },
      /proof is not allowed for kind "marketing"/,
    ],
    [
      "security substitute",
      { catalog: { ...security, substitute: true } },
      /substitute is not allowed for kind "security"/,
    ],
    [
      "marketing substitute",
      { catalog: { ...marketing, substitute: true }, ...consented },
      /substitute is not allowed for kind "marketing"/,
    ],
    ["empty recipientRoles", roles(), /recipientRoles is empty/],
    [
      "SystemAdmin recipients",
      roles("SystemAdmin"),
      /cannot name SystemAdmin.*audience "operator"/,
    ],
    [
      "recipientRoles with audience",
      { catalog: { ...notice, audience: "operator", recipientRoles: ["TenantAdmin"] } },
      /cannot be combined with audience "operator"/,
    ],
  ])("rejects %s", (_name, declaration, message) => {
    expect(() => registered(declaration)).toThrow(message);
  });

  test.each([0, -3, 1.5, Number.NaN])("rejects %p as lifetime or keepDays", (amount) => {
    expect(() => registered({ catalog: { ...notice, timeToLiveMinutes: amount } })).toThrow(
      /timeToLiveMinutes must be a whole number above 0/,
    );
    expect(() => registered({ catalog: { ...alarm, proof: { keepDays: amount } } })).toThrow(
      /proof\.keepDays must be a whole number of days above 0/,
    );
  });
});

describe("notifications that share a category", () => {
  const both = (first: Declaration, second: Declaration) => () =>
    register({ "shop:one": first, "billing:two": second });

  test.each<[string, Declaration, Declaration]>([
    ["the same kind, no roles", { catalog: notice }, { catalog: notice }],
    ["the same roles in any order", roles("TenantAdmin", "Member"), roles("Member", "TenantAdmin")],
    [
      "an address entry, which is not compared",
      roles("TenantAdmin"),
      { catalog: { ...notice, audience: "address" } },
    ],
  ])("may have %s", (_name, first, second) => {
    expect(both(first, second)).not.toThrow();
  });

  test.each<[string, Declaration, Declaration, RegExp]>([
    [
      "two kinds",
      { catalog: { ...notice, category: "billing" } },
      { catalog: { ...security, category: "billing" } },
      /category "billing".*one kind/,
    ],
    [
      "roles on one side only",
      { catalog: notice },
      roles("TenantAdmin"),
      /"billing:notify:two" has recipientRoles \[TenantAdmin\].*"shop:notify:one" has no recipientRoles.*category of its own/,
    ],
    ["different roles", roles("TenantAdmin"), roles("Member"), /same recipientRoles/],
  ])("may not have %s", (_name, first, second, message) => {
    expect(both(first, second)).toThrow(message);
  });
});

describe("r.notification template declaration", () => {
  const template = {
    variables: { name: templateVariable.text({ required: true }) },
    template: { de: { body: "<p>Hallo</p>" } },
    meta: { de: { subject: "Hallo" } },
  };
  const localizedTemplate = () => ({ de: { body: "<p>Hallo</p>", meta: { subject: "Hallo" } } });
  const triggered = { trigger: { on: "create" }, recipient: () => null, data: () => ({}) };

  test.each<[string, Declaration]>([
    ["template and meta", { ...template, ...triggered }],
    ["localizedTemplate", { variables: template.variables, localizedTemplate }],
  ])("%s registers", (_name, declaration) => {
    expect(registered(declaration)).toMatchObject({
      template: template.template,
      meta: template.meta,
    });
  });

  test("trigger, recipient and data may be left out", () => {
    const definition = registered({ variables: template.variables });
    expect(definition).toBeDefined();
    expect(definition?.trigger).toBeUndefined();
  });

  test("only a notification with a template needs a kebab-case name", () => {
    expect(() => register({ "shop:welcomeMail": triggered })).not.toThrow();
    expect(() => register({ "shop:welcomeMail": template })).toThrow(/kebab-case/);
  });

  test.each<[string, Declaration, RegExp]>([
    ["a locale without meta subject", { ...template, meta: {} }, /no meta\.de\.subject/],
    [
      "an invalid variable name",
      { ...template, variables: { "bad-name": templateVariable.text() } },
      /not a valid placeholder name/,
    ],
    [
      "an invalid variable name in list items",
      {
        ...template,
        variables: { lines: templateVariable.list({ constructor: templateVariable.text() }) },
      },
      /constructor/,
    ],
    [
      "a trigger without recipient and data",
      { trigger: triggered.trigger },
      /trigger but no recipient and data/,
    ],
    ["template next to localizedTemplate", { ...template, localizedTemplate }, /pick one/],
  ])("%s is rejected", (_name, declaration, message) => {
    expect(() => registered(declaration)).toThrow(message);
  });

  const placeholders = ["tenantName", "signature", "imprint", "unsubscribeUrl", "companyIban"];
  test.each([
    ...[...placeholders, "companyAddress"].map(
      (name) => [name, /collides with a system placeholder/] as const,
    ),
    ...["link", "money", "date"].map((name) => [name, new RegExp(name)] as const),
  ])("the variable name %s is reserved", (name, message) => {
    const variables = { [name]: templateVariable.text() };
    expect(() => registered({ ...template, variables })).toThrow(message);
  });
});

describe("r.notification record mapping", () => {
  const variables = { name: templateVariable.text(), city: templateVariable.text() };
  const onto = (map: Record<string, string>, entity = "shop-contact") => ({
    variables,
    record: { entity, map },
  });

  test.each([[{ name: "name", city: "city" }], [{ name: "id" }]])("%j registers", (map) => {
    expect(registered(onto(map))?.record).toEqual({ entity: "shop-contact", map });
  });

  test.each<[string, Declaration, RegExp]>([
    [
      "an unregistered entity",
      onto({ name: "name" }, "ghost"),
      /shop:notify:message.*entity "ghost" is not registered/,
    ],
    [
      "no declared variables",
      { record: onto({ name: "name" }).record },
      /needs declared variables/,
    ],
    ["an undeclared variable", onto({ nope: "name" }), /"nope" is not a declared variable/],
    [
      "a path that starts with no entity field",
      onto({ name: "missing.deep" }),
      /does not start with a field of entity "shop-contact"/,
    ],
  ])("%s is rejected", (_name, declaration, message) => {
    expect(() => registered(declaration)).toThrow(message);
  });
});

describe("r.notification renamedFrom", () => {
  const formerly = (...renamedFrom: string[]) => ({ renamedFrom });

  test("declared former names land on the registered notification", () => {
    expect(registered(formerly("shop:notify:invoice"))?.renamedFrom).toEqual([
      "shop:notify:invoice",
    ]);
  });

  test.each<[string, string, Declaration, RegExp]>([
    ["its own name", "shop:notify:message", {}, /shop:notify:message.*current notification name/],
    ["another current name", "orders:notify:shipped", {}, /current notification name/],
    ['the wildcard "*"', "*", {}, /wildcard/],
    [
      "an alias of another notification",
      "shop:notify:invoice",
      formerly("shop:notify:invoice"),
      /shop:notify:message.*orders:notify:shipped|orders:notify:shipped.*shop:notify:message/,
    ],
  ])("%s is rejected as an alias", (_name, alias, other, message) => {
    const declarations = { "shop:message": formerly(alias), "orders:shipped": other };
    expect(() => register(declarations)).toThrow(message);
  });
});
