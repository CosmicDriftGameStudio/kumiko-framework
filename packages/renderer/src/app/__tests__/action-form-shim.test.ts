import { describe, expect, test } from "bun:test";
import type { ActionFormScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import {
  synthesizeActionFormEntity,
  synthesizeActionFormScreen,
  synthesizeSecretMintConfirmScreen,
} from "../action-form-shim.ts";

type ActionForm = Parameters<typeof synthesizeActionFormScreen>[0];

const inviteUser: ActionForm = {
  id: "invite-user",
  type: "actionForm",
  handler: "users:write:invite-user",
  layout: { sections: [{ title: "Invite", fields: ["email"] }] },
  fields: { email: { type: "text" } },
};

describe("synthesizeActionFormEntity", () => {
  test("wraps inline fields as minimal EntityDefinition", () => {
    const entity = synthesizeActionFormEntity({ title: { type: "text" } });
    expect(entity.fields["title"]).toEqual(expect.objectContaining({ type: "text" }));
  });
});

describe("synthesizeActionFormScreen", () => {
  test("maps actionForm screen to entityEdit shape", () => {
    const screen = synthesizeActionFormScreen(inviteUser);
    expect(screen.type).toBe("entityEdit");
    expect(screen.entity).toBe("__action-form__");
    expect(screen.layout).toEqual({ sections: [{ title: "Invite", fields: ["email"] }] });
  });

  // RenderEdit reads these from the synthesized screen: subtitle, header/footer
  // slots, label overrides and the entity whose field texts it reuses.
  type ShimScreen = ReturnType<typeof synthesizeActionFormScreen>;

  test.each<
    [keyof ShimScreen, Partial<ActionFormScreenDefinition>, object, ShimScreen[keyof ShimScreen]]
  >([
    [
      "fieldTextEntities",
      { labelEntity: "order", labelEntityFields: ["email"] },
      { labelEntity: "order" },
      { email: "order" },
    ],
    [
      "description",
      { description: "Invite a new team member by email." },
      {},
      "Invite a new team member by email.",
    ],
    [
      "slots",
      { slots: { footer: { react: { __component: "f" } } } },
      {},
      { footer: { react: { __component: "f" } } },
    ],
    [
      "fieldLabels",
      { fieldLabels: { email: "users:invite.email" } },
      {},
      { email: "users:invite.email" },
    ],
  ])("carries %s through only when declared", (key, declared, undeclared, expected) => {
    expect(synthesizeActionFormScreen({ ...inviteUser, ...declared })[key]).toEqual(expected);
    expect(key in synthesizeActionFormScreen({ ...inviteUser, ...undeclared })).toBe(false);
  });
});

describe("synthesizeSecretMintConfirmScreen", () => {
  const mint: Parameters<typeof synthesizeSecretMintConfirmScreen>[0] = {
    id: "mint-token",
    type: "secretMint",
    handler: "shop:write:token:mint",
    fields: { label: { type: "text" } },
    layout: { sections: [{ title: "Mint", fields: ["label"] }] },
    reveal: { fields: [{ field: "token", label: "Token" }] },
  };
  const confirm: Parameters<typeof synthesizeSecretMintConfirmScreen>[1] = {
    handler: "shop:write:token:confirm",
    fields: { code: { type: "text" } },
    layout: { sections: [{ title: "Confirm", fields: ["code"] }] },
  };

  test("maps the confirm step to the entityEdit shape RenderEdit expects, with a distinct id", () => {
    const screen = synthesizeSecretMintConfirmScreen(mint, confirm);
    expect(screen.id).toBe("mint-token:confirm");
    expect(screen.type).toBe("entityEdit");
    expect(screen.entity).toBe("__action-form__");
    expect(screen.layout).toEqual({ sections: [{ title: "Confirm", fields: ["code"] }] });
  });

  test("carries the mint screen's access rule through to the confirm form", () => {
    const screen = synthesizeSecretMintConfirmScreen(
      { ...mint, access: { roles: ["admin"] } },
      confirm,
    );
    expect(screen.access).toEqual({ roles: ["admin"] });
  });
});
