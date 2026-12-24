import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { EditLayout, EditSectionSpec } from "@cosmicdrift/kumiko-framework/ui-types";
import * as z from "zod";
import {
  DispatcherProvider,
  type ExtensionSectionProps,
  type ExtensionSubmitContext,
  KumikoScreen,
  useExtensionFormSubmit,
} from "../../index.ts";
import {
  type EditOptions,
  type EditProps,
  editScreen,
  entityWith,
  extensionSection,
  isHidden,
  mount,
  mountControlled,
  next,
  press,
  rejectingWith,
  save,
  section,
  submitButton,
  submitForm,
  wizardScreen,
} from "./_render-edit-stage.tsx";
import { act, createMockDispatcher, inputOf, render, screen, typeInto } from "./test-utils.tsx";

const acme = { initial: { title: "Acme", count: 0 } };
const titleSchema = z.object({ title: z.string().min(1), count: z.number().optional() });
const stepLabel = () => screen.getByTestId("render-edit-wizard-step-label").textContent;
const nextButton = () => screen.queryByTestId("render-edit-wizard-next");
const saveCloseButton = () => screen.queryByTestId("render-edit-wizard-save-close");

describe("RenderEdit wizard steps", () => {
  const mountWizard = (props: EditProps = {}, options: EditOptions = {}) =>
    mount({ screen: wizardScreen(), ...props }, options);

  test("Next is blocked by a field error, then advances; the last step shows submit", async () => {
    mountWizard({ schema: titleSchema });
    expect([isHidden("title"), isHidden("count")]).toEqual([false, true]);
    expect(stepLabel()).toContain("1");
    expect(screen.queryByTestId("render-edit-submit")).toBeNull();

    await submitForm();
    screen.getByTestId("field-title-errors");
    expect([isHidden("title"), isHidden("count")]).toEqual([false, true]);

    typeInto("title", "Acme");
    await submitForm();
    expect([isHidden("title"), isHidden("count")]).toEqual([true, false]);
    submitButton();
    expect(nextButton()).toBeNull();
  });

  test("Back keeps the entered values and does not validate", async () => {
    // count.min(1) makes step 2 invalid on arrival: a validating Back would be blocked.
    mountWizard({ schema: z.object({ title: z.string().min(1), count: z.number().min(1) }) });
    typeInto("title", "Acme");
    await submitForm();
    expect(isHidden("count")).toBe(false);

    await press("render-edit-wizard-back");
    expect(isHidden("title")).toBe(false);
    expect(inputOf("title").value).toBe("Acme");
    expect(screen.queryByTestId("field-title-errors")).toBeNull();
  });

  test("hideActions host: next()/back() step, submit() saves on an intermediate step", async () => {
    const view = mountControlled({ screen: wizardScreen(), ...acme, hideActions: true });
    await act(async () => view.controls().next());
    expect(stepLabel()).toContain("2");
    await act(async () => view.controls().back());
    expect(stepLabel()).toContain("1");

    await act(() => view.controls().submit());
    expect(view.sent).toHaveLength(1);
    expect(stepLabel()).toContain("1");
  });

  // Guards form-controller.ts's `hiddenFields`: the schema knows nothing of the condition, so
  // only the hidden-field exclusion keeps this from blocking.
  test("Next is not blocked by a required field hidden by its own condition", async () => {
    const isCompany = { field: "isCompany", eq: true };
    const vatId = { field: "vatId", visible: isCompany, required: isCompany };
    mountWizard({
      screen: wizardScreen({
        sections: [section("Basics", "isCompany", vatId), section("Details", "count")],
      }),
      entity: entityWith({
        isCompany: { type: "boolean" },
        vatId: { type: "text", required: true },
        count: { type: "number" },
      }),
      initial: { isCompany: false, vatId: "", count: 0 },
      schema: z.object({ isCompany: z.boolean(), vatId: z.string().min(1) }),
    });
    expect(screen.queryByTestId("field-vatId")).toBeNull();
    await next();
    expect(isHidden("count")).toBe(false);
    expect(nextButton()).toBeNull();
  });

  test("a fully hidden section is skipped in the step count, no empty step", async () => {
    const whileUrgent = { field: "notes", visible: { field: "isUrgent", eq: true } };
    const sections = [
      section("Basics", "title"),
      section("Urgent only", whileUrgent),
      section("Details", "count"),
    ];
    mountWizard({ screen: wizardScreen({ sections }), ...acme });
    expect(stepLabel()).toContain("of 2");
    await next();
    expect(isHidden("count")).toBe(false);
    expect(nextButton()).toBeNull();
  });

  test.each([
    ["for a hidden step jumps there", "title", "field-title-errors", "render-edit-form-error"],
    ["without a field shows the banner", "(root)", "render-edit-form-error", "field-title-errors"],
  ])("a server error %s", async (_case, path, shown, absent) => {
    const write = rejectingWith({ path, code: "custom", i18nKey: "kumiko.errors.custom" });
    mountWizard(acme, { write });
    await next();
    typeInto("count", "5");
    await save();

    screen.getByTestId(shown);
    expect(screen.queryByTestId(absent)).toBeNull();
    if (path === "title") expect(isHidden("title")).toBe(false);
    expect(isHidden("count")).toBe(path === "title");
  });

  // Above the mobile keyboard; a plain edit screen scrolls with the page.
  test.each<[string, EditLayout, boolean]>([
    ["a wizard pins them", wizardScreen().layout, true],
    ["a plain edit screen does not", editScreen().layout, false],
  ])("form actions through KumikoScreen: %s", (_case, layout, pinned) => {
    const order = entityWith({ title: { type: "text" }, count: { type: "number" } });
    const orderEdit = editScreen(layout, { id: "order-edit", fillHeight: false });
    const schema = { featureName: "orders", entities: { order }, screens: [orderEdit] };
    render(
      <DispatcherProvider dispatcher={createMockDispatcher()}>
        <KumikoScreen schema={schema} qn="orders:screen:order-edit" />
      </DispatcherProvider>,
    );
    const actions = screen.getByTestId("render-edit-form-actions");
    const content = actions.parentElement?.previousElementSibling;
    expect(actions.className.includes("max-sm:fixed")).toBe(pinned);
    expect(content?.className.includes("max-sm:pb-[calc(6rem")).toBe(pinned);
  });
});

