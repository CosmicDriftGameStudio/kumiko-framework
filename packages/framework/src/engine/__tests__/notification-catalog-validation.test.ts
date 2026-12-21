import { describe, expect, test } from "bun:test";
import type { NotificationCatalogEntry } from "@cosmicdrift/kumiko-types/config";
import { defineFeature } from "../define-feature.ts";
import { createRegistry } from "../registry.ts";

type Declaration = {
  readonly unsubscribe?: boolean;
  readonly requiresOptIn?: boolean;
  readonly catalog?: NotificationCatalogEntry;
};

function mailer(feature: string, name: string, declaration: Declaration) {
  return defineFeature(feature, (r) => {
    r.notification({ name, ...declaration });
  });
}

const notice: NotificationCatalogEntry = {
  kind: "notice",
  category: "quota",
  channels: { inApp: "on", email: "off" },
  timeToLiveMinutes: 60,
};

const security: NotificationCatalogEntry = {
  kind: "security",
  category: "sign-in",
  channels: { email: "on" },
  timeToLiveMinutes: 10,
};

const marketing: NotificationCatalogEntry = {
  kind: "marketing",
  category: "tips",
  channels: { email: "off" },
  timeToLiveMinutes: 4320,
};

const register = (declaration: Declaration) => () =>
  createRegistry([mailer("shop", "message", declaration)]);

