// A rebuilt page (a window resize swaps the navigation layout) restores the wizard step; the steps
// before it must still count as passed, or the step bar contradicts the restored position.
import { describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import {
  createRouteMemoryStore,
  RouteMemoryScope,
  type RouteMemoryStore,
} from "../../context/route-memory-context.tsx";
import type { FeatureSchema } from "../../index.ts";
import { DispatcherProvider, ExtensionSectionsProvider, KumikoScreen } from "../../index.ts";
import { createMockDispatcher, render, screen, waitFor } from "./test-utils.tsx";

const profileEntity = {
  fields: {
    fullName: { type: "text", required: true },
    notes: { type: "text", required: false },
  },
} as unknown as EntityDefinition;

const wizardScreen: EntityEditScreenDefinition = {
  id: "profile-edit",
  type: "entityEdit",
  entity: "profile",
  layout: {
    mode: "wizard",
    sections: [
      { title: "Basics", fields: ["fullName"] },
      { kind: "extension", title: "Silent", component: { react: { __component: "NeverReports" } } },
      { title: "Last", fields: ["notes"] },
    ],
  },
};

const schema: FeatureSchema = {
  featureName: "demo",
  entities: { profile: profileEntity },
  screens: [wizardScreen],
};

function NeverReports() {
  return <div data-testid="never-reports" />;
}

const record = { id: "p-1", version: 1, fullName: "Ada Lovelace", notes: null };

async function mountWizard(store: RouteMemoryStore) {
  const dispatcher = createMockDispatcher({
    query: async () => ({ isSuccess: true, data: record }),
  });
  const view = render(
    <RouteMemoryScope store={store} routeKey="edit">
      <DispatcherProvider dispatcher={dispatcher}>
        <ExtensionSectionsProvider value={{ NeverReports }}>
          <KumikoScreen schema={schema} qn="demo:screen:profile-edit" entityId="p-1" />
        </ExtensionSectionsProvider>
      </DispatcherProvider>
    </RouteMemoryScope>,
  );
  await waitFor(() => screen.getByTestId("render-edit-wizard-steps-step-0"));
  return view;
}

const chip = (index: number): HTMLElement =>
  screen.getByTestId(`render-edit-wizard-steps-step-${index}`);
const isDone = (index: number): boolean => chip(index).textContent?.includes("Done") === true;
const currentChipIndex = (): number =>
  [0, 1, 2].find((i) => chip(i).getAttribute("aria-current") === "step") ?? -1;

describe("wizard step bar after the page was rebuilt", () => {
  test("a step passed with Next is still done next to the restored current step", async () => {
    const store = createRouteMemoryStore();
    const first = await mountWizard(store);
    await userEvent.click(chip(1));
    await userEvent.click(screen.getByTestId("render-edit-wizard-next"));
    expect(currentChipIndex()).toBe(2);
    expect(isDone(1)).toBe(true);
    first.unmount();

    await mountWizard(store);

    expect(currentChipIndex()).toBe(2);
    expect(isDone(1)).toBe(true);
  });
});
