//
// Unit tests for the secretsEdit screen type. Secrets are write-only — the
// security invariant this file exists to pin: an input NEVER starts pre-filled
// with the redacted preview, and no dispatched payload ever carries that
// preview string next to the plaintext the user typed.

import { describe, expect, mock, test } from "bun:test";
import type { SecretsEditScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import type { Command, DispatcherError } from "../../headless/index.ts";
import {
  type MockBatchHandler,
  type MockWriteHandler,
  type MountScreenOptions,
  mountScreen,
  screen,
  waitFor,
} from "./test-utils.tsx";

const secretsScreen: SecretsEditScreenDefinition = {
  id: "secrets",
  type: "secretsEdit",
  secretKeys: { "stripe-api-key": "stripe:secret:api-key" },
  fieldLabels: { "stripe-api-key": "config.secret.stripe.api-key.label" },
  sections: [{ fields: ["stripe-api-key"] }],
};
const requiredScreen: SecretsEditScreenDefinition = {
  ...secretsScreen,
  requiredFields: ["stripe-api-key"],
};

const secretsCopy = {
  en: {
    "config.secrets.saved": "Saved",
    "config.secrets.notSet": "Not set",
    "config.secrets.stored": "Stored: {preview}",
  },
};

const storedKey = {
  key: "stripe:secret:api-key",
  redactedPreview: "sk_***abc",
  hint: null,
};

async function mountSecrets(
  options: MountScreenOptions & { readonly definition?: SecretsEditScreenDefinition } = {},
) {
  const { definition = secretsScreen, ...mountOptions } = options;
  mountScreen(definition, { data: [], appFeatures: [], ...mountOptions });
  await screen.findByTestId("secrets-edit-form");
}

const input = (field = "stripe-api-key") =>
  screen.getByTestId(`secret-input-${field}`) as HTMLInputElement;
const submit = () => screen.getByTestId("secrets-edit-submit") as HTMLButtonElement;

const batchOk = () =>
  mock<MockBatchHandler>(async (_commands: readonly Command[]) => ({
    isSuccess: true as const,
    results: [],
  }));
const writeOk = () =>
  mock<MockWriteHandler>(async (_type: string, _payload: unknown) => ({
    isSuccess: true as const,
    data: {},
  }));

function firstBatch(batchSpy: ReturnType<typeof batchOk>) {
  const commands = batchSpy.mock.calls[0]?.[0];
  if (!commands) throw new Error("batchSpy not called");
  return commands;
}

describe("KumikoScreen / secretsEdit", () => {
  test("a set secret shows its redacted preview while the input stays empty", async () => {
    await mountSecrets({ data: [storedKey], translations: secretsCopy });

    await screen.findByText("Stored: sk_***abc");
    expect(screen.getByTestId("secret-saved-stripe-api-key").textContent).toContain("Saved");
    expect(input().value).toBe("");
  });

  test("untitled feature sections share ONE band with one labelled row per secret", async () => {
    await mountSecrets({
      definition: {
        id: "secrets",
        type: "secretsEdit",
        secretKeys: { "a-key": "a:secret:key", "b-key": "b:secret:key" },
        fieldLabels: { "a-key": "A label", "b-key": "B label" },
        sections: [{ fields: ["a-key"] }, { fields: ["b-key"] }],
      },
    });
    expect(document.querySelectorAll("section").length).toBe(1);
    expect(screen.getByTestId("field-a-key").textContent).toContain("A label");
    expect(screen.getByTestId("field-b-key").textContent).toContain("B label");
  });

  test("submitting with no input dispatches nothing", async () => {
    const batchSpy = batchOk();
    await mountSecrets({ server: { batch: batchSpy } });
    await userEvent.setup().click(submit());
    expect(batchSpy).not.toHaveBeenCalled();
  });

  test("Save disabled while clean; typing enables it, Discard clears the input", async () => {
    const user = userEvent.setup();
    await mountSecrets();
    expect(submit().disabled).toBe(true);
    expect(screen.queryByTestId("secrets-edit-discard")).toBeNull();

    await user.type(input(), "abc");
    expect(submit().disabled).toBe(false);
    await user.click(screen.getByTestId("secrets-edit-discard"));
    expect(input().value).toBe("");
    expect(submit().disabled).toBe(true);
  });

  test("saving dispatches one secrets:write:set with plaintext, never the preview", async () => {
    const batchSpy = batchOk();
    const user = userEvent.setup();
    await mountSecrets({ data: [storedKey], server: { batch: batchSpy } });

    await user.type(input(), "sk_live_newvalue");
    await user.click(submit());

    await waitFor(() => expect(batchSpy).toHaveBeenCalledTimes(1));
    const commands = firstBatch(batchSpy);
    expect(commands).toEqual([
      {
        type: "secrets:write:set",
        payload: { key: "stripe:secret:api-key", value: "sk_live_newvalue" },
      },
    ]);
    // The security invariant this test exists for: the preview never rides
    // along in a write payload next to the plaintext.
    expect(JSON.stringify(commands)).not.toContain("sk_***abc");
  });

  test("an unset required secret shows a Not set badge in the bad tone", async () => {
    await mountSecrets({ definition: requiredScreen, translations: secretsCopy });

    const badge = await screen.findByTestId("secret-not-set-stripe-api-key");
    expect(badge.textContent).toContain("Not set");
    expect(badge.className).toContain("status-bad");
  });

  test("a set required secret shows Saved, not Not set", async () => {
    const qualifiedKey = requiredScreen.secretKeys["stripe-api-key"];
    await mountSecrets({
      definition: requiredScreen,
      data: [{ ...storedKey, key: qualifiedKey }],
      translations: secretsCopy,
    });

    await screen.findByText("Stored: sk_***abc");
    expect(screen.queryByTestId("secret-not-set-stripe-api-key")).toBeNull();
    screen.getByTestId("secret-saved-stripe-api-key");
  });

  test("an unset required secret does not block saving a different secret", async () => {
    const API_PARAM = "stripe:secret:[REDACTED:API key param]";
    const HOOK_PARAM = "stripe:secret:[REDACTED:webhook param]";
    const batchSpy = batchOk();
    const user = userEvent.setup();
    await mountSecrets({
      definition: {
        id: "secrets",
        type: "secretsEdit",
        secretKeys: { "stripe-api-key": API_PARAM, "webhook-secret": HOOK_PARAM },
        fieldLabels: {
          "stripe-api-key": "config.secret.stripe.api-key.label",
          "webhook-secret": "config.secret.stripe.webhook.label",
        },
        sections: [{ fields: ["stripe-api-key", "webhook-secret"] }],
        requiredFields: ["stripe-api-key"],
      },
      server: { batch: batchSpy },
    });
    expect(input().required).toBe(false);

    await user.type(input("webhook-secret"), "whsec_newvalue");
    await user.click(submit());

    await waitFor(() => expect(batchSpy).toHaveBeenCalledTimes(1));
    expect(firstBatch(batchSpy)).toEqual([
      { type: "secrets:write:set", payload: { key: HOOK_PARAM, value: "whsec_newvalue" } },
    ]);
  });

  async function openDeleteDialog() {
    const writeSpy = writeOk();
    const user = userEvent.setup();
    await mountSecrets({ data: [storedKey], server: { write: writeSpy } });
    await user.click(screen.getByTestId("secret-delete-stripe-api-key"));
    return { writeSpy, user };
  }

  test("delete dispatches secrets:write:delete with the qualified key", async () => {
    const { writeSpy, user } = await openDeleteDialog();
    expect(writeSpy).not.toHaveBeenCalled();
    await user.click(await screen.findByTestId("secrets-delete-dialog-confirm"));

    await waitFor(() => expect(writeSpy).toHaveBeenCalledTimes(1));
    expect(writeSpy).toHaveBeenCalledWith("secrets:write:delete", {
      key: "stripe:secret:api-key",
    });
  });

  test("cancelling the delete confirmation dispatches nothing", async () => {
    const { writeSpy, user } = await openDeleteDialog();
    await user.click(await screen.findByTestId("secrets-delete-dialog-cancel"));

    expect(writeSpy).not.toHaveBeenCalled();
  });

  test("a failed save shows the error and never renders the typed plaintext", async () => {
    const plaintext = "sk_live_wouldbeleakedifechoed";
    const serverError: DispatcherError = {
      code: "TENANT_SECRET_WRITE_CONFLICT",
      httpStatus: 409,
      i18nKey: "secrets:errors.writeConflict",
      message: "Could not save secret: a concurrent update conflicted, please retry.",
    };
    const batch = mock<MockBatchHandler>(async (_commands: readonly Command[]) => ({
      isSuccess: false as const,
      error: serverError,
      failedIndex: 0,
      results: [],
    }));
    const user = userEvent.setup();
    await mountSecrets({ server: { batch } });

    await user.type(input(), plaintext);
    await user.click(submit());

    await screen.findByTestId("secrets-edit-error");
    expect(screen.getByTestId("secrets-edit-error").textContent).toContain(serverError.message);
    // The drafted plaintext must never leak into the error surface (or
    // anywhere else in the DOM besides the input's own `value`).
    expect(document.body.textContent).not.toContain(plaintext);
  });
});
