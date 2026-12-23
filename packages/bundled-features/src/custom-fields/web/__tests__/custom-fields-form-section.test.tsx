import { beforeEach, describe, expect, mock, test } from "bun:test";
import {
  createStaticLocaleResolver,
  ExtensionFormRegistryProvider,
  LocaleProvider,
  PrimitivesProvider,
} from "@cosmicdrift/kumiko-renderer";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { mockModuleForFile } from "@cosmicdrift/kumiko-testing/helpers/mock-module";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { CustomFieldsFormSection } from "../custom-fields-form-section.tsx";
import { defaultTranslations } from "../i18n.ts";

type FieldRow = {
  id: string;
  entityName: string;
  fieldKey: string;
  type: string;
  required: boolean;
  displayOrder: number;
  serializedField?: string;
};

const dispatchSpy = mock(async () => ({ isSuccess: true, data: undefined }));
let mockedQueryRows: readonly FieldRow[] = [];
let mockedQueryLoading = false;

const useQuerySpy = mock((_type: string, _params: unknown, _options?: { enabled?: boolean }) => ({
  data: mockedQueryLoading ? null : { rows: mockedQueryRows },
  loading: mockedQueryLoading,
  error: null,
  refetch: mock(),
}));

mockModuleForFile("@cosmicdrift/kumiko-renderer", await import("@cosmicdrift/kumiko-renderer"), {
  useDispatcher: mock(() => ({
    write: dispatchSpy,
    query: mock(),
    batch: mock(),
  })),
  useQuery: useQuerySpy,
});

function Wrapper({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <LocaleProvider resolver={createStaticLocaleResolver()} fallbackBundles={[defaultTranslations]}>
      <PrimitivesProvider value={defaultPrimitives}>{children}</PrimitivesProvider>
    </LocaleProvider>
  );
}

const SET = "custom-fields:write:set-custom-field";
const CLEAR = "custom-fields:write:clear-custom-field";

function field(
  fieldKey: string,
  type = "text",
  displayOrder = 1,
  extra: Partial<FieldRow> = {},
): FieldRow {
  const id = `f-${fieldKey}`;
  return { id, entityName: "component", fieldKey, type, required: false, displayOrder, ...extra };
}

const rootCause = field("rootCause", "text", 1, { entityName: "incident" });

function section(props: Partial<Parameters<typeof CustomFieldsFormSection>[0]> = {}) {
  return (
    <Wrapper>
      <CustomFieldsFormSection entityName="component" entityId="row-42" {...props} />
    </Wrapper>
  );
}

const input = (fieldKey: string) =>
  document.getElementById(`custom-field-${fieldKey}`) as HTMLInputElement;

const saveButton = () => screen.getByTestId("custom-fields-form-save") as HTMLButtonElement;

const writtenOnce = () => waitFor(() => expect(dispatchSpy).toHaveBeenCalledTimes(1));

function expectSet(fieldKey: string, value: unknown): void {
  const target = { entityName: "component", entityId: "row-42", fieldKey };
  expect(dispatchSpy).toHaveBeenCalledWith(SET, { ...target, value });
}

function expectClear(fieldKey: string): void {
  const target = { entityName: "component", entityId: "row-42", fieldKey };
  expect(dispatchSpy).toHaveBeenCalledWith(CLEAR, target);
}

beforeEach(() => {
  dispatchSpy.mockClear();
});