type StepTexts = {
  description?: string;
  subtitle?: string;
  summaryField?: string;
  upNextHint?: string;
};
const basics = (texts: StepTexts = {}) => ({ ...section("Basics", "title"), ...texts });
const details = (texts: StepTexts = {}) => ({ ...section("Details", "count"), ...texts });

const Noop = (_: ExtensionSectionProps) => <div />;

describe("wizard step rail", () => {
  const mountRail = (sections: readonly EditSectionSpec[], wizard: EditLayout["wizard"] = {}) =>
    mount(
      {
        screen: wizardScreen({ sections, wizard }),
        initial: { title: "Acme", count: 1 },
        fillScreenHeight: true,
      },
      { extensions: { Noop } },
    );
  const rail = (part: string) => screen.queryByTestId(`render-edit-wizard-steps-${part}`);
  const subtitle = (index: number) => rail(`subtitle-${index}`);

  test("it marks the current step and shows that step's description as its intro", async () => {
    mountRail([
      basics({ description: "Name the order." }),
      details({ description: "Count the items." }),
    ]);
    const current = () =>
      [0, 1].map((index) => rail(`step-${index}`)?.getAttribute("aria-current"));
    expect(current()).toStrictEqual(["step", null]);
    expect(nextButton()?.textContent).toContain("Details");
    // One copy in the rail, one in the step's own header for narrow screens.
    const copies = screen.getAllByText("Name the order.");
    expect(copies).toHaveLength(2);
    expect(copies.filter((copy) => copy.className.includes("lg:hidden"))).toHaveLength(1);
    expect(screen.getAllByText("Count the items.")).toHaveLength(1);
    expect([subtitle(0), subtitle(1)]).toEqual([null, null]);

    await next();
    expect(current()).toStrictEqual([null, "step"]);
    // Step 1 stays mounted but hidden: only its own header copy remains.
    expect(screen.getAllByText("Name the order.")).toHaveLength(1);
    expect(screen.getAllByText("Count the items.")).toHaveLength(2);
  });

  test("only the other steps show a subtitle, which wins over the description and wraps", () => {
    const second = details({
      subtitle: "Short line",
      description: "Long intro",
      upNextHint: "Hint line",
    });
    mountRail([basics({ subtitle: "Active line" }), second]);
    expect(subtitle(0)).toBeNull();
    expect(subtitle(1)?.textContent).toBe("Short line");
    for (const row of [subtitle(1), subtitle(1)?.previousElementSibling]) {
      expect(row?.className.split(" ")).not.toContain("truncate");
    }
  });

  test("a completed step shows the value of its summaryField", async () => {
    mountRail([basics({ summaryField: "title" }), details()]);
    expect(subtitle(0)).toBeNull();
    await next();
    expect(subtitle(0)?.textContent).toBe("Acme");
  });

  test.each([
    ["a field of another section", "title", "Acme"],
    ["a form value no section lists", "count", "1"],
  ])("a completed extension step summarises %s", async (_case, summaryField, shown) => {
    const texts = { description: "Custom intro", subtitle: "Custom line", summaryField };
    mountRail([extensionSection("Custom", "Noop", texts), basics()]);
    expect(subtitle(0)).toBeNull();
    expect(screen.getAllByText("Custom intro")).not.toBeEmpty();
    await next();
    expect(subtitle(0)?.textContent).toBe(shown);
  });

  const upNext = { aside: { upNext: true as const } };
  const finish = { aside: { upNext: true as const, finishDescription: "Creates the order." } };
  const line = { subtitle: "Short line", description: "Long intro" };
  const hinted = { subtitle: "Short line", upNextHint: "Hint line" };
  // [case, texts of the second step, wizard layout, on the last step, card text or null]
  test.each<[string, StepTexts, EditLayout["wizard"], boolean, RegExp | null]>([
    ["the subtitle, not the description", line, upNext, false, /Details(?!.*Long).*Short line$/],
    ["upNextHint before the subtitle", hinted, upNext, false, /Details(?!.*Short).*Hint line/],
    ["the finish action on the last step", {}, finish, true, /Finish.*Creates the order\./],
    ["nothing there without a finishDescription", {}, upNext, true, null],
    ["nothing without the aside", line, {}, false, null],
  ])("the up-next card shows %s", async (_case, texts, wizard, onLastStep, card) => {
    mountRail([basics(), details(texts)], wizard);
    if (onLastStep) await next();
    const shown = rail("up-next");
    if (card === null) expect(shown).toBeNull();
    else expect(shown?.textContent).toMatch(card);
  });
});

