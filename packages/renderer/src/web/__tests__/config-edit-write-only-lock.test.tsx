// A write-only secret marks its stored value with a lock and keeps its input mounted while typing.

import { describe, expect, test } from "bun:test";
import { mountSecretScreen, renderSecretScreen } from "./_config-edit-secret-helpers.tsx";
import { screen } from "./test-utils.tsx";

describe("configEdit write-only secret lock", () => {
  test("the set marker carries a lock icon", async () => {
    await mountSecretScreen(true);
    const marker = await screen.findByTestId("field-write-only-set-apiKey");
    expect(marker.parentElement?.querySelector("svg")).not.toBeNull();
  });

  test("the input revealed by Replace carries a lock icon", async () => {
    const { input } = await renderSecretScreen(true);
    expect(input.closest("[data-testid=field-apiKey]")?.querySelector("svg")).not.toBeNull();
  });

  test("typing keeps the same focused input element and its value", async () => {
    const { user, input } = await renderSecretScreen(true);
    await user.type(input, "abc");
    expect(screen.getByTestId("field-apiKey").querySelector("input")).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("abc");
  });
});