describe("CustomFieldsFormSection", () => {
  test("renders an input per matching fieldDefinition and dispatches set-custom-field on save", async () => {
    const user = userEvent.setup();
    mockedQueryRows = [field("vendor"), field("tier", "number", 2), rootCause];
    render(section());

    // Only `component`-entity fields are rendered (incident's rootCause filtered out).
    screen.getByTestId("custom-fields-form-section");
    expect(input("vendor")).toBeTruthy();
    expect(input("tier")).toBeTruthy();
    expect(document.getElementById("custom-field-rootCause")).toBeNull();

    // Type in vendor; tier left empty (should be skipped on save).
    await user.type(input("vendor"), "Hetzner");
    await user.click(saveButton());
    // waitFor survives extra microtasks in the async save loop, fixed ticks would not.
    await writtenOnce();
    expectSet("vendor", "Hetzner");
  });

  test("pre-fills inputs from initialValues (Edit shows the existing value, not write-only)", async () => {
    const user = userEvent.setup();
    mockedQueryRows = [field("vendor"), field("tier", "number", 2)];
    render(section({ initialValues: { vendor: "Hetzner", tier: 3 } }));

    expect(input("vendor").value).toBe("Hetzner");
    expect(input("tier").value).toBe("3");

    // Disabled until the first edit, otherwise every mount would rewrite all values.
    expect(saveButton().disabled).toBe(true);

    // Only the changed field is written; unchanged stored values are not.
    await user.clear(input("vendor"));
    await user.type(input("vendor"), "Netcup");
    expect(saveButton().disabled).toBe(false);
    await user.click(saveButton());
    await writtenOnce();
    expectSet("vendor", "Netcup");
  });

  test("shows create-mode banner when entityId is null and definitions exist", () => {
    mockedQueryRows = [field("vendor")];
    render(section({ entityId: null }));

    const banner = screen.getByTestId("custom-fields-form-create-mode");
    expect(banner).toBeTruthy();
    expect(screen.queryByTestId("custom-fields-form-section")).toBeNull();
    // The banner shows the translated string, not the raw i18n key.
    expect(banner.textContent).toBe("Save the entity first to add custom field values.");
  });

  test("in create mode without definitions it reports empty and draws nothing", () => {
    mockedQueryRows = [];
    const reportEmpty = mock();
    render(section({ entityId: null, reportEmpty }));

    expect(reportEmpty).toHaveBeenCalledWith(true);
    expect(screen.queryByTestId("custom-fields-form-create-mode")).toBeNull();
  });

  test("draws and reports nothing while the definitions load", () => {
    mockedQueryLoading = true;
    const reportEmpty = mock();
    const { container } = render(section({ reportEmpty }));
    mockedQueryLoading = false;

    expect(container.textContent).toBe("");
    expect(reportEmpty).not.toHaveBeenCalled();
  });

  test("reports not-empty when definitions exist", () => {
    mockedQueryRows = [field("vendor")];
    const reportEmpty = mock();
    render(section({ reportEmpty }));

    expect(reportEmpty).toHaveBeenCalledWith(false);
  });

  test("reports empty and draws nothing when no fieldDefinitions match entityName", () => {
    mockedQueryRows = [rootCause];
    const reportEmpty = mock();
    render(section({ reportEmpty }));

    expect(reportEmpty).toHaveBeenCalledWith(true);
    expect(screen.queryByTestId("custom-fields-form-empty")).toBeNull();
    expect(screen.queryByTestId("custom-fields-form-section")).toBeNull();
  });

  test("save button renders the translated label, not the raw i18n key", () => {
    mockedQueryRows = [field("vendor")];
    render(section());

    expect(saveButton().textContent).toBe("Save custom fields");
  });
});

describe("CustomFieldsFormSection — clear-Pfad", () => {
  const stored = { initialValues: { vendor: "Hetzner" } };

  test("Clearing a stored value dispatches clear-custom-field (not skip)", async () => {
    const user = userEvent.setup();
    mockedQueryRows = [field("vendor")];
    render(section(stored));
    expect(input("vendor").value).toBe("Hetzner");

    await user.clear(input("vendor"));
    await user.click(saveButton());
    await writtenOnce();
    expectClear("vendor");
  });

  test("unchanged existing value is NOT written again on Save", async () => {
    const user = userEvent.setup();
    mockedQueryRows = [field("vendor")];
    render(section(stored));

    // Typing and then restoring the stored value leaves the field clean.
    await user.type(input("vendor"), "2");
    await user.type(input("vendor"), "{Backspace}");
    // The disabled button proves dirty-state recalculation finished; a bare negative
    // assertion would pass before pending effects ran.
    await waitFor(() => expect(saveButton().disabled).toBe(true));
    await user.click(saveButton());
    expect(dispatchSpy).not.toHaveBeenCalled();
  });
});

describe("CustomFieldsFormSection — a colleague saves while the form is open", () => {
  const fieldRows: readonly FieldRow[] = [field("vendor"), field("tier", "text", 2)];

  function renderStored(initialValues: Record<string, unknown>) {
    mockedQueryRows = fieldRows;
    const { rerender } = render(section({ initialValues }));
    return (next: Record<string, unknown>) => rerender(section({ initialValues: next }));
  }

  test("an untouched field takes their value, an edited one keeps mine; only mine is written", async () => {
    const user = userEvent.setup();
    const colleagueSaves = renderStored({ vendor: "Hetzner", tier: "gold" });
    await user.type(input("tier"), "!");
    colleagueSaves({ vendor: "OVH", tier: "gold" });
    expect(input("vendor").value).toBe("OVH");
    expect(input("tier").value).toBe("gold!");
    await user.click(saveButton());
    await writtenOnce();
    expectSet("tier", "gold!");
  });

  test("editing again right after our own save is not refused when our saved value arrives", async () => {
    const user = userEvent.setup();
    const valueArrives = renderStored({ tier: "gold" });
    await user.type(input("tier"), "!");
    await user.click(saveButton());
    await writtenOnce();
    await waitFor(() => expect(input("tier").value).toBe("gold"));
    await user.type(input("tier"), "?");
    valueArrives({ tier: "gold!" });
    await user.click(saveButton());
    await waitFor(() => expect(dispatchSpy).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId("custom-fields-form-save-error")).toBeNull();
  });

  test("both changed the same field: the first save is refused, the second is a knowing overwrite", async () => {
    const user = userEvent.setup();
    const colleagueSaves = renderStored({ tier: "gold" });
    await user.type(input("tier"), "!");
    colleagueSaves({ tier: "silver" });
    await user.click(saveButton());
    await screen.findByTestId("custom-fields-form-save-error");
    expect(dispatchSpy).not.toHaveBeenCalled();
    await user.click(saveButton());
    await writtenOnce();
  });
});

