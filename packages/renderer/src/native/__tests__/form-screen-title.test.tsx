import { afterEach, describe, expect, test } from "bun:test";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeForm } = await import("../form.tsx");
const { ScreenTitleContext } = await import("../screen-title-context.ts");

afterEach(cleanup);

describe("Form native: title", () => {
  test("a title the navigation header already shows is left out, subtitle stays", () => {
    render(
      <ScreenTitleContext value="Neuer Vorfall">
        <NativeForm onSubmit={() => {}} title="Neuer Vorfall" subtitle="Was ist passiert?">
          <span>Inhalt</span>
        </NativeForm>
      </ScreenTitleContext>,
    );
    expect(screen.queryByText("Neuer Vorfall")).toBeNull();
    screen.getByText("Was ist passiert?");
  });

  test("a different title is shown", () => {
    render(
      <ScreenTitleContext value="Menü">
        <NativeForm onSubmit={() => {}} title="Neuer Vorfall">
          <span>Inhalt</span>
        </NativeForm>
      </ScreenTitleContext>,
    );
    screen.getByText("Neuer Vorfall");
  });
});
