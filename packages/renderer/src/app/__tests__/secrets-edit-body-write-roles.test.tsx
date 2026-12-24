// secretsEdit: keys the viewer cannot write are hidden, not read-only (the server's write gate
// stays authoritative), and a transport failure leaves the form usable.

import { describe, expect, test } from "bun:test";
import type { SecretsEditScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import type { SectionProps } from "../../primitives.tsx";
import { screen } from "../../web/__tests__/test-utils.tsx";
import { press, type ScreenSetup, showScreen } from "./_screen-stage.tsx";
import { typedForm, typedInput, typeText } from "./_typed-form-stage.tsx";

const systemAdminOnly = { roles: ["SystemAdmin"] };
const secrets: SecretsEditScreenDefinition = {
  id: "secrets",
  type: "secretsEdit",
  secretKeys: {
    "stripe-api-key": "stripe:secret:api-key",
    "stripe-open": "stripe:secret:open",
    "mailer-password": "mailer:secret:password",
  },
  fieldLabels: {
    "stripe-api-key": "Stripe key",
    "stripe-open": "Stripe open",
    "mailer-password": "Mailer password",
  },
  fieldAccess: { "stripe-api-key": systemAdminOnly, "mailer-password": systemAdminOnly },
  sections: [
    { title: "stripe.settings", fields: ["stripe-api-key", "stripe-open"] },
    { title: "mailer.settings", fields: ["mailer-password"] },
  ],
};
const TitledSection = ({ title, children }: SectionProps): ReactNode => (
  <section aria-label={String(title)}>{children}</section>
);
async function openSecrets(setup: ScreenSetup) {
  const primitives = { ...typedForm, Section: TitledSection };
  const view = showScreen(secrets, { data: [], primitives, ...setup });
  await screen.findByRole("region", { name: "stripe.settings" });
  return view;
}
const labels = (selector: string) =>
  [...document.querySelectorAll(selector)].map((element) => element.getAttribute("aria-label"));

describe("secretsEdit", () => {
  const all = ["stripe-api-key", "stripe-open", "mailer-password"];
  test.each<[string, readonly string[] | undefined, string[], string[]]>([
    ["with the write role", ["SystemAdmin"], all, ["stripe.settings", "mailer.settings"]],
    ["without the write role", ["TenantAdmin"], ["stripe-open"], ["stripe.settings"]],
    ["of unknown roles", undefined, ["stripe-open"], ["stripe.settings"]],
  ])(
    "a viewer %s sees only writable keys and no empty section",
    async (_who, roles, inputs, sections) => {
      await openSecrets({ roles });
      expect(labels("input")).toEqual(inputs);
      expect(labels("section")).toEqual(sections);
    },
  );

  test("submit sends set commands only for visible fields", async () => {
    const { dispatcher } = await openSecrets({ roles: ["TenantAdmin"] });
    typeText("stripe-open", "sk-open");
    await press("secrets-edit-submit");
    expect(dispatcher.sent).toEqual([
      { type: "secrets:write:set", payload: { key: "stripe:secret:open", value: "sk-open" } },
    ]);
  });

  test("a rejecting batch shows an error, re-enables the form and keeps the draft", async () => {
    const networkDown = () => Promise.reject(new Error("network down"));
    await openSecrets({ server: { write: networkDown, batch: networkDown } });
    typeText("stripe-open", "sk-123");
    await press("secrets-edit-submit");
    expect(screen.getByTestId("secrets-edit-error").textContent).toBe("Something went wrong.");
    expect(typedInput("stripe-open").disabled).toBe(false);
    expect(typedInput("stripe-open").value).toBe("sk-123");
  });
});
