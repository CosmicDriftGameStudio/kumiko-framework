// A real boot accepts success facts next to a redirect that sets onlyWith and rejects the same
// screen without it.

import { expect, test } from "bun:test";
import { setupTestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { stubWrite, translate } from "../../__tests__/boot-fixtures.ts";
import { defineFeature } from "../../define-feature.ts";

const boot = (onlyWith: { readonly onlyWith?: string }) => {
  const probe = defineFeature("redirect-probe", (r) => {
    r.writeHandler(
      stubWrite("send", { schema: z.object({ note: z.string() }), access: { roles: ["User"] } }),
    );
    translate(
      r,
      "screen:cockpit.title",
      "screen:send-form.title",
      "redirect-probe:entity:__action-form__:field:note",
      "redirect-probe.fact.sent",
    );
    r.screen({ id: "cockpit", type: "custom", renderer: { react: "stub" } });
    r.screen({
      id: "send-form",
      type: "actionForm",
      handler: "redirect-probe:write:send",
      fields: { note: { type: "text" } },
      layout: { sections: [{ fields: ["note"] }] },
      redirect: { screen: "cockpit", searchParams: { cmd: "commandId" }, ...onlyWith },
      successFacts: [{ field: "sent", label: "redirect-probe.fact.sent" }],
    });
  });
  return setupTestStack({ features: [probe], validateBoot: "full" });
};

test("success facts next to a redirect with onlyWith boot", async () => {
  const stack = await boot({ onlyWith: "commandId" });
  try {
    expect(stack.registry.getScreen("redirect-probe:screen:send-form")).toMatchObject({
      type: "actionForm",
      redirect: { onlyWith: "commandId" },
    });
  } finally {
    await stack.cleanup();
  }
});

test("the same screen without onlyWith fails the boot", async () => {
  await expect(boot({})).rejects.toThrow(
    /form\/success-facts-with-redirect|sets both redirect and successFacts/,
  );
});
