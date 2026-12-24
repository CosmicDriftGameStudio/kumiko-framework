// The generated Settings-Hub form of an extension selector, rendered from the REAL
// generator output (buildConfigFeatureSchema) — one form for the provider and every
// provider's settings and secrets, shown for the provider picked in the form. The
// chromeless dashboard panel is what an owner with extra panels embeds that form in.

import { describe, expect, mock, test } from "bun:test";
import {
  access,
  buildConfigFeatureSchema,
  createRegistry,
  createTenantConfig,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import type { ScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import * as z from "zod";
import type { MockBatchHandler } from "../../testing.ts";
import { BrowserNav } from "./_browser-nav-stage.tsx";
import { submitButton } from "./_render-edit-stage.tsx";
import { click, inputOf, mountScreen, screen, waitFor } from "./test-utils.tsx";

const TENANT_ADMIN_WRITE = access.roles("TenantAdmin");

const secretsMount = defineFeature("secrets", (r) => {
  r.writeHandler({
    name: "set",
    schema: z.object({ key: z.string(), value: z.string() }),
    handler: async () => ({ isSuccess: true, data: null }),
    access: { roles: ["TenantAdmin"] },
  });
});

const mailFoundation = defineFeature("mail-foundation", (r) => {
  r.translations({ keys: { "mail-foundation.settings": { en: "Mail" } } });
  r.extendsRegistrar("mailTransport", { onRegister: () => undefined });
  const keys = r.config({
    keys: {
      provider: createTenantConfig("text", {
        default: "",
        write: TENANT_ADMIN_WRITE,
        mask: { title: "mail.provider" },
      }),
    },
  });
  r.extensionSelector("mailTransport", keys.provider);
});

const smtp = defineFeature("mail-smtp", (r) => {
  r.applyExtension({ name: "mailTransport", entity: "smtp" });
  r.config({
    keys: {
      host: createTenantConfig("text", {
        default: "",
        write: TENANT_ADMIN_WRITE,
        mask: { title: "smtp.host" },
      }),
    },
  });
  r.secret({ name: "password", label: { en: "SMTP password" }, scope: "tenant", required: true });
});

const inmemory = defineFeature("mail-inmemory", (r) => {
  r.applyExtension({ name: "mailTransport", entity: "inmemory" });
  r.config({
    keys: {
      capture: createTenantConfig("boolean", {
        write: TENANT_ADMIN_WRITE,
        mask: { title: "inmemory.capture" },
      }),
    },
  });
});

const { screens: hubScreens } = buildConfigFeatureSchema(
  createRegistry([secretsMount, mailFoundation, smtp, inmemory]),
);
function generatedScreen(wanted: string): ScreenDefinition {
  const found = hubScreens.find(({ id }) => id === wanted);
  if (found === undefined) throw new Error(`the generator built no screen "${wanted}"`);
  return found;
}
const providerForm = generatedScreen("mail-foundation-tenant");

/** The provider form as the only panel of a dashboard that took over its screen id. */
const inPanel = (chromeless: boolean): ScreenDefinition => ({
  id: providerForm.id,
  type: "dashboard",
  panels: [{ kind: "screen", id: "selection", screen: "embedded-form", chromeless }],
  access: { roles: ["TenantAdmin"] },
});

const SMTP_PASSWORD_KEY = "mail-smtp:secret:password";
const smtpSaved = {
  "mail-foundation:config:provider": { value: "smtp", scope: "tenant", source: "tenant-row" },
};
const storedPassword = { key: SMTP_PASSWORD_KEY, redactedPreview: null };

function showHub(
  options: {
    definition?: ScreenDefinition;
    values?: Record<string, unknown>;
    secrets?: unknown[];
  } = {},
) {
  const { definition = providerForm, values = smtpSaved, secrets = [] } = options;
  const batch = mock<MockBatchHandler>(async () => ({ isSuccess: true, results: [] }));
  const { dispatcher } = mountScreen(definition, {
    server: { batch },
    data: {},
    answers: {
      "config:query:values": values,
      "secrets:query:list": { isSuccess: true, data: secrets },
    },
    feature: {
      featureName: "config",
      screens: [...hubScreens, { ...providerForm, id: "embedded-form", dormant: true }],
    },
    roles: ["TenantAdmin"],
    frame: (view) => <BrowserNav>{view}</BrowserNav>,
  });
  return { sent: dispatcher.sent, batch };
}

const findField = (name: string) => screen.findByTestId(`field-${name}`);
const field = (name: string) => screen.queryByTestId(`field-${name}`);
const pick = async (provider: string) =>
  click(await screen.findByRole("radio", { name: provider }));
const set = (key: string, value: string) => ({
  type: "config:write:set",
  payload: { key, value, scope: "tenant" },
});

describe("generated extension-selector dashboard", () => {
  test("shows the picked provider's settings and secret, before anything is saved", async () => {
    showHub();
    await findField("mail-smtp-host");
    expect(field("mail-smtp-password")).not.toBeNull();
    expect(field("mail-inmemory-capture")).toBeNull();
    expect(screen.queryByTestId("dashboard-panel-mail-smtp-config")).toBeNull();

    await pick("inmemory");
    await findField("mail-inmemory-capture");
    expect(field("mail-smtp-host")).toBeNull();
    expect(field("mail-smtp-password")).toBeNull();
  });

  test.each([
    ["a chromeless panel drops the padded scroll surface and card of the form", true],
    ["without the chromeless option the form keeps its padded surface", false],
  ])("%s", async (_name, chromeless) => {
    showHub({ definition: inPanel(chromeless) });
    await findField("mail-smtp-host");
    const panel = screen.getByTestId("dashboard-panel-selection");
    expect(panel.querySelectorAll("form")).toHaveLength(1);
    expect(panel.querySelector("[data-slot=card]")).toBeNull();
    const surfaces = panel.querySelectorAll("[data-testid=render-edit-form-scroll]");
    expect(surfaces).toHaveLength(chromeless ? 0 : 1);
  });

  test("one save writes the provider, its settings and its password", async () => {
    const { sent, batch } = showHub({ values: {} });
    await pick("smtp");
    await findField("mail-smtp-host");
    await userEvent.type(inputOf("mail-smtp-host"), "smtp.example.test");
    await userEvent.type(inputOf("mail-smtp-password"), "smtp-password-for-the-test");
    await click(submitButton());
    await waitFor(() => expect(sent).not.toHaveLength(0));
    expect(batch).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([
      set("mail-foundation:config:provider", "smtp"),
      set("mail-smtp:config:host", "smtp.example.test"),
      {
        type: "secrets:write:set",
        payload: { key: SMTP_PASSWORD_KEY, value: "smtp-password-for-the-test" },
      },
    ]);
  });

  test("input for a provider that is no longer picked is not saved", async () => {
    const { sent } = showHub({ values: {} });
    await pick("smtp");
    await findField("mail-smtp-host");
    await userEvent.type(inputOf("mail-smtp-host"), "smtp.example.test");
    await pick("inmemory");
    await click(submitButton());
    await waitFor(() => expect(sent).not.toHaveLength(0));
    expect(sent).toEqual([set("mail-foundation:config:provider", "inmemory")]);
  });

  test("a stored password shows as set, and Replace then Remove deletes the secret", async () => {
    const { sent } = showHub({ secrets: [storedPassword] });
    await findField("mail-smtp-password");
    expect(screen.queryByText("•••••••••• set")).not.toBeNull();

    await click(screen.getByRole("button", { name: "Replace" }));
    expect(inputOf("mail-smtp-password").placeholder).toBe("Set — leave empty to keep it");
    await click(screen.getByRole("button", { name: "Remove stored value" }));
    await click(submitButton());
    await waitFor(() => expect(sent).not.toHaveLength(0));
    expect(sent).toEqual([{ type: "secrets:write:delete", payload: { key: SMTP_PASSWORD_KEY } }]);
  });
});
