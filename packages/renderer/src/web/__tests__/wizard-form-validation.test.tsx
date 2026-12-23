// The auto-wired entityEdit path never set RenderEdit's `schema`
// prop, so the wizard's per-step "Next" validation was a no-op — a
// required field left empty on step 1 still advanced to step 2. This test
// covers the fix end to end (KumikoScreen → EntityEditCreateBody →
// RenderEdit) with real DOM primitives, not a hand-rolled unit call.
import { describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import type { FeatureSchema } from "../../index.ts";
import { DispatcherProvider, KumikoScreen } from "../../index.ts";
import { createMockDispatcher, type MockWriteHandler, render, screen } from "./test-utils.tsx";

const profileEntity = {
  fields: {
    fullName: { type: "text", required: true },
    email: { type: "text", required: false },
  },
} as unknown as EntityDefinition;

function wizardScreenWith(
  id: string,
  sections: readonly { readonly title?: string; readonly fields: readonly string[] }[],
): EntityEditScreenDefinition {
  return { id, type: "entityEdit", entity: "profile", layout: { mode: "wizard", sections } };
}

const wizardScreen = wizardScreenWith("profile-edit", [
  { title: "Step 1", fields: ["fullName"] },
  { title: "Step 2", fields: ["email"] },
]);

function renderWizard(
  options: {
    screenDefinition?: EntityEditScreenDefinition;
    entity?: EntityDefinition;
    write?: MockWriteHandler;
  } = {},
) {
  const { screenDefinition = wizardScreen, entity = profileEntity, write } = options;
  const schema: FeatureSchema = {
    featureName: "demo",
    entities: { profile: entity },
    screens: [screenDefinition],
  };
  return render(
    <DispatcherProvider dispatcher={createMockDispatcher(write && { write })}>
      <KumikoScreen schema={schema} qn={`demo:screen:${screenDefinition.id}`} />
    </DispatcherProvider>,
  );
}

const fullNameInput = (container: HTMLElement) =>
  container.querySelector("#kumiko-edit-fullName") as HTMLInputElement;
const typeFullName = (container: HTMLElement, value = "Ada Lovelace") =>
  userEvent.type(fullNameInput(container), value);
const clickNext = () => userEvent.click(screen.getByTestId("render-edit-wizard-next"));
const stepLabel = () => screen.getByTestId("render-edit-wizard-step-label").textContent;
const stepEntry = (index: number) => screen.getByTestId(`render-edit-wizard-steps-step-${index}`);
const ariaCurrent = (index: number) => stepEntry(index).getAttribute("aria-current");

describe("entityEdit wizard — presence validation on Next", () => {
  test("empty required field blocks the step transition and shows a field error", async () => {
    renderWizard();

    await clickNext();

    expect(stepLabel()).toContain("1");
    screen.getByTestId("field-fullName-errors");
    // Step 2's field stays mounted but hidden — the transition was blocked.
    expect(screen.getByTestId("field-email").closest("[hidden]")).not.toBeNull();
  });

  test("filling the required field allows Next to advance to step 2", async () => {
    const { container } = renderWizard();

    expect(fullNameInput(container)).toBeTruthy();
    await typeFullName(container);
    await clickNext();

    expect(stepLabel()).toContain("2");
    expect(screen.queryByTestId("field-fullName-errors")).toBeNull();
  });

  // handleWizardNext validates only the CURRENT step's fields
  // (render-edit.tsx:679) — an unscoped controller.validate() regression
  // would block Next on step 1 for a required field that only exists on
  // step 2, permanently stuck on step 1. Submit must still enforce it.
  test("a required field on a later step never blocks Next on an earlier step, but blocks submit", async () => {
    const requiredEmailEntity = {
      fields: {
        fullName: { type: "text", required: true },
        email: { type: "text", required: true },
      },
    } as unknown as EntityDefinition;
    const { container } = renderWizard({ entity: requiredEmailEntity });

    await typeFullName(container);
    await clickNext();

    expect(stepLabel()).toContain("2");

    await userEvent.click(screen.getByTestId("render-edit-submit"));

    expect(stepLabel()).toContain("2");
    screen.getByTestId("field-email-errors");
  });

  // `fieldset[disabled]` also excludes its descendants' controls from a real
  // `new FormData(form)` / native form submission — if render-edit's submit
  // path ever read values that way instead of from controller/React state,
  // disabling step 1's fieldset after Next would silently drop fullName on
  // submit. Assert on the value the dispatcher actually receives, not just
  // that step 2 shows no error.
  test("submitting from a later step still sends an earlier step's value to the dispatcher", async () => {
    const calls: Array<[string, unknown]> = [];
    const write: MockWriteHandler = async (type: string, payload: unknown) => {
      calls.push([type, payload]);
      return { isSuccess: true, data: {} };
    };
    const { container } = renderWizard({ write });

    await typeFullName(container);
    await clickNext();
    await userEvent.click(screen.getByTestId("render-edit-submit"));

    expect(calls).toHaveLength(1);
    const [, payload] = calls[0] as [string, Record<string, unknown>];
    expect(payload["fullName"]).toBe("Ada Lovelace");
  });

  // fw high-severity finding: `hidden` alone does not bar a field from the
  // browser's native constraint validation, so a required field on an
  // off-screen step blocked the whole form's `type="submit"` Next button —
  // jsdom doesn't implement constraint validation, so this only reproduces
  // as a DOM-shape check (fieldset[disabled] ancestor), not the actual
  // browser-blocks-navigation symptom.
  test("an off-screen step's fields sit inside a disabled fieldset, the current step's don't", async () => {
    renderWizard();

    const hiddenStepField = screen.getByTestId("field-email").closest("fieldset");
    expect(hiddenStepField?.disabled).toBe(true);

    const currentStepField = screen.getByTestId("field-fullName").closest("fieldset");
    expect(currentStepField?.disabled).toBe(false);
  });
});

// The wizard chrome used to only show a "Step X of Y" counter —
// no way to see what the remaining steps are called. The step bar renders
// every section title up front and marks the current one.
describe("entityEdit wizard — step bar", () => {
  test("shows every section title as a step entry", () => {
    renderWizard();

    expect(stepEntry(0).textContent).toContain("Step 1");
    expect(stepEntry(1).textContent).toContain("Step 2");
  });

  test("marks the active step and moves the marker forward on Next", async () => {
    const { container } = renderWizard();

    expect(ariaCurrent(0)).toBe("step");
    expect(ariaCurrent(1)).toBeNull();

    await typeFullName(container);
    await clickNext();

    expect(ariaCurrent(0)).toBeNull();
    expect(ariaCurrent(1)).toBe("step");
  });

  test("clicking a done step jumps back and keeps the entered value", async () => {
    const { container } = renderWizard();

    await typeFullName(container);
    await clickNext();
    expect(stepLabel()).toContain("2");

    await userEvent.click(stepEntry(0));

    expect(stepLabel()).toContain("1");
    expect(ariaCurrent(0)).toBe("step");
    expect(fullNameInput(container).value).toBe("Ada Lovelace");
  });

  test("upcoming steps are not clickable, so Next's validation cannot be skipped", () => {
    renderWizard();
    expect(stepEntry(1).tagName).toBe("SPAN");
  });

  test("create mode: done follows position — Next marks the left step done, Back unmarks it again", async () => {
    const { container } = renderWizard();
    const isDone = (index: number): boolean =>
      stepEntry(index).textContent?.includes("Done") === true;

    await typeFullName(container, "Ada");
    await clickNext();
    expect(isDone(0)).toBe(true);
    expect(isDone(1)).toBe(false);

    await userEvent.click(screen.getByTestId("render-edit-wizard-back"));
    expect(isDone(0)).toBe(false);
    expect(isDone(1)).toBe(false);
    expect(stepEntry(1).tagName).toBe("SPAN");
  });

  test("a wizard with N sections renders N step entries", () => {
    const threeStepScreen = wizardScreenWith("profile-edit-3", [
      { title: "Basics", fields: ["fullName"] },
      { title: "Contact", fields: ["email"] },
      { title: "Review", fields: [] },
    ]);
    const { container } = renderWizard({ screenDefinition: threeStepScreen });

    const steps = container.querySelectorAll('[data-testid^="render-edit-wizard-steps-step-"]');
    expect(steps.length).toBe(3);
  });

  // A titleless section used to fall back to the stringified step
  // number, duplicating the StepBar's own numbered badge ("3 3"). The
  // fallback is now an empty label — only the badge shows.
  test("a titleless section shows only the step number, not a duplicated digit", () => {
    const untitledStepScreen = wizardScreenWith("profile-edit-untitled", [
      { title: "Basics", fields: ["fullName"] },
      { title: "Contact", fields: ["email"] },
      { fields: [] },
    ]);
    renderWizard({ screenDefinition: untitledStepScreen });

    expect(stepEntry(2).textContent).toBe("3");
  });
});