describe("r.notification catalog entry", () => {
  test("valid entries of every kind register and are kept on the definition", () => {
    const registry = createRegistry([
      defineFeature("shop", (r) => {
        r.notification({ name: "quota", catalog: notice });
        r.notification({ name: "code", catalog: security });
        r.notification({
          name: "tips",
          catalog: marketing,
          requiresOptIn: true,
          unsubscribe: true,
        });
      }),
    ]);
    expect(registry.getAllNotifications().get("shop:notify:quota")?.catalog).toEqual(notice);
    expect(registry.getAllNotifications().get("shop:notify:tips")?.catalog?.kind).toBe("marketing");
  });

  test("a notification without a catalog entry is unchanged", () => {
    expect(register({})).not.toThrow();
  });

  test("a category that is not kebab-case is rejected and names the notification", () => {
    expect(register({ catalog: { ...notice, category: "Quota Left" } })).toThrow(
      /shop:notify:message.*category "Quota Left" must be kebab-case/,
    );
  });

  test.each([0, -5, 1.5, Number.NaN])("timeToLiveMinutes %p is rejected", (minutes) => {
    expect(register({ catalog: { ...notice, timeToLiveMinutes: minutes } })).toThrow(
      /timeToLiveMinutes must be a whole number above 0/,
    );
  });

  test("an empty channel list is rejected", () => {
    expect(register({ catalog: { ...notice, channels: {} } })).toThrow(/channels is empty/);
  });

  test("security with an off channel is rejected", () => {
    expect(register({ catalog: { ...security, channels: { email: "on", push: "off" } } })).toThrow(
      /every channel must be "on"/,
    );
  });

  test.each([{ unsubscribe: true }, { requiresOptIn: true }])(
    "security with %p is rejected",
    (extra) => {
      expect(register({ catalog: security, ...extra })).toThrow(
        /never carries an unsubscribe link or needs an opt-in/,
      );
    },
  );

  test.each(["notice", "alarm"] as const)("%s with requiresOptIn is rejected", (kind) => {
    expect(register({ catalog: { ...notice, kind }, requiresOptIn: true })).toThrow(
      /cannot use requiresOptIn: true.*"off"/,
    );
  });

  test("marketing without requiresOptIn is rejected", () => {
    expect(register({ catalog: marketing, unsubscribe: true })).toThrow(/requiresOptIn: true/);
  });

  test("marketing with an on channel is rejected", () => {
    expect(
      register({
        catalog: { ...marketing, channels: { email: "on" } },
        requiresOptIn: true,
        unsubscribe: true,
      }),
    ).toThrow(/every channel must be "off"/);
  });

  test("marketing by email without unsubscribe is rejected", () => {
    expect(register({ catalog: marketing, requiresOptIn: true })).toThrow(/unsubscribe: true/);
  });

  test("marketing without the email channel needs no unsubscribe", () => {
    expect(
      register({
        catalog: { ...marketing, channels: { push: "off" } },
        requiresOptIn: true,
      }),
    ).not.toThrow();
  });

  test("one category under two kinds is rejected, also across features", () => {
    expect(() =>
      createRegistry([
        mailer("shop", "quota", { catalog: { ...notice, category: "billing" } }),
        mailer("billing", "invoice", { catalog: { ...security, category: "billing" } }),
      ]),
    ).toThrow(/category "billing".*one kind/);
  });

  test("sound is allowed on an alarm only", () => {
    const alarm: NotificationCatalogEntry = {
      kind: "alarm",
      category: "outage",
      channels: { push: "on" },
      timeToLiveMinutes: 5,
      sound: true,
    };
    expect(register({ catalog: alarm })).not.toThrow();
    for (const other of [notice, security, marketing]) {
      expect(
        register({
          catalog: { ...other, sound: true },
          ...(other.kind === "marketing" && { requiresOptIn: true, unsubscribe: true }),
        }),
      ).toThrow(/sound is only for kind "alarm"/);
    }
  });

  test("one category with the same kind in two notifications is fine", () => {
    expect(() =>
      createRegistry([
        mailer("shop", "quota", { catalog: notice }),
        mailer("billing", "usage", { catalog: notice }),
      ]),
    ).not.toThrow();
  });

  describe("proof and substitute", () => {
    const withMail: NotificationCatalogEntry = {
      kind: "alarm",
      category: "contract",
      channels: { email: "on" },
      timeToLiveMinutes: 60,
    };

    test("a proof with or without keepDays and a substitute register", () => {
      expect(register({ catalog: { ...withMail, proof: {}, substitute: true } })).not.toThrow();
      expect(register({ catalog: { ...withMail, proof: { keepDays: 365 } } })).not.toThrow();
    });

    test.each([0, -3, 1.5, Number.NaN])("proof.keepDays %p is refused", (keepDays) => {
      expect(register({ catalog: { ...withMail, proof: { keepDays } } })).toThrow(
        /proof\.keepDays must be a whole number of days above 0/,
      );
    });

    test("a proof needs the email channel", () => {
      expect(register({ catalog: { ...notice, channels: { inApp: "on" }, proof: {} } })).toThrow(
        /proof keeps the text of a mail, but the channels have no "email"/,
      );
    });

    test("a proof for security needs the noCredentials declaration", () => {
      expect(register({ catalog: { ...security, proof: {} } })).toThrow(
        /proof for kind "security" needs proof\.noCredentials/,
      );
    });

    test("a placeholder reason in proof.noCredentials is refused", () => {
      const proof = { noCredentials: { reason: "todo" } };
      expect(register({ catalog: { ...security, proof } })).toThrow(
        /proof\.noCredentials: the reason "todo" is a placeholder/,
      );
    });

    test("a security proof with a stated reason registers", () => {
      const proof = {
        noCredentials: { reason: "confirms a contract and carries no code or sign-in link" },
      };
      expect(register({ catalog: { ...security, proof } })).not.toThrow();
    });

    test("a proof is not allowed for marketing", () => {
      expect(
        register({
          catalog: { ...marketing, proof: {} },
          requiresOptIn: true,
          unsubscribe: true,
        }),
      ).toThrow(/proof is not allowed for kind "marketing"/);
    });

    test("a substitute is not allowed for security and marketing", () => {
      expect(register({ catalog: { ...security, substitute: true } })).toThrow(
        /substitute is not allowed for kind "security"/,
      );
      expect(
        register({
          catalog: { ...marketing, substitute: true },
          requiresOptIn: true,
          unsubscribe: true,
        }),
      ).toThrow(/substitute is not allowed for kind "marketing"/);
    });
  });

  describe("recipientRoles", () => {
    test("a non-empty list registers", () => {
      expect(register({ catalog: { ...notice, recipientRoles: ["TenantAdmin"] } })).not.toThrow();
    });

    test("an empty list is refused", () => {
      expect(register({ catalog: { ...notice, recipientRoles: [] } })).toThrow(
        /recipientRoles is empty/,
      );
    });

    test("SystemAdmin is refused and points to audience operator", () => {
      expect(register({ catalog: { ...notice, recipientRoles: ["SystemAdmin"] } })).toThrow(
        /cannot name SystemAdmin.*audience "operator"/,
      );
    });

    test("entries of one category must have the same roles, in any order", () => {
      const twoEntries =
        (first: readonly string[] | undefined, second: readonly string[] | undefined) => () =>
          createRegistry([
            defineFeature("shop", (r) => {
              r.notification({
                name: "one",
                catalog: { ...notice, ...(first && { recipientRoles: first }) },
              });
              r.notification({
                name: "two",
                catalog: { ...notice, ...(second && { recipientRoles: second }) },
              });
            }),
          ]);
      expect(twoEntries(["TenantAdmin", "Member"], ["Member", "TenantAdmin"])).not.toThrow();
      expect(twoEntries(undefined, undefined)).not.toThrow();
      expect(twoEntries(undefined, ["TenantAdmin"])).toThrow(
        /"shop:notify:two" has recipientRoles \[TenantAdmin\].*"shop:notify:one" has no recipientRoles.*category of its own/,
      );
      expect(twoEntries(["TenantAdmin"], ["Member"])).toThrow(/same recipientRoles/);
    });

    test("an address entry of the category is not compared", () => {
      expect(() =>
        createRegistry([
          defineFeature("shop", (r) => {
            r.notification({
              name: "one",
              catalog: { ...notice, recipientRoles: ["TenantAdmin"] },
            });
            r.notification({ name: "two", catalog: { ...notice, audience: "address" } });
          }),
        ]),
      ).not.toThrow();
    });

    test("kind security takes it too, for a message only some members ever receive", () => {
      expect(register({ catalog: { ...security, recipientRoles: ["TenantAdmin"] } })).not.toThrow();
    });

    test("it cannot be combined with audience", () => {
      expect(
        register({ catalog: { ...notice, audience: "operator", recipientRoles: ["TenantAdmin"] } }),
      ).toThrow(/cannot be combined with audience "operator"/);
    });
  });
});