describe("CustomFieldsFormSection — boolean/date-Pfade", () => {
  test("boolean: existing value is displayed as a true/false string, Save coerces it to boolean", async () => {
    const user = userEvent.setup();
    mockedQueryRows = [field("active", "boolean")];
    render(section({ initialValues: { active: true } }));

    // Vendored Radix Checkbox: the value is in `aria-checked`, not a native `.checked`.
    const checkbox = document.getElementById("custom-field-active");
    if (checkbox === null) throw new Error("boolean checkbox not rendered");
    expect(checkbox.getAttribute("aria-checked")).toBe("true");

    await user.click(checkbox);
    await user.click(saveButton());
    await waitFor(() => expectSet("active", false));
  });

  test("date: existing value reaches the DateInput text field (locale-numeric)", () => {
    mockedQueryRows = [field("launchedAt", "date")];
    render(section({ initialValues: { launchedAt: "2026-01-15" } }));

    // The calendar popover is not supported by jsdom, so only the text input is checked.
    expect(input("launchedAt").value).toContain("2026");
    expect(input("launchedAt").value).not.toBe("");
  });
});

describe("CustomFieldsFormSection — composed mode", () => {
  const moneyField = (currency: string) =>
    field("budget", "money", 1, {
      serializedField: JSON.stringify({ type: "money", currency }),
    });

  test("Registry present → no separate Save button (Section writes to the main form)", () => {
    mockedQueryRows = [field("vendor")];
    const stubRegistry = { upsert: () => {}, remove: () => {} };
    render(
      <ExtensionFormRegistryProvider value={stubRegistry}>
        {section()}
      </ExtensionFormRegistryProvider>,
    );
    screen.getByTestId("custom-fields-form-section");
    // The main form provides the Save action.
    expect(screen.queryByTestId("custom-fields-form-save")).toBeNull();
  });

  test("money field shows the stored minor units as an amount and writes minor units with its currency", async () => {
    const user = userEvent.setup();
    mockedQueryRows = [moneyField("GBP")];
    render(section({ initialValues: { budget: { amount: 1250, currency: "GBP" } } }));
    expect(input("budget").value).toBe("12.50");

    await user.clear(input("budget"));
    await user.type(input("budget"), "99.95");
    await user.tab();
    await user.click(saveButton());
    await writtenOnce();
    expectSet("budget", { amount: 9995, currency: "GBP" });
  });

  // set-custom-field accepts only the definition's currency, so a value stored
  // before a currency change can only be replaced, never edited in place.
  describe("money value stored in another currency than the definition's", () => {
    function renderBudget(storedCurrency: string): void {
      mockedQueryRows = [moneyField("EUR")];
      const budget = { amount: 1250, currency: storedCurrency };
      render(section({ initialValues: { budget } }));
    }

    test("shows the stored amount in its own currency and starts an empty input in the definition's currency", () => {
      renderBudget("GBP");
      expect(input("budget").value).toBe("");
      const formSection = screen.getByTestId("custom-fields-form-section");
      expect(formSection.textContent).toContain("£12.50");
      expect(formSection.textContent).toContain("EUR");
      expect(saveButton().disabled).toBe(true);
    });

    test("a typed amount is written as a new value in the definition's currency", async () => {
      const user = userEvent.setup();
      renderBudget("GBP");
      await user.type(input("budget"), "12.50");
      await user.tab();
      await user.click(saveButton());
      await writtenOnce();
      expectSet("budget", { amount: 1250, currency: "EUR" });
    });

    test("typing and emptying the input clears the stored value", async () => {
      const user = userEvent.setup();
      renderBudget("GBP");
      await user.type(input("budget"), "1");
      await user.clear(input("budget"));
      await user.tab();
      await user.click(saveButton());
      await writtenOnce();
      expectClear("budget");
    });
  });
});
