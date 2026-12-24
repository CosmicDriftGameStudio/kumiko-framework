// Where an app hooks its own components into the form: slots, extension sections and their part in
// the save, custom footer actions.

import { beforeEach, describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import * as z from "zod";
import { WriteOnlyTextInput } from "../../components/render-field-write-only.tsx";
import type { EditFieldViewModel } from "../../headless/index.ts";
import {
  type ExtensionSectionProps,
  type ExtensionSubmitContext,
  useExtensionFormSubmit,
} from "../../index.ts";
import {
  type EditProps,
  editScreen,
  extensionSection,
  failingOnce,
  fieldInput,
  mount,
  mountControlled,
  precedes,
  press,
  save,
  section,
  submitButton,
  submitForm,
  typeInto,
  wizardScreen,
} from "./_render-edit-stage.tsx";
import { render, screen, within } from "./test-utils.tsx";

const stored = { entityId: "order-1", initial: { title: "Acme", count: 0, isUrgent: false } };
const newOrder = { initial: { title: "Acme", count: 0 } };

const actions = () => screen.getByTestId("render-edit-form-actions");
const secondary = () => screen.getByTestId("render-edit-form-actions-secondary");

type SlotProps = {
  readonly entityId: string | null;
  readonly values?: Readonly<Record<string, unknown>>;
  readonly hasUnsavedChanges?: boolean;
  readonly wizardStep?: { readonly index: number; readonly isLast: boolean };
};
/** Shows what a slot hands to the app's component. */
function SlotEcho({ entityId, values, hasUnsavedChanges, wizardStep }: SlotProps) {
  return (
    <button type="button" data-testid="slot" data-entity-id={entityId ?? "(create)"}>
      {`title=${values?.["title"]} dirty=${hasUnsavedChanges} step=${wizardStep?.index} last=${wizardStep?.isLast}`}
    </button>
  );
}
const slot = () => screen.getByTestId("slot");
const inSlot = (name: string) => ({
  slots: { [name]: { react: { __component: "SlotEcho" } } },
  description: "Edit the order",
});
const extensions = { SlotEcho };

describe("RenderEdit slots around the form", () => {
  test.each([
    ["the card layout", {}, "max-w-4xl", "max-w-full"],
    ["the chromeless layout", { hideSectionTitles: true }, "max-w-full", "max-w-4xl"],
  ])("titleAction sits in the title row of %s", (_layout, props, width, otherWidth) => {
    mount(
      { ...stored, screen: editScreen(undefined, inSlot("titleAction")), ...props },
      { extensions },
    );

    const titleAction = screen.getByTestId("render-edit-form-title-action");
    expect(titleAction.contains(slot())).toBe(true);
    expect(slot().getAttribute("data-entity-id")).toBe("order-1");
    expect(titleAction.closest(`[class*="${width}"]`)).not.toBeNull();
    expect(titleAction.closest(`[class*="${otherWidth}"]`)).toBeNull();
    expect(within(actions()).queryByTestId("slot")).toBeNull();
    if (!("hideSectionTitles" in props)) {
      within(titleAction.parentElement as HTMLElement).getByTestId("render-edit-form-title");
    }
  });

  test("without slots there is no title action and Save is the only action", () => {
    mount({ ...stored, screen: editScreen(undefined, { description: "Edit the order" }) });
    expect(screen.queryByTestId("render-edit-form-title-action")).toBeNull();
    expect(Array.from(actions().children)).toEqual([submitButton()]);
  });

  test("header renders above the host's headerRegion and the fields, not in the actions", () => {
    const screenDef = editScreen(undefined, inSlot("header"));
    const headerRegion = <div data-testid="host-header">host header</div>;
    mount({ ...stored, screen: screenDef, headerRegion }, { extensions });

    expect(precedes(slot(), screen.getByTestId("host-header"))).toBe(true);
    expect(precedes(slot(), screen.getByTestId("field-title"))).toBe(true);
    expect(slot().getAttribute("data-entity-id")).toBe("order-1");
    expect(within(actions()).queryByTestId("slot")).toBeNull();
  });

  test("header stays visible across wizard steps", async () => {
    mount({ ...newOrder, screen: wizardScreen({}, inSlot("header")) }, { extensions });
    slot();
    await submitForm();
    slot();
  });

  test("beforeForm renders above the form fields", () => {
    mount({ ...stored, screen: editScreen(undefined, inSlot("beforeForm")) }, { extensions });
    expect(precedes(slot(), screen.getByTestId("field-title"))).toBe(true);
  });

  test("sidebar follows the live form values", () => {
    mount({ ...stored, screen: editScreen(undefined, inSlot("sidebar")) }, { extensions });
    expect(slot().textContent).toContain("title=Acme ");
    typeInto("title", "Globex");
    expect(slot().textContent).toContain("title=Globex ");
  });
});

describe("RenderEdit slots.footer", () => {
  const footerScreen = editScreen(undefined, inSlot("footer"));

  test("sits before Save and learns the record and whether it has unsaved changes", () => {
    mount({ ...stored, screen: footerScreen }, { extensions });

    expect(precedes(within(actions()).getByTestId("slot"), submitButton())).toBe(true);
    expect(slot().getAttribute("data-entity-id")).toBe("order-1");
    expect(slot().textContent).toContain("dirty=false step=undefined last=undefined");
    typeInto("title", "Acme Corp");
    expect(slot().textContent).toContain("dirty=true");
  });

  // The wizard pins only its submit button above the mobile keyboard; a footer-slot mount has
  // no type="submit" of its own, so `footerPrimary` is how it opts into the pinned group.
  test.each([
    ["with footerPrimary in the pinned primary group", true],
    ["without it in the secondary group", false],
  ])("a wizard follows the step in the slot, %s", async (_group, footerPrimary) => {
    const footer = inSlot("footer");
    const slots = { ...footer.slots, ...(footerPrimary && { footerPrimary }) };
    mount({ ...newOrder, screen: wizardScreen({}, { slots }) }, { extensions });
    expect(slot().textContent).toContain("step=0 last=false");

    await submitForm();
    expect(slot().textContent).toContain("step=1 last=true");
    const [holder, other] = footerPrimary ? [actions(), secondary()] : [secondary(), actions()];
    within(holder).getByTestId("slot");
    expect(within(other).queryByTestId("slot")).toBeNull();
    within(actions()).getByTestId("render-edit-submit");
    within(secondary()).getByTestId("render-edit-wizard-back");
    expect(actions().className).toContain("max-sm:fixed");
  });

  test("an unregistered component renders nothing, Save stays", () => {
    mount({ ...stored, screen: footerScreen });
    expect(screen.queryByTestId("slot")).toBeNull();
    submitButton();
  });

  test("an unregistered component on a read-only screen draws no empty footer strip", () => {
    const readOnly = { sections: [section("Basics", { field: "title", readOnly: true })] };
    mount({ ...stored, screen: editScreen(readOnly, inSlot("footer")) });
    expect(screen.queryByTestId("render-edit-submit")).toBeNull();
    expect(screen.queryByTestId("render-edit-form-actions")).toBeNull();
  });
});

describe("RenderEdit footer", () => {
  test("an action with align: start leads the action row, set apart on the left", () => {
    mount({
      ...stored,
      actions: [
        { id: "discard", label: "Discard", onPress: () => {}, align: "start" },
        { id: "park", label: "Park", onPress: () => {} },
      ],
    });

    const start = screen.getByTestId("render-edit-footer-start");
    expect(start.textContent).toBe("Discard");
    expect(start.parentElement?.textContent).toContain("Park");
    expect(start.parentElement?.firstElementChild).toBe(start);
    expect(start.className).toContain("mr-auto");
    expect(start.getAttribute("data-footer-align")).toBe("start");
    expect(screen.getByTestId("render-edit-action-discard").className).toContain("max-sm:flex-1");
  });

  test("Delete is in the secondary group, Save in the primary one", () => {
    mount({ ...stored, onDelete: async () => {} });
    const group = '[data-testid$="-actions-secondary"]';
    expect(screen.getByTestId("render-edit-delete").closest(group)).not.toBeNull();
    expect(submitButton().closest(group)).toBeNull();
  });

  test("the error banner sits between the fields and the buttons", async () => {
    mount(stored, { write: failingOnce("internal_error", 500) });
    typeInto("title", "Changed");
    await save();
    const banner = screen.getByTestId("render-edit-form-error");
    expect(precedes(screen.getByTestId("field-title"), banner)).toBe(true);
    expect(precedes(banner, submitButton())).toBe(true);
  });
});

const validateResult = mock((_valid: boolean | undefined) => {});
function VinDecodeSection({ values, patch, validate }: ExtensionSectionProps) {
  return (
    <>
      <span data-testid="sees-title">{String(values?.["title"])}</span>
      <button
        type="button"
        data-testid="decode"
        onClick={() => patch?.({ notes: "decoded-from-vin" })}
      />
      <button type="button" data-testid="validate" onClick={() => validateResult(validate?.())} />
    </>
  );
}

const sectionSubmit = mock((_: ExtensionSubmitContext) => {});
function ComposedSection(_: ExtensionSectionProps) {
  const [touched, setTouched] = useState(false);
  const composed = useExtensionFormSubmit({
    dirty: touched,
    onSubmit: async (context) => {
      sectionSubmit(context);
      return { isSuccess: true as const };
    },
  });
  return (
    <button type="button" data-testid="touch" onClick={() => setTouched(true)}>
      {composed ? "saved by the form" : "saves itself"}
    </button>
  );
}

const Identity = ({ entityName, entityId }: ExtensionSectionProps) => (
  <div data-testid="identity">{`${entityName}:${entityId}`}</div>
);

describe("RenderEdit extension sections", () => {
  beforeEach(() => {
    validateResult.mockClear();
    sectionSubmit.mockClear();
  });
  const mountExtension = (component: string, props: EditProps, extra: object = {}) => {
    const sections = [
      section("Basics", "title", "notes"),
      extensionSection("Custom", component, extra),
    ];
    return mountControlled(
      { screen: editScreen({ sections }), ...props },
      { extensions: { Identity, VinDecodeSection, ComposedSection } },
    );
  };

  // The update form omits `id` from the values (not a declared field) and passes the route ID
  // as the entityId prop; without it the section would wrongly use create mode while editing.
  test.each([
    ["the id in the form values", { initial: { title: "", id: "row-42" } }, "order:row-42"],
    ["the entityId prop", stored, "order:order-1"],
  ])("the registered component gets the entity name and %s", (_source, props, identity) => {
    mountExtension("Identity", props);
    screen.getByTestId("section-extension-Custom");
    expect(screen.getByTestId("identity").textContent).toBe(identity);
  });

  test("an unregistered component is named in a placeholder", () => {
    mountExtension("UnregisteredComp", {});
    const placeholder = screen.getByTestId("section-extension-placeholder-Custom");
    expect(placeholder.textContent).toContain("UnregisteredComp");
  });

  test("a section sees the live values, validates the form and patches it", async () => {
    const schema = z.object({ title: z.string().min(1) });
    const { seen, sent } = mountExtension("VinDecodeSection", { schema });

    await press("validate");
    expect(validateResult.mock.calls).toEqual([[false]]);
    expect(sent).toEqual([]);
    screen.getByTestId("field-title-errors");

    typeInto("title", "Acme");
    expect(screen.getByTestId("sees-title").textContent).toBe("Acme");

    await press("decode");
    expect(fieldInput("notes").value).toBe("decoded-from-vin");
    expect(seen.at(-1)?.values.notes).toBe("decoded-from-vin");
  });

  test("a changed section enables Save and is saved without writing the unchanged form", async () => {
    const { sent } = mountExtension("ComposedSection", stored, { contributesToFormSubmit: true });
    expect(submitButton().disabled).toBe(true);

    await press("touch");
    expect(submitButton().disabled).toBe(false);
    await save();
    expect(sectionSubmit.mock.calls).toEqual([[{ entityId: "order-1", saveNow: false }]]);
    expect(sent).toEqual([]);
  });

  test("in view mode a section keeps its own save, since the form shows none", () => {
    mountExtension("ComposedSection", { ...stored, viewMode: true });
    expect(screen.getByTestId("touch").textContent).toBe("saves itself");
    expect(screen.queryByTestId("render-edit-submit")).toBeNull();
  });
});

describe("WriteOnlyTextInput", () => {
  const input = (value: unknown) => {
    const field = { field: "apiKey", value, readOnly: false, required: false };
    return (
      <WriteOnlyTextInput
        field={field as unknown as EditFieldViewModel}
        id="apiKey"
        hasError={false}
        onChange={() => {}}
        changed={false}
      />
    );
  };

  test("an open Replace stays open when the record reloads with the value still set", async () => {
    const { rerender } = render(input(true));
    await userEvent.setup().click(screen.getByTestId("field-write-only-replace-apiKey"));
    expect(screen.queryByTestId("field-write-only-replace-apiKey")).toBeNull();

    rerender(input(undefined));
    rerender(input(true));
    expect(screen.queryByTestId("field-write-only-replace-apiKey")).toBeNull();
    expect(screen.queryByTestId("field-write-only-set-apiKey")).toBeNull();
  });
});
