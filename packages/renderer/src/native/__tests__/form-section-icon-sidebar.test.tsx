import { afterEach, describe, expect, test } from "bun:test";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext();
await import("../test-setup/react-native-web-alias.ts");
const { createGapCollector } = await import("../gaps.ts");
const { GapCollectorProvider } = await import("../placeholders.tsx");
const { NativeForm, NativeSection } = await import("../form.tsx");

afterEach(cleanup);

describe("native form pieces", () => {
  test("a section icon is drawn beside the title and no longer reported as a gap", () => {
    const gaps = createGapCollector();
    render(
      <GapCollectorProvider collector={gaps}>
        <NativeSection id="s" title="Adresse" icon="check">
          <span>Inhalt</span>
        </NativeSection>
      </GapCollectorProvider>,
    );
    screen.getByText("Adresse");
    expect(gaps.names()).not.toContain("Section icon");
  });

  test("the sidebar content sits below the fields instead of being dropped", () => {
    const gaps = createGapCollector();
    render(
      <GapCollectorProvider collector={gaps}>
        <NativeForm onSubmit={() => {}} sidebar={<span>Briefvorschau</span>}>
          <span>Felder</span>
        </NativeForm>
      </GapCollectorProvider>,
    );
    screen.getByText("Briefvorschau");
    expect(gaps.names()).not.toContain("Form sidebar");
  });
});
