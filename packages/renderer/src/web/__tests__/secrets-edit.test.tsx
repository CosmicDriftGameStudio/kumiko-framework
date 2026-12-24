// Secrets are write-only. The security invariant this file pins: an input NEVER starts pre-filled
// with the redacted preview, and no payload carries that preview next to the typed plaintext.
import { describe, expect, test } from "bun:test";
import type { SecretsEditScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import {
  click,
  type MockDispatcherOptions,
  type MountScreenOptions,
  mountScreen,
  screen,
  waitFor,
} from "./test-utils.tsx";

const PARAM = "stripe:secret:api-param";
const HOOK = "stripe:secret:webhook";

const secretsScreen: SecretsEditScreenDefinition = {
  id: "secrets",
  type: "secretsEdit",
  secretKeys: { param: PARAM, hook: HOOK },
  fieldLabels: { param: "Param label", hook: "Hook label" },
  sections: [{ fields: ["param"] }, { fields: ["hook"] }],
};

const translations = {
  en: {
    "config.secrets.saved": "Saved",
    "config.secrets.notSet": "Not set",
    "config.secrets.stored": "Stored: {preview}",
    "integrations:secrets.explainer": "Rotate these keys every 90 days.",
  },
};

const PREVIEW = "sk_***abc";
const stored = [{ key: PARAM, redactedPreview: PREVIEW, hint: null }];

async function showSecrets(
  extra: Partial<SecretsEditScreenDefinition> = {},
  options: MountScreenOptions = {},
) {
  const { dispatcher } = mountScreen(
    { ...secretsScreen, ...extra },
    { data: [], translations, ...options },
  );
  await screen.findByTestId("secrets-edit-form");
  return dispatcher.sent;
}

const input = (field: string) => screen.getByTestId<HTMLInputElement>(`secret-input-${field}`);
const type = (field: string, text: string) => userEvent.type(input(field), text);
const saveButton = () => screen.getByTestId<HTMLButtonElement>("secrets-edit-submit");
const badge = (state: "saved" | "not-set") => screen.queryByTestId(`secret-${state}-param`);

describe("KumikoScreen / secretsEdit", () => {
  test("a set secret shows its redacted preview while the input stays empty", async () => {
    await showSecrets({ requiredFields: ["param"] }, { data: stored });
    await screen.findByText(`Stored: ${PREVIEW}`);
    expect(badge("saved")?.textContent).toContain("Saved");
    expect(badge("not-set")).toBeNull();
    expect(input("param").value).toBe("");
  });

  test("an unset required secret shows a Not set badge in the bad tone", async () => {
    await showSecrets({ requiredFields: ["param"] });
    const notSet = await screen.findByTestId("secret-not-set-param");
    expect(notSet.textContent).toContain("Not set");
    expect(notSet.className).toContain("status-bad");
  });

  test("untitled feature sections share ONE band with one labelled row per secret", async () => {
    await showSecrets();
    expect(document.querySelectorAll("section").length).toBe(1);
    expect(screen.getByTestId("field-param").textContent).toContain("Param label");
    expect(screen.getByTestId("field-hook").textContent).toContain("Hook label");
  });

  test.each([
    ["plain text", "Shared across every integration.", "Shared across every integration."],
    ["an i18n key", "integrations:secrets.explainer", "Rotate these keys every 90 days."],
  ])("description as %s renders as the form's subtitle", async (_name, description, text) => {
    await showSecrets({ description });
    expect(screen.getByTestId("secrets-edit-form-subtitle").textContent).toBe(text);
  });

  test("without a description there is no subtitle", async () => {
    await showSecrets();
    expect(screen.queryByTestId("secrets-edit-form-subtitle")).toBeNull();
  });

  test("Save is disabled and sends nothing while clean; Discard clears the typed input", async () => {
    const sent = await showSecrets();
    expect(saveButton().disabled).toBe(true);
    expect(screen.queryByTestId("secrets-edit-discard")).toBeNull();
    await click(saveButton());
    expect(sent).toEqual([]);

    await type("param", "abc");
    expect(saveButton().disabled).toBe(false);
    await click(screen.getByTestId("secrets-edit-discard"));
    expect(input("param").value).toBe("");
    expect(saveButton().disabled).toBe(true);
  });

  test.each([
    ["a new value over a stored one", "param", PARAM, stored],
    ["one secret while a required other one is unset", "hook", HOOK, []],
  ])("saving %s sends one command with only the plaintext", async (_name, field, key, data) => {
    const sent = await showSecrets({ requiredFields: ["param"] }, { data });
    expect(input("param").required).toBe(false);
    await type(field, "new-plaintext");
    await click(saveButton());
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent).toEqual([{ type: "secrets:write:set", payload: { key, value: "new-plaintext" } }]);
  });

  test.each([
    ["confirm", [{ type: "secrets:write:delete", payload: { key: PARAM } }]],
    ["cancel", []],
  ])("the delete dialog: %s decides whether the secret is deleted", async (answer, commands) => {
    const sent = await showSecrets({}, { data: stored });
    await click(screen.getByTestId("secret-delete-param"));
    const button = await screen.findByTestId(`secrets-delete-dialog-${answer}`);
    expect(sent).toEqual([]);
    await click(button);
    expect(sent).toEqual(commands);
  });

  test("a failed save shows the error and never renders the typed plaintext", async () => {
    const message = "Could not save secret: a concurrent update conflicted, please retry.";
    const batch: MockDispatcherOptions["batch"] = async () => ({
      isSuccess: false,
      error: { code: "conflict", httpStatus: 409, i18nKey: "secrets:errors.conflict", message },
      failedIndex: 0,
      results: [],
    });
    await showSecrets({}, { server: { batch } });
    await type("param", "wouldbeleakedifechoed");
    await click(saveButton());
    expect((await screen.findByTestId("secrets-edit-error")).textContent).toContain(message);
    expect(document.body.textContent).not.toContain("wouldbeleakedifechoed");
  });
});
