// The wizard of an entityEdit screen through KumikoScreen, where the entity itself supplies the
// step validation.
import { describe, expect, test } from "bun:test";
import type { EntityEditScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import {
  createRouteMemoryStore,
  RouteMemoryScope,
  type RouteMemoryStore,
} from "../../context/route-memory-context.tsx";
import type { ExtensionSectionProps } from "../../index.ts";
import { useReportStepComplete } from "../../index.ts";
import { entityWith, extensionSection, isHidden, submitButton } from "./_render-edit-stage.tsx";
import {
  click,
  inputOf,
  mountScreen,
  restoreViewportWidthAfterEach,
  screen,
  setViewportWidth,
  waitFor,
} from "./test-utils.tsx";

function ReportsComplete({ reportStepComplete }: ExtensionSectionProps) {
  useReportStepComplete(reportStepComplete, true);
  return null;
}
const NeverReports = () => null;

type Sections = EntityEditScreenDefinition["layout"]["sections"];
type WizardOptions = {
  readonly requiredEmail?: boolean;
  /** The stored values of the record that is edited; without them the wizard creates one. */
  readonly record?: Readonly<Record<string, unknown>>;
  readonly memory?: RouteMemoryStore;
};

function showWizard(sections: Sections, options: WizardOptions = {}) {
  const { requiredEmail = false, record, memory = createRouteMemoryStore() } = options;
  const profile = entityWith({
    fullName: { type: "text", required: true },
    email: { type: "text", required: requiredEmail },
    count: { type: "number" },
    price: { type: "money" },
    active: { type: "boolean" },
    kind: { type: "select", options: ["a", "b"] },
    notes: { type: "text" },
  });
  return mountScreen(
    {
      id: "profile-edit",
      type: "entityEdit",
      entity: "profile",
      layout: { mode: "wizard", sections },
    },
    {
      feature: { entities: { profile } },
      extensions: { ReportsComplete, NeverReports },
      ...(record !== undefined && { data: { id: "p-1", version: 1, ...record }, entityId: "p-1" }),
      frame: (view) => (
        <RouteMemoryScope store={memory} routeKey="edit">
          {view}
        </RouteMemoryScope>
      ),
    },
  );
}

const step = (index: number) => screen.getByTestId(`render-edit-wizard-steps-step-${index}`);
const steps = () => screen.getAllByTestId(/^render-edit-wizard-steps-step-/);
const stepLabel = () => screen.getByTestId("render-edit-wizard-step-label");
/** Indexes of the steps marked as the current one. */
const current = () =>
  steps().flatMap((entry, index) => (entry.getAttribute("aria-current") === "step" ? [index] : []));
/** Indexes of the steps marked as done. */
const done = () =>
  steps().flatMap((entry, index) => (entry.textContent?.includes("Done") ? [index] : []));
const next = () => click(screen.getByTestId("render-edit-wizard-next"));
const nameError = () => screen.queryByTestId("field-fullName-errors");

const basics = { title: "Basics", fields: ["fullName"] };
const contact = { title: "Contact", fields: ["email"] };

describe("a wizard that creates a record", () => {
  async function passBasics(options: WizardOptions = {}) {
    const view = showWizard([basics, contact], options);
    await userEvent.type(inputOf("fullName"), "Ada Lovelace");
    await next();
    expect(stepLabel().textContent).toContain("2");
    return view;
  }

  test("an empty required field blocks Next and shows a field error", async () => {
    showWizard([basics, contact]);
    await next();
    expect(stepLabel().textContent).toContain("1");
    expect(nameError()).not.toBeNull();
    expect(isHidden("email")).toBe(true);
  });

  test("Next moves on and marks the step done, Back unmarks it again", async () => {
    showWizard([basics, contact]);
    expect([current(), done()]).toEqual([[0], []]);
    await userEvent.type(inputOf("fullName"), "Ada");
    await next();
    expect([current(), done()]).toEqual([[1], [0]]);
    expect(nameError()).toBeNull();

    await click(screen.getByTestId("render-edit-wizard-back"));
    expect([current(), done()]).toEqual([[0], []]);
    expect(step(1).tagName).toBe("SPAN");
  });

  test("a required field on a later step blocks submit, not Next on an earlier step", async () => {
    await passBasics({ requiredEmail: true });
    await click(submitButton());
    expect(stepLabel().textContent).toContain("2");
    expect(screen.queryByTestId("field-email-errors")).not.toBeNull();
  });

  // A disabled fieldset also drops its controls from a native FormData, so the written value counts.
  test("submitting from a later step still sends an earlier step's value", async () => {
    const { dispatcher } = await passBasics();
    await click(submitButton());
    expect(dispatcher.sent).toHaveLength(1);
    expect(dispatcher.sent[0]?.payload).toMatchObject({ fullName: "Ada Lovelace" });
  });

  // The browser validates `hidden` controls natively and would block Next for them; happy-dom does
  // not, so the disabled fieldset around them is asserted.
  test("only the fields of an off-screen step sit inside a disabled fieldset", () => {
    showWizard([basics, contact]);
    const fieldsetOf = (field: string) => screen.getByTestId(`field-${field}`).closest("fieldset");
    expect(fieldsetOf("email")?.disabled).toBe(true);
    expect(fieldsetOf("fullName")?.disabled).toBe(false);
  });

  test("clicking a done step jumps back and keeps the entered value", async () => {
    await passBasics();
    await click(step(0));
    expect(stepLabel().textContent).toContain("1");
    expect(current()).toEqual([0]);
    expect(inputOf("fullName").value).toBe("Ada Lovelace");
  });

  test("one entry per section: titled, or only its number, and none ahead is clickable", () => {
    showWizard([basics, contact, { fields: [] }]);
    expect(steps().map((entry) => entry.tagName)).toEqual(["SPAN", "SPAN", "SPAN"]);
    expect(step(0).textContent).toContain("Basics");
    expect(step(1).textContent).toContain("Contact");
    expect(step(2).textContent).toBe("3");
  });
});

describe("a wizard that edits a record", () => {
  restoreViewportWidthAfterEach();

  const [BASICS, CONTACT, FRESH, REPORTER, SILENT, LAST] = [0, 1, 2, 3, 4, 5] as const;
  async function openRecord(memory?: RouteMemoryStore) {
    const view = showWizard(
      [
        basics,
        contact,
        { title: "Fresh", fields: ["count", "price", "active", "kind"] },
        extensionSection("Reporter", "ReportsComplete"),
        extensionSection("Silent", "NeverReports"),
        { title: "Last", fields: ["notes"] },
      ],
      {
        ...(memory && { memory }),
        // The NULL columns are seeded with "" / 0 / {amount: 0}; boolean and select hold stored values.
        record: {
          fullName: "Ada Lovelace",
          email: "ada@example.com",
          count: null,
          price: null,
          active: false,
          kind: "a",
          notes: null,
        },
      },
    );
    await screen.findByTestId("render-edit-wizard-steps-step-0");
    return view;
  }

  test("a step is done by the user data it holds or by its own report, not by position", async () => {
    await openRecord();
    expect(current()).toEqual([BASICS]);
    expect(done()).toEqual([CONTACT, REPORTER]);
  });

  test("only Next marks a step that never reports as done, and a rebuilt page keeps it", async () => {
    const memory = createRouteMemoryStore();
    const { unmount } = await openRecord(memory);
    await click(step(SILENT));
    expect(current()).toEqual([SILENT]);
    expect(done()).not.toContain(SILENT);
    await next();
    expect(current()).toEqual([LAST]);
    expect(done()).toContain(SILENT);
    unmount();

    await openRecord(memory);
    expect(current()).toEqual([LAST]);
    expect(done()).toContain(SILENT);
  });

  test("steps ahead are jump targets; a jump forward does not mark the step it leaves", async () => {
    await openRecord();
    expect([step(REPORTER).tagName, step(BASICS).tagName]).toEqual(["BUTTON", "SPAN"]);
    await click(step(REPORTER));
    expect(current()).toEqual([REPORTER]);
    expect(stepLabel().textContent).toContain("4");
    await click(step(BASICS));
    expect(current()).toEqual([BASICS]);
    await click(step(FRESH));
    expect(current()).toEqual([FRESH]);
    expect(nameError()).toBeNull();
    await click(step(LAST));
    expect(current()).toEqual([LAST]);
    expect(done()).not.toContain(FRESH);
  });

  test("the compact picker jumps as well and closes", async () => {
    await openRecord();
    await click(stepLabel());
    await click(screen.getByTestId("render-edit-wizard-step-label-step-3"));
    expect(current()).toEqual([REPORTER]);
    expect(stepLabel().getAttribute("aria-expanded")).toBe("false");
  });

  // An unchanged empty legacy value stays valid, so the user has to clear the field.
  test.each([
    ["step bar", () => click(step(FRESH))],
    [
      "compact picker",
      async () => {
        await click(stepLabel());
        await click(screen.getByTestId("render-edit-wizard-step-label-step-2"));
      },
    ],
  ])("a jump forward by the %s from an invalid step is blocked", async (_name, jump) => {
    await openRecord();
    await userEvent.clear(inputOf("fullName"));
    await jump();
    expect(current()).toEqual([BASICS]);
    expect(nameError()).not.toBeNull();
  });

  test("on a phone Back is an icon, Save and close sits in the overflow, Next is short", async () => {
    setViewportWidth(390);
    await openRecord();
    await click(step(CONTACT));

    expect(screen.getByTestId("render-edit-form-actions").className).toContain("h-14");
    const back = screen.getByTestId("render-edit-wizard-back");
    expect([back.getAttribute("aria-label"), back.textContent]).toEqual(["Back", ""]);
    const saveClose = screen.getByTestId("render-edit-wizard-save-close");
    expect(saveClose.closest(".hidden")).not.toBeNull();
    const overflow = screen.getByTestId("render-edit-form-overflow");
    await waitFor(() => expect(overflow.className).not.toContain("hidden"));
    await click(overflow);
    expect(saveClose.closest(".hidden")).toBeNull();
    expect(screen.getByTestId("render-edit-wizard-next").textContent).toBe("Next");
  });
});
