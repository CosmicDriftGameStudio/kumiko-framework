// The pure parts of an action form: the synthesized edit screen, the record id, the header summary
// and what the success box reads out of the handler's answer.

import { describe, expect, test } from "bun:test";
import type { ActionFormScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { Translate } from "../../headless/index.ts";
import { parseActionFormDownloads } from "../action-form-downloads.ts";
import {
  synthesizeActionFormEntity,
  synthesizeActionFormScreen,
  synthesizeSecretMintConfirmScreen,
} from "../action-form-shim.ts";
import { resolveActionFormSummary } from "../action-form-summary.ts";
import { resolveActionFormRecordId, resolveSuccessFacts } from "../action-form-support.tsx";

describe("downloads of the answer", () => {
  const valid = {
    label: "Rows without mail",
    fileName: "without-mail.csv",
    mimeType: "text/csv",
    content: "name;phone\nAda;123\n",
  };
  test.each<[string, unknown, (typeof valid)[]]>([
    ["a well-formed result", { downloads: [valid] }, [valid]],
    ["a result without downloads", { imported: 3 }, []],
    ["no result", null, []],
    // One malformed entry drops the whole list instead of offering a broken file.
    ["an entry without a file name", { downloads: [valid, { ...valid, fileName: "" }] }, []],
    ["an entry that is only a label", { downloads: [{ label: "x" }] }, []],
    ["downloads that are no list", { downloads: "nope" }, []],
  ])("%s", (_what, answer, downloads) => {
    expect(parseActionFormDownloads(answer)).toEqual(downloads);
  });
});

describe("success facts", () => {
  test("label placeholders come from result fields, typed ones formatted", () => {
    const labelParams = { until: { field: "endsAt", type: "date" }, plan: "planName" } as const;
    const [fact] = resolveSuccessFacts(
      [{ field: "seats", label: "k.until", labelParams }],
      { seats: 3, endsAt: "2026-12-31", planName: "Pro" },
      (key, params) => `${key}|${String(params?.["plan"])}|${String(params?.["until"])}`,
      "en-US",
    );
    expect(fact?.label).toMatch(/^k\.until\|Pro\|.*2026/);
  });

  test.each([
    ["translated when the fact says it is a key", { valueIsI18nKey: true }, "t(k.loopback)"],
    ["shown raw otherwise", {}, "k.loopback"],
  ] as const)("the value is %s", (_what, flag, line) => {
    const facts = [{ field: "reason", label: "k.reason", ...flag }];
    const translate = (key: string) => `t(${key})`;
    expect(resolveSuccessFacts(facts, { reason: "k.loopback" }, translate, "en-US")).toEqual([
      { key: "0", label: "t(k.reason)", lines: [line] },
    ]);
  });
});

describe("record id", () => {
  type Sources = Partial<Parameters<typeof resolveActionFormRecordId>[0]>;
  const both = { id: "generic", leaseId: "lease" };
  test.each<[string, Sources, string | undefined]>([
    ["idParam in the prefill", { prefill: { leaseId: "lease" } }, "lease"],
    ["idParam in the URL", { searchParams: { leaseId: "lease" } }, "lease"],
    [
      "the route before every other source",
      { routeEntityId: "route", prefill: both, searchParams: both },
      "route",
    ],
    ["idParam before the generic id in the prefill", { prefill: both }, "lease"],
    ["idParam before the generic id in the URL", { searchParams: both }, "lease"],
    ["the generic id as fallback", { prefill: { id: "generic" } }, "generic"],
    [
      "the prefill before the URL",
      { prefill: { leaseId: "lease" }, searchParams: { id: "url", leaseId: "url lease" } },
      "lease",
    ],
    ["nothing for an empty value", { prefill: { leaseId: "" } }, undefined],
  ])("is %s", (_what, sources, id) => {
    const none = { routeEntityId: undefined, prefill: undefined, searchParams: {} };
    expect(resolveActionFormRecordId({ ...none, idParam: "leaseId", ...sources })).toBe(id);
  });
});

describe("synthesized edit screen", () => {
  const inviteUser: ActionFormScreenDefinition = {
    id: "invite-user",
    type: "actionForm",
    handler: "users:write:invite-user",
    layout: { sections: [{ title: "Invite", fields: ["email"] }] },
    fields: { email: { type: "text" } },
  };

  test("the inline fields become an entity, the screen an entityEdit over it", () => {
    const entity = synthesizeActionFormEntity(inviteUser.fields);
    expect(entity.fields["email"]).toEqual(expect.objectContaining({ type: "text" }));
    expect(synthesizeActionFormScreen(inviteUser)).toMatchObject({
      type: "entityEdit",
      entity: "__action-form__",
      layout: { sections: [{ title: "Invite", fields: ["email"] }] },
    });
  });

  // RenderEdit reads these from the synthesized screen: subtitle, header/footer slots, label
  // overrides and the entity whose field texts it reuses.
  type ShimScreen = ReturnType<typeof synthesizeActionFormScreen>;
  const slots = { footer: { react: { __component: "f" } } };
  const fieldLabels = { email: "users:invite.email" };
  test.each<
    [keyof ShimScreen, Partial<ActionFormScreenDefinition>, object, ShimScreen[keyof ShimScreen]]
  >([
    [
      "fieldTextEntities",
      { labelEntity: "order", labelEntityFields: ["email"] },
      { labelEntity: "order" },
      { email: "order" },
    ],
    ["description", { description: "Invite by email." }, {}, "Invite by email."],
    ["slots", { slots }, {}, slots],
    ["fieldLabels", { fieldLabels }, {}, fieldLabels],
  ])("carries %s through only when declared", (key, declared, undeclared, expected) => {
    expect(synthesizeActionFormScreen({ ...inviteUser, ...declared })[key]).toEqual(expected);
    expect(key in synthesizeActionFormScreen({ ...inviteUser, ...undeclared })).toBe(false);
  });

  test("the confirm step of a secret mint gets its own id and the access of the mint", () => {
    const mint: Parameters<typeof synthesizeSecretMintConfirmScreen>[0] = {
      id: "mint-token",
      type: "secretMint",
      handler: "shop:write:token:mint",
      fields: { label: { type: "text" } },
      layout: { sections: [{ title: "Mint", fields: ["label"] }] },
      reveal: { fields: [{ field: "token", label: "Token" }] },
      access: { roles: ["admin"] },
    };
    const confirm: Parameters<typeof synthesizeSecretMintConfirmScreen>[1] = {
      handler: "shop:write:token:confirm",
      fields: { code: { type: "text" } },
      layout: { sections: [{ title: "Confirm", fields: ["code"] }] },
    };
    expect(synthesizeSecretMintConfirmScreen(mint, confirm)).toMatchObject({
      id: "mint-token:confirm",
      type: "entityEdit",
      entity: "__action-form__",
      layout: { sections: [{ title: "Confirm", fields: ["code"] }] },
      access: { roles: ["admin"] },
    });
  });
});

describe("header summary", () => {
  const messages: Readonly<Record<string, string>> = {
    hint: "Goes straight to the {appName} team",
    about: "About {subject}",
  };
  const translate: Translate = (key, params) =>
    (messages[key] ?? key).replace(/\{(\w+)\}/g, (match, name: string) =>
      String(params?.[name] ?? match),
    );
  const params = { appName: "publicstatus" };

  test("fills placeholders from the fixed params of the definition", () => {
    const summary = { title: "hint", params };
    expect(resolveActionFormSummary(summary, undefined, translate, "en-US")).toEqual({
      title: "Goes straight to the publicstatus team",
    });
  });

  test("combines prefill values with fixed params, the fixed params win on a clash", () => {
    const prefill = { subject: "Monitor down", appName: "spoofed" };
    const summary = { title: "hint", subtitle: "about", params };
    expect(resolveActionFormSummary(summary, prefill, translate, "en-US")).toEqual({
      title: "Goes straight to the publicstatus team",
      subtitle: "About Monitor down",
    });
  });
});