const sectionSubmit = mock((_: ExtensionSubmitContext) => {});
const SubmitProbe = (_: ExtensionSectionProps) => {
  useExtensionFormSubmit({
    dirty: true,
    onSubmit: async (context) => {
      sectionSubmit(context);
      return { isSuccess: true as const };
    },
  });
  return <div />;
};

describe("wizard Finish and Save and close", () => {
  beforeEach(() => {
    sectionSubmit.mockClear();
  });
  const saveAndClose = () => press("render-edit-wizard-save-close");
  const onCreate = { saveAndCloseOnCreate: true };

  // On the last step of a stored record Finish already saves and closes.
  test.each([
    ["a new record", undefined, {}, false, false],
    ["a new record with saveAndCloseOnCreate", undefined, onCreate, true, true],
    ["a stored record", "o1", {}, true, false],
  ])("Save and close for %s", async (_case, entityId, wizard, onFirstStep, onLastStep) => {
    const screenDef = wizardScreen({ wizard });
    mount({ screen: screenDef, ...acme, ...(entityId !== undefined && { entityId }) });
    expect(saveCloseButton() !== null).toBe(onFirstStep);
    await next();
    expect(saveCloseButton() !== null).toBe(onLastStep);
    submitButton();
  });

  test("Save and close is a ghost button that writes once and reports to onSubmit", async () => {
    const onSubmit = mock(() => {});
    const { sent } = mount({ screen: wizardScreen(), ...acme, entityId: "o1", onSubmit });
    expect(saveCloseButton()?.className).toContain("text-primary");
    await saveAndClose();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(1);
  });

  test("submitDisabledWhen disables Finish while the condition holds", async () => {
    const wizard = { submitDisabledWhen: { field: "title", eq: "blocked" } };
    mount({ screen: wizardScreen({ wizard }), ...acme });
    await next();
    typeInto("title", "ok");
    expect(submitButton().disabled).toBe(false);
    typeInto("title", "blocked");
    expect(submitButton().disabled).toBe(true);
  });

  const probe = extensionSection("Probe", "SubmitProbe", { contributesToFormSubmit: true });
  const extensions = { SubmitProbe };
  const mountProbe = (sections: readonly EditSectionSpec[], props: EditProps) =>
    mount(
      { screen: wizardScreen({ sections, wizard: onCreate }), ...acme, ...props },
      { extensions },
    );
  const finish = async () => {
    await next();
    await save();
  };
  const changeTitle = () => typeInto("title", "Changed");

  test.each([
    ["Finish", finish, false],
    ["Save and close", saveAndClose, true],
  ])("%s saves an extension step with the id of the created record", async (_by, use, saveNow) => {
    mountProbe([basics(), probe], {});
    changeTitle();
    await use();
    expect(sectionSubmit.mock.calls).toEqual([[{ entityId: "1", saveNow }]]);
  });

  test("Save and close with only the extension changed writes no entity", async () => {
    const { sent } = mountProbe([basics(), probe], { entityId: "42" });
    await saveAndClose();
    expect(sectionSubmit.mock.calls).toEqual([[{ entityId: "42", saveNow: true }]]);
    expect(sent).toEqual([]);
  });

  // Unmounting a passed step would drop its useExtensionFormSubmit registration, and Finish
  // would silently lose that step's write; steps have to stay mounted, only hidden.
  test("an extension section on an earlier step still submits on Finish", async () => {
    mountProbe([probe, basics()], { entityId: "order-1" });
    expect(isHidden("title")).toBe(true);
    await next();
    expect(isHidden("title")).toBe(false);
    const passed = screen.getByTestId("section-extension-Probe");
    expect(passed.closest("[hidden]")).not.toBeNull();

    await save();
    expect(sectionSubmit.mock.calls).toEqual([[{ entityId: "order-1", saveNow: false }]]);
  });
});
