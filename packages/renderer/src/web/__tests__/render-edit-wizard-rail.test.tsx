import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { EntityEditScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import {
  DispatcherProvider,
  ExtensionSectionsProvider,
  RenderEdit,
  useExtensionFormSubmit,
} from "../../index.ts";
import { makeDispatcher, orderEntity, type TestValues } from "./_render-edit-helpers.tsx";
import { fireEvent, render, screen, waitFor } from "./test-utils.tsx";

type ProbeProps = { entityName: string; entityId: string | null };
type WizardLayout = NonNullable<EntityEditScreenDefinition["layout"]["wizard"]>;
type SectionSpecs = EntityEditScreenDefinition["layout"]["sections"];

function wizardScreen(sections: SectionSpecs, wizard?: WizardLayout): EntityEditScreenDefinition {
  return {
    id: "orders:screen:order-wizard",
    type: "entityEdit",
    entity: "order",
    layout: { mode: "wizard", sections, ...(wizard !== undefined && { wizard }) },
  };
}

function step(title: string, field: string, extra: Record<string, string> = {}) {
  return { title, ...extra, columns: 1, fields: [{ field }] };
}
const basics = (extra?: Record<string, string>) => step("Basics", "title", extra);
const details = (extra?: Record<string, string>) => step("Details", "count", extra);

const describedSections: SectionSpecs = [
  basics({ description: "Name the order." }),
  details({ description: "Count the items." }),
  step("Notes", "notes", { description: "Anything else?" }),
];

type RenderOptions = {
  readonly entityId?: string;
  readonly dispatcher?: ReturnType<typeof makeDispatcher>;
  readonly extensions?: Record<string, (props: ProbeProps) => ReactNode>;
  readonly initial?: Record<string, unknown>;
  readonly fill?: boolean;
};

function renderWizard(screenDef: EntityEditScreenDefinition, options: RenderOptions = {}) {
  const { entityId, fill = true } = options;
  const initial = options.initial ?? { title: "Acme", count: 1, isUrgent: false };
  return render(
    <DispatcherProvider dispatcher={options.dispatcher ?? makeDispatcher()}>
      <ExtensionSectionsProvider value={options.extensions ?? {}}>
        <RenderEdit<TestValues>
          screen={screenDef}
          entity={orderEntity}
          featureName="orders"
          initial={initial as TestValues}
          writeCommand={entityId === undefined ? "order:create" : "order:update"}
          fillScreenHeight={fill}
          {...(entityId !== undefined && { entityId })}
        />
      </ExtensionSectionsProvider>
    </DispatcherProvider>,
  );
}

function next(): void {
  fireEvent.click(screen.getByTestId("render-edit-wizard-next"));
}

function gotoLastStep(wizard?: WizardLayout): void {
  renderWizard(wizardScreen(describedSections, wizard));
  next();
  next();
}

function typeTitle(value: string): void {
  const input = screen.getByTestId("field-title").querySelector("input") as HTMLInputElement;
  fireEvent.change(input, { target: { value } });
}

const subtitleRow = (index: number) =>
  screen.queryByTestId(`render-edit-wizard-steps-subtitle-${index}`);
const upNextText = () => screen.getByTestId("render-edit-wizard-steps-up-next").textContent;

describe("wizard step rail: per-step texts", () => {
  test("the rail shows the current step's description and no row subtitles without a subtitle", () => {
    renderWizard(wizardScreen(describedSections));
    expect(screen.getAllByText("Name the order.")).toHaveLength(2);
    const narrowOnly = screen
      .getAllByText("Name the order.")
      .filter((copy) => copy.className.includes("lg:hidden"));
    expect(narrowOnly).toHaveLength(1);
    expect(screen.getAllByText("Count the items.")).toHaveLength(1);
    for (const index of [0, 1, 2]) expect(subtitleRow(index)).toBeNull();
  });

  test("advancing replaces the intro text instead of keeping step 1's", () => {
    renderWizard(wizardScreen(describedSections));
    next();
    // Step 1 stays mounted but hidden: only its own header copy remains, the rail intro moved on.
    expect(screen.getAllByText("Name the order.")).toHaveLength(1);
    expect(screen.getAllByText("Count the items.")).toHaveLength(2);
  });

  test("an explicit subtitle wins over the description in the row", () => {
    renderWizard(
      wizardScreen([basics(), details({ subtitle: "Short line", description: "Long intro" })]),
    );
    expect(subtitleRow(1)?.textContent).toBe("Short line");
  });

  test("the active step shows no subtitle in the rail", () => {
    renderWizard(
      wizardScreen([basics({ subtitle: "Active line" }), details({ subtitle: "Other line" })]),
    );
    expect(subtitleRow(0)).toBeNull();
    expect(subtitleRow(1)?.textContent).toBe("Other line");
  });

  test("a completed step shows the summaryField value under its label", () => {
    renderWizard(wizardScreen([basics({ summaryField: "title" }), details()]));
    expect(subtitleRow(0)).toBeNull();
    next();
    expect(subtitleRow(0)?.textContent).toBe("Acme");
  });
});

describe("wizard step rail: up-next card", () => {
  const upNext = { aside: { upNext: true as const } };

  test("describes the next step with its subtitle only, never its description", () => {
    const second = details({ subtitle: "Short line", description: "Long intro" });
    renderWizard(wizardScreen([basics(), second], upNext));
    expect(upNextText()).toContain("Details");
    expect(upNextText()).toContain("Short line");
    expect(upNextText()).not.toContain("Long intro");
  });

  test("upNextHint wins over subtitle in the card while the rail row keeps the subtitle", () => {
    const second = details({ subtitle: "Short line", upNextHint: "Hint line" });
    renderWizard(wizardScreen([basics(), second], upNext));
    expect(upNextText()).toContain("Hint line");
    expect(upNextText()).not.toContain("Short line");
    expect(subtitleRow(1)?.textContent).toBe("Short line");
  });

  test("step row label and subtitle wrap instead of truncating", () => {
    renderWizard(wizardScreen([basics(), details({ subtitle: "Short line" })]));
    const subtitle = screen.getByTestId("render-edit-wizard-steps-subtitle-1");
    expect(subtitle.className.split(" ")).not.toContain("truncate");
    expect(subtitle.previousElementSibling?.className.split(" ")).not.toContain("truncate");
  });

  test("on the last step it announces the finish action with its description", () => {
    gotoLastStep({ aside: { upNext: true, finishDescription: "Creates the order." } });
    expect(upNextText()).toContain("Finish");
    expect(upNextText()).toContain("Creates the order.");
  });

  test("without finishDescription the last step shows no card", () => {
    gotoLastStep(upNext);
    expect(screen.queryByTestId("render-edit-wizard-steps-up-next")).toBeNull();
  });
});

const extensionStep = (title: string, component: string, extra: Record<string, string> = {}) => ({
  kind: "extension" as const,
  title,
  ...extra,
  component: { react: { __component: component } },
});

const submitSpy = mock();
const SubmitProbe = (_: ProbeProps) => {
  useExtensionFormSubmit({
    dirty: true,
    onSubmit: async (ctx) => {
      submitSpy(ctx);
      return { isSuccess: true as const };
    },
  });
  return <div />;
};

describe("wizard footer", () => {
  beforeEach(() => {
    submitSpy.mockClear();
  });

  function renderWithSubmitProbe(wizard?: WizardLayout, options: RenderOptions = {}) {
    const probe = {
      ...extensionStep("Probe", "SubmitProbe"),
      contributesToFormSubmit: true as const,
    };
    renderWizard(wizardScreen([basics(), probe], wizard), {
      extensions: { SubmitProbe },
      initial: { title: "Acme", count: 0 },
      fill: false,
      ...options,
    });
  }

  const submittedWith = (entityId: string, saveNow: boolean) =>
    waitFor(() => expect(submitSpy).toHaveBeenCalledWith({ entityId, saveNow }));

  test("Save and close is offered while creating only with saveAndCloseOnCreate", () => {
    const view = renderWizard(wizardScreen(describedSections));
    expect(screen.queryByTestId("render-edit-wizard-save-close")).toBeNull();
    view.unmount();
    renderWizard(wizardScreen(describedSections, { saveAndCloseOnCreate: true }));
    screen.getByTestId("render-edit-wizard-save-close");
  });

  test("submitDisabledWhen disables Finish while the condition holds", () => {
    gotoLastStep({ submitDisabledWhen: { field: "title", eq: "blocked" } });
    const finish = () => screen.getByTestId("render-edit-submit") as HTMLButtonElement;
    typeTitle("ok");
    expect(finish().disabled).toBe(false);
    typeTitle("blocked");
    expect(finish().disabled).toBe(true);
  });

  test("an extension step is persisted with the id of the record created by the wizard", async () => {
    renderWithSubmitProbe();
    typeTitle("Changed");
    next();
    fireEvent.click(screen.getByTestId("render-edit-submit"));
    await submittedWith("1", false);
  });

  test("Save and close passes saveNow true", async () => {
    renderWithSubmitProbe({ saveAndCloseOnCreate: true });
    typeTitle("Changed");
    fireEvent.click(screen.getByTestId("render-edit-wizard-save-close"));
    await submittedWith("1", true);
  });

  test("an extension-only change on an existing record passes saveNow true and writes no entity", async () => {
    const writeSpy = mock(async () => ({ isSuccess: true as const, data: { id: "42" } }));
    renderWithSubmitProbe(
      { saveAndCloseOnCreate: true },
      { entityId: "42", dispatcher: makeDispatcher(writeSpy) },
    );
    fireEvent.click(screen.getByTestId("render-edit-wizard-save-close"));
    await submittedWith("42", true);
    expect(writeSpy).not.toHaveBeenCalled();
  });

  test("the submit button on the last step passes saveNow false", async () => {
    renderWithSubmitProbe({ saveAndCloseOnCreate: true });
    typeTitle("Changed");
    next();
    fireEvent.click(screen.getByTestId("render-edit-submit"));
    await submittedWith("1", false);
  });
});

const Noop = (_: ProbeProps) => <div />;

describe("wizard step rail: extension steps", () => {
  function renderWithExtensionFirst(summaryField: string): void {
    const texts = { description: "Custom intro", subtitle: "Custom line", summaryField };
    renderWizard(wizardScreen([extensionStep("Custom", "Noop", texts), basics()]), {
      extensions: { Noop },
    });
  }

  test("the active extension step shows its description but no row subtitle", () => {
    renderWithExtensionFirst("title");
    expect(subtitleRow(0)).toBeNull();
    expect(screen.getAllByText("Custom intro").length).toBeGreaterThan(0);
  });

  test.each([
    ["a field of another section", "title", "Acme"],
    ["a form value no section lists", "count", "1"],
  ])("a done extension step summarises %s", (_case, summaryField, shown) => {
    renderWithExtensionFirst(summaryField);
    next();
    expect(subtitleRow(0)?.textContent).toBe(shown);
  });
});

describe("wizard footer: last step", () => {
  test("Save and close stays hidden on the last step by default", () => {
    gotoLastStep();
    expect(screen.queryByTestId("render-edit-wizard-save-close")).toBeNull();
    screen.getByTestId("render-edit-submit");
  });

  test("with saveAndCloseOnCreate it sits next to the submit on the last step", () => {
    gotoLastStep({ saveAndCloseOnCreate: true });
    screen.getByTestId("render-edit-wizard-save-close");
    screen.getByTestId("render-edit-submit");
  });
});
