// Tabs mode is safe with required fields on hidden tabs not through per-tab scoping (that would
// skip the field) but because everything is validated and the user is moved to the first error.

import { describe, expect, test } from "bun:test";
import type { EditFieldSpec, EditSectionSpec } from "@cosmicdrift/kumiko-framework/ui-types";
import * as z from "zod";
import {
  type EditProps,
  editScreen,
  fieldInput,
  isHidden,
  mount,
  rejectingWith,
  section,
  submitForm,
  toggleUrgent,
  typeInto,
} from "./_render-edit-stage.tsx";
import { act, fireEvent, type MockWriteHandler, screen } from "./test-utils.tsx";

const tab = (title: string, ...fields: EditFieldSpec[]) => ({
  id: title.toLowerCase(),
  ...section(title, ...fields),
});
const basicsAndDetails = [tab("Basics", "title"), tab("Details", "count")];

const mountTabs = (
  props: EditProps = {},
  sections: readonly EditSectionSpec[] = basicsAndDetails,
  write?: MockWriteHandler,
) => mount({ screen: editScreen({ mode: "tabs", sections }), ...props }, { write });
const tabOf = (id: string) => screen.queryByTestId(`render-edit-tabs-${id}`);

// Radix Tabs default to activationMode "automatic": the trigger activates on focus, and a
// synthetic click never moves focus in happy-dom.
function selectTab(id: string): void {
  const trigger = screen.getByTestId(`render-edit-tabs-${id}`);
  act(() => {
    trigger.focus();
    fireEvent.focus(trigger);
  });
}

describe("RenderEdit tabs mode", () => {
  test("one tab per section on one shared card, Save on every tab, no wizard controls", () => {
    const { container } = mountTabs();

    screen.getByTestId("render-edit-tabs");
    expect([tabOf("basics"), tabOf("details")]).not.toContain(null);
    // Mounted but inert: that is what lets one submit carry a tab the user never opened.
    expect([isHidden("title"), isHidden("count")]).toEqual([false, true]);
    screen.getByTestId("render-edit-submit");
    expect(screen.queryByTestId("render-edit-wizard-next")).toBeNull();
    expect(screen.queryByTestId("render-edit-wizard-step-label")).toBeNull();
    // Only projectionDetail (hideSectionTitles) gets one card per tab.
    expect(container.querySelectorAll('[data-slot="card"]').length).toBe(1);
    expect(container.querySelectorAll('[data-testid^="section-"]').length).toBe(2);

    selectTab("details");
    expect([isHidden("title"), isHidden("count")]).toEqual([true, false]);
  });

  test("the active tab stays put when a field change hides an earlier tab", () => {
    const urgentCount = { field: "count", visible: { field: "isUrgent", eq: true } };
    mountTabs({ initial: { title: "", count: 0, isUrgent: true } }, [
      tab("Basics", "title"),
      tab("Details", urgentCount),
      tab("Extra", "isUrgent"),
      tab("Tail", "notes"),
    ]);
    selectTab("extra");
    expect(isHidden("isUrgent")).toBe(false);

    toggleUrgent();
    expect(tabOf("details")).toBeNull();
    expect(isHidden("isUrgent")).toBe(false);
    expect(isHidden("notes")).toBe(true);
  });

  describe("a section emptied by writeExcludedFields", () => {
    const sections = [tab("Basics", "title"), tab("Extra", "notes"), tab("Review")];
    const writeExcludedFields = { create: ["notes"], update: ["notes"] };
    const excluded = editScreen({ mode: "tabs", sections }, { writeExcludedFields });
    const initial = { title: "T", notes: "stored" };

    test("create renders no tab for it, but keeps a declared-empty review tab", () => {
      mount({ screen: excluded, initial });
      expect(tabOf("extra")).toBeNull();
      expect([tabOf("basics"), tabOf("review")]).not.toContain(null);
    });

    test("update keeps the tab with the excluded field read-only", () => {
      mount({ screen: excluded, initial, entityId: "42" });
      expect(tabOf("extra")).not.toBeNull();
      const notes = fieldInput("notes");
      expect(notes.disabled || notes.readOnly).toBe(true);
    });
  });

  test("one submit carries the values of every tab, also of a hidden one", async () => {
    const { sent } = mountTabs();
    typeInto("title", "Acme");
    selectTab("details");
    typeInto("count", "7");
    selectTab("basics");
    await submitForm();

    expect(sent).toHaveLength(1);
    expect(sent[0]?.payload).toMatchObject({ title: "Acme", count: 7 });
  });

  const acme = { initial: { title: "Acme", count: 0 } };
  const countIssue = { path: "count", code: "too_small", i18nKey: "kumiko.errors.required" };
  const fieldless = { path: "version", code: "custom", i18nKey: "kumiko.errors.stale" };

  test.each([
    ["without a banner when every issue has a field", [countIssue], false],
    ["with a banner for a fieldless issue", [countIssue, fieldless], true],
  ])("a server error jumps to its unopened tab, %s", async (_case, issues, banner) => {
    mountTabs(acme, basicsAndDetails, rejectingWith(...issues));
    expect(isHidden("count")).toBe(true);
    await submitForm();

    expect(isHidden("count")).toBe(false);
    screen.getByTestId("field-count-errors");
    expect(screen.queryByTestId("render-edit-form-error") !== null).toBe(banner);
  });

  test("a required field on an unopened tab activates that tab, not a silent block", async () => {
    const schema = z.object({ title: z.string().min(1), count: z.number().min(1) });
    const { sent } = mountTabs({ ...acme, schema });
    expect(isHidden("count")).toBe(true);
    await submitForm();

    expect(sent).toEqual([]);
    expect([isHidden("title"), isHidden("count")]).toEqual([true, false]);
    screen.getByTestId("field-count-errors");
  });
});
