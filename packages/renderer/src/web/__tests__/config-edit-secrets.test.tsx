// Write-only secrets in configEdit: masked when stored, replaced or removed, never shown again.
import { describe, expect, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import {
  configScreen,
  mountConfig,
  resetCommand,
  save,
  saveWith,
  setCommand,
  showConfig,
} from "./_config-edit-stage.tsx";
import { type Answer, click, inputOf, screen, typeInto, waitFor } from "./test-utils.tsx";

const mask = "••••••";
const secret = configScreen({ apiKey: { type: "text", writeOnly: true } }, { scope: "system" });
const storedKey = { stored: { apiKey: mask }, source: "system-row" };
const field = () => screen.getByTestId("field-apiKey");

/** The form with a stored key, its input opened by Replace. */
async function showReplace() {
  const view = await showConfig(secret, storedKey);
  await click(await screen.findByTestId("field-write-only-replace-apiKey"));
  return view;
}

describe("a stored secret", () => {
  test("shows a locked set marker, Replace opens an empty locked input", async () => {
    await showConfig(secret, storedKey);
    const marker = await screen.findByTestId("field-write-only-set-apiKey");
    expect(marker.textContent).toBe("•••••••••• set");
    expect(marker.parentElement?.querySelector("svg")).not.toBeNull();
    expect(field().querySelector("input")).toBeNull();
    await click(screen.getByTestId("field-write-only-replace-apiKey"));
    expect(inputOf("apiKey").value).toBe("");
    expect(inputOf("apiKey").placeholder).toBe("Set — leave empty to keep it");
    expect(field().querySelector("svg")).not.toBeNull();
    expect(document.body.textContent).not.toContain(mask);
  });

  test("typing keeps the same focused input and its value", async () => {
    await showReplace();
    const input = inputOf("apiKey");
    await userEvent.setup().type(input, "abc");
    expect(inputOf("apiKey")).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("abc");
  });

  test("typed and emptied again sends nothing", async () => {
    const { saves } = await showReplace();
    typeInto("apiKey", "x");
    await saveWith("apiKey", "");
    expect(saves).toEqual([]);
  });

  test("a replacement is saved as a set, then it is gone and the marker is back", async () => {
    const { saves } = await showReplace();
    await saveWith("apiKey", "typed_plaintext");
    await waitFor(() =>
      expect(saves).toEqual([[setCommand("apiKey", "typed_plaintext", "system")]]),
    );
    await screen.findByTestId("field-write-only-set-apiKey");
    expect(document.body.innerHTML).not.toContain("typed_plaintext");
    expect(field().querySelector("input")).toBeNull();
  });

  test("removing it is saved as a reset", async () => {
    const { saves } = await showReplace();
    await click(screen.getByRole("button", { name: "Remove stored value" }));
    await save();
    await waitFor(() => expect(saves).toEqual([[resetCommand("apiKey", "system")]]));
  });
});

test.each([
  ["an unset secret", {}],
  ["a value inherited from another scope", { ...storedKey, source: "app-override" }],
])("%s counts as not set here: plain empty input, nothing to remove", async (_name, setup) => {
  await showConfig(secret, setup);
  expect(inputOf("apiKey").value).toBe("");
  expect(inputOf("apiKey").placeholder).toBe("");
  expect(screen.queryByRole("button", { name: "Remove stored value" })).toBeNull();
});

// Such a form is reachable with the union of config and secrets access.
describe("a form with config keys and secret keys", () => {
  const provider = configScreen(
    { host: { type: "text" }, password: { type: "text", writeOnly: true } },
    { secretKeys: { password: "demo:secret:password" } },
  );
  const refused = (code: string, i18nKey: string) => ({
    isSuccess: false,
    error: { code, httpStatus: 403, i18nKey, message: "" },
  });
  const secretsList = (answer: Answer) => ({ answers: { "secrets:query:list": () => answer } });

  test("with secrets access has the secret field", async () => {
    const listed = { isSuccess: true, data: [{ key: "demo:secret:password" }] };
    await showConfig(provider, secretsList(listed));
    screen.getByTestId("field-password");
  });

  test("without it hides the secret field and still saves the config keys", async () => {
    const denied = refused("access_denied", "errors.access.denied");
    const { saves } = await showConfig(provider, secretsList(denied));
    expect(screen.queryByTestId("field-password")).toBeNull();
    await saveWith("host", "smtp.example.com");
    await waitFor(() => expect(saves).toEqual([[setCommand("host", "smtp.example.com")]]));
  });

  test("any other failure of the secrets list shows the error instead of the form", async () => {
    const failed = refused("internal_error", "errors.internal");
    mountConfig(provider, secretsList(failed));
    await screen.findByTestId("kumiko-screen-error");
    expect(screen.queryByTestId("render-edit-form")).toBeNull();
    expect(screen.queryByTestId("field-host")).toBeNull();
  });
});
