import { describe, expect, mock, test } from "bun:test";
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

describe("CustomFieldsFormSection", () => {
  test("renders an input per matching fieldDefinition and dispatches set-custom-field on save", async () => {
    const user = userEvent.setup();
    mockedQueryRows = [
      {
        id: "f1",
        entityName: "component",
        fieldKey: "vendor",
        type: "text",
        required: false,
        displayOrder: 1,
      },
      {
        id: "f2",
        entityName: "component",
        fieldKey: "tier",
        type: "number",
        required: false,
        displayOrder: 2,
      },
      {
        id: "f3",
        entityName: "incident",
        fieldKey: "rootCause",
        type: "text",
        required: false,
        displayOrder: 1,
      },
    ];
    dispatchSpy.mockClear();

    render(
      <Wrapper>
        <CustomFieldsFormSection entityName="component" entityId="row-42" />
      </Wrapper>,
    );

    // Only `component`-entity fields are rendered (incident's rootCause filtered out).
    screen.getByTestId("custom-fields-form-section");
    const vendorInput = document.getElementById("custom-field-vendor") as HTMLInputElement;
    const tierInput = document.getElementById("custom-field-tier") as HTMLInputElement;
    expect(vendorInput).toBeTruthy();
    expect(tierInput).toBeTruthy();
    expect(document.getElementById("custom-field-rootCause")).toBeNull();

    // Type in vendor; tier left empty (should be skipped on save).
    await user.type(vendorInput, "Hetzner");

    const saveBtn = screen.getByTestId("custom-fields-form-save");
    await user.click(saveBtn);
    // `waitFor` is more robust than fixed `Promise.resolve()` ticks when additional microtasks are
    // introduced into the async handleSave loop (for example, by a new dispatch wrapper).
    await waitFor(() => expect(dispatchSpy).toHaveBeenCalledTimes(1));

    expect(dispatchSpy).toHaveBeenCalledWith("custom-fields:write:set-custom-field", {
      entityName: "component",
      entityId: "row-42",
      fieldKey: "vendor",
      value: "Hetzner",
    });
  });

  test("pre-fills inputs from initialValues (Edit shows the existing value, not write-only)", async () => {
    const user = userEvent.setup();
    mockedQueryRows = [
      {
        id: "f1",
        entityName: "component",
        fieldKey: "vendor",
        type: "text",
        required: false,
        displayOrder: 1,
      },
      {
        id: "f2",
        entityName: "component",
        fieldKey: "tier",
        type: "number",
        required: false,
        displayOrder: 2,
      },
    ];
    dispatchSpy.mockClear();

    render(
      <Wrapper>
        <CustomFieldsFormSection
          entityName="component"
          entityId="row-42"
          initialValues={{ vendor: "Hetzner", tier: 3 }}
        />
      </Wrapper>,
    );

    // Saved values are visible in the inputs rather than being write-only.
    const vendorInput = document.getElementById("custom-field-vendor") as HTMLInputElement;
    const tierInput = document.getElementById("custom-field-tier") as HTMLInputElement;
    expect(vendorInput.value).toBe("Hetzner");
    expect(tierInput.value).toBe("3");

    // Save stays disabled until the first edit because pending tracks only changes;
    // otherwise every mount would rewrite all values unnecessarily.
    const saveBtn = screen.getByTestId("custom-fields-form-save") as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);

    // Only the changed field is written; unchanged stored values are not.
    await user.clear(vendorInput);
    await user.type(vendorInput, "Netcup");
    expect(saveBtn.disabled).toBe(false);
    await user.click(saveBtn);
    await waitFor(() => expect(dispatchSpy).toHaveBeenCalledTimes(1));
    expect(dispatchSpy).toHaveBeenCalledWith("custom-fields:write:set-custom-field", {
      entityName: "component",
      entityId: "row-42",
      fieldKey: "vendor",
      value: "Netcup",
    });
  });

  test("shows create-mode banner when entityId is null and definitions exist", () => {
    mockedQueryRows = [
      {
        id: "f1",
        entityName: "component",
        fieldKey: "vendor",
        type: "text",
        required: false,
        displayOrder: 1,
      },
    ];
    useQuerySpy.mockClear();

    render(
      <Wrapper>
        <CustomFieldsFormSection entityName="component" entityId={null} />
      </Wrapper>,
    );

    const banner = screen.getByTestId("custom-fields-form-create-mode");
    expect(banner).toBeTruthy();
    expect(screen.queryByTestId("custom-fields-form-section")).toBeNull();
    // The banner shows the translated string, not the raw i18n key.
    expect(banner.textContent).toBe("Save the entity first to add custom field values.");
  });

  test("in create mode without definitions it reports empty and draws nothing", () => {
    mockedQueryRows = [];
    const reportEmpty = mock();

    render(
      <Wrapper>
        <CustomFieldsFormSection entityName="component" entityId={null} reportEmpty={reportEmpty} />
      </Wrapper>,
    );

    expect(reportEmpty).toHaveBeenCalledWith(true);
    expect(screen.queryByTestId("custom-fields-form-create-mode")).toBeNull();
  });

  test("draws and reports nothing while the definitions load", () => {
    mockedQueryLoading = true;
    const reportEmpty = mock();

    const { container } = render(
      <Wrapper>
        <CustomFieldsFormSection
          entityName="component"
          entityId="row-42"
          reportEmpty={reportEmpty}
        />
      </Wrapper>,
    );
    mockedQueryLoading = false;

    expect(container.textContent).toBe("");
    expect(reportEmpty).not.toHaveBeenCalled();
  });

  test("reports not-empty when definitions exist", () => {
    mockedQueryRows = [
      {
        id: "f1",
        entityName: "component",
        fieldKey: "vendor",
        type: "text",
        required: false,
        displayOrder: 1,
      },
    ];
    const reportEmpty = mock();

    render(
      <Wrapper>
        <CustomFieldsFormSection
          entityName="component"
          entityId="row-42"
          reportEmpty={reportEmpty}
        />
      </Wrapper>,
    );

    expect(reportEmpty).toHaveBeenCalledWith(false);
  });

  test("reports empty and draws nothing when no fieldDefinitions match entityName", () => {
    mockedQueryRows = [
      {
        id: "f3",
        entityName: "incident",
        fieldKey: "rootCause",
        type: "text",
        required: false,
        displayOrder: 1,
      },
    ];

    const reportEmpty = mock();

    render(
      <Wrapper>
        <CustomFieldsFormSection
          entityName="component"
          entityId="row-42"
          reportEmpty={reportEmpty}
        />
      </Wrapper>,
    );

    expect(reportEmpty).toHaveBeenCalledWith(true);
    expect(screen.queryByTestId("custom-fields-form-empty")).toBeNull();
    expect(screen.queryByTestId("custom-fields-form-section")).toBeNull();
  });

  test("save button renders the translated label, not the raw i18n key", () => {
    mockedQueryRows = [
      {
        id: "f1",
        entityName: "component",
        fieldKey: "vendor",
        type: "text",
        required: false,
        displayOrder: 1,
      },
    ];

    render(
      <Wrapper>
        <CustomFieldsFormSection entityName="component" entityId="row-42" />
      </Wrapper>,
    );

    const saveBtn = screen.getByTestId("custom-fields-form-save");
    expect(saveBtn.textContent).toBe("Save custom fields");
  });
});

describe("CustomFieldsFormSection — clear-Pfad", () => {
  test("Clearing a stored value dispatches clear-custom-field (not skip)", async () => {
    const user = userEvent.setup();
    mockedQueryRows = [
      {
        id: "f1",
        entityName: "component",
        fieldKey: "vendor",
        type: "text",
        required: false,
        displayOrder: 1,
      },
    ];
    dispatchSpy.mockClear();

    render(
      <Wrapper>
        <CustomFieldsFormSection
          entityName="component"
          entityId="row-42"
          initialValues={{ vendor: "Hetzner" }}
        />
      </Wrapper>,
    );

    const vendorInput = document.getElementById("custom-field-vendor") as HTMLInputElement;
    expect(vendorInput.value).toBe("Hetzner");

    await user.clear(vendorInput);
    await user.click(screen.getByTestId("custom-fields-form-save"));
    await waitFor(() => expect(dispatchSpy).toHaveBeenCalledTimes(1));
    expect(dispatchSpy).toHaveBeenCalledWith("custom-fields:write:clear-custom-field", {
      entityName: "component",
      entityId: "row-42",
      fieldKey: "vendor",
    });
  });

  test("unchanged existing value is NOT written again on Save", async () => {
    const user = userEvent.setup();
    mockedQueryRows = [
      {
        id: "f1",
        entityName: "component",
        fieldKey: "vendor",
        type: "text",
        required: false,
        displayOrder: 1,
      },
    ];
    dispatchSpy.mockClear();

    render(
      <Wrapper>
        <CustomFieldsFormSection
          entityName="component"
          entityId="row-42"
          initialValues={{ vendor: "Hetzner" }}
        />
      </Wrapper>,
    );

    const vendorInput = document.getElementById("custom-field-vendor") as HTMLInputElement;
    const saveBtn = screen.getByTestId("custom-fields-form-save") as HTMLButtonElement;
    // Typing and then restoring the stored value leaves the field clean, so nothing is written.
    await user.type(vendorInput, "2");
    await user.type(vendorInput, "{Backspace}");
    // Wait for the Save button to become disabled to confirm that dirty-state recalculation
    // completed, rather than polling a negative assertion that passes on the first tick
    // without waiting for pending async effects.
    await waitFor(() => expect(saveBtn.disabled).toBe(true));
    await user.click(saveBtn);
    expect(dispatchSpy).not.toHaveBeenCalled();
  });
});

describe("CustomFieldsFormSection — a colleague saves while the form is open", () => {
  const fieldRows: readonly FieldRow[] = [
    {
      id: "f1",
      entityName: "component",
      fieldKey: "vendor",
      type: "text",
      required: false,
      displayOrder: 1,
    },
    {
      id: "f2",
      entityName: "component",
      fieldKey: "tier",
      type: "text",
      required: false,
      displayOrder: 2,
    },
  ];
  const section = (initialValues: Record<string, unknown>) => (
    <Wrapper>
      <CustomFieldsFormSection
        entityName="component"
        entityId="row-42"
        initialValues={initialValues}
      />
    </Wrapper>
  );

  test("an untouched field takes their value, an edited one keeps mine; only mine is written", async () => {
    const user = userEvent.setup();
    mockedQueryRows = fieldRows;
    dispatchSpy.mockClear();
    const { rerender } = render(section({ vendor: "Hetzner", tier: "gold" }));
    const vendor = () => document.getElementById("custom-field-vendor") as HTMLInputElement;
    const tier = () => document.getElementById("custom-field-tier") as HTMLInputElement;
    await user.type(tier(), "!");
    rerender(section({ vendor: "OVH", tier: "gold" }));
    expect(vendor().value).toBe("OVH");
    expect(tier().value).toBe("gold!");
    await user.click(screen.getByTestId("custom-fields-form-save"));
    await waitFor(() => expect(dispatchSpy).toHaveBeenCalledTimes(1));
    expect(dispatchSpy).toHaveBeenCalledWith("custom-fields:write:set-custom-field", {
      entityName: "component",
      entityId: "row-42",
      fieldKey: "tier",
      value: "gold!",
    });
  });

  test("editing again right after our own save is not refused when our saved value arrives", async () => {
    const user = userEvent.setup();
    mockedQueryRows = fieldRows;
    dispatchSpy.mockClear();
    const { rerender } = render(section({ tier: "gold" }));
    const tier = () => document.getElementById("custom-field-tier") as HTMLInputElement;
    await user.type(tier(), "!");
    await user.click(screen.getByTestId("custom-fields-form-save"));
    await waitFor(() => expect(dispatchSpy).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(tier().value).toBe("gold"));
    await user.type(tier(), "?");
    rerender(section({ tier: "gold!" }));
    await user.click(screen.getByTestId("custom-fields-form-save"));
    await waitFor(() => expect(dispatchSpy).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId("custom-fields-form-save-error")).toBeNull();
  });

  test("both changed the same field: the first save is refused, the second is a knowing overwrite", async () => {
    const user = userEvent.setup();
    mockedQueryRows = fieldRows;
    dispatchSpy.mockClear();
    const { rerender } = render(section({ tier: "gold" }));
    await user.type(document.getElementById("custom-field-tier") as HTMLInputElement, "!");
    rerender(section({ tier: "silver" }));
    await user.click(screen.getByTestId("custom-fields-form-save"));
    await screen.findByTestId("custom-fields-form-save-error");
    expect(dispatchSpy).not.toHaveBeenCalled();
    await user.click(screen.getByTestId("custom-fields-form-save"));
    await waitFor(() => expect(dispatchSpy).toHaveBeenCalledTimes(1));
  });
});

describe("CustomFieldsFormSection — boolean/date-Pfade", () => {
  test("boolean: existing value is displayed as a true/false string, Save coerces it to boolean", async () => {
    const user = userEvent.setup();
    mockedQueryRows = [
      {
        id: "f1",
        entityName: "component",
        fieldKey: "active",
        type: "boolean",
        required: false,
        displayOrder: 1,
      },
    ];
    dispatchSpy.mockClear();

    render(
      <Wrapper>
        <CustomFieldsFormSection
          entityName="component"
          entityId="row-42"
          initialValues={{ active: true }}
        />
      </Wrapper>,
    );

    // boolean uses a vendored Radix Checkbox, so the value is in `aria-checked` rather than
    // a native `.checked` property.
    const checkbox = document.getElementById("custom-field-active");
    if (checkbox === null) throw new Error("boolean checkbox not rendered");
    expect(checkbox.getAttribute("aria-checked")).toBe("true");

    await user.click(checkbox);
    await user.click(screen.getByTestId("custom-fields-form-save"));
    await waitFor(() =>
      expect(dispatchSpy).toHaveBeenCalledWith("custom-fields:write:set-custom-field", {
        entityName: "component",
        entityId: "row-42",
        fieldKey: "active",
        value: false,
      }),
    );
  });

  test("date: existing value reaches the DateInput text field (locale-numeric)", () => {
    mockedQueryRows = [
      {
        id: "f1",
        entityName: "component",
        fieldKey: "launchedAt",
        type: "date",
        required: false,
        displayOrder: 1,
      },
    ];
    dispatchSpy.mockClear();

    render(
      <Wrapper>
        <CustomFieldsFormSection
          entityName="component"
          entityId="row-42"
          initialValues={{ launchedAt: "2026-01-15" }}
        />
      </Wrapper>,
    );

    // DateInput is a typeable text input with locale-formatted output; its calendar popover
    // is not supported by jsdom, so this verifies that the stored value reaches the input.
    const input = document.getElementById("custom-field-launchedAt") as HTMLInputElement;
    expect(input.value).toContain("2026");
    expect(input.value).not.toBe("");
  });
});

describe("CustomFieldsFormSection — composed mode", () => {
  test("Registry present → no separate Save button (Section writes to the main form)", () => {
    mockedQueryRows = [
      {
        id: "f1",
        entityName: "component",
        fieldKey: "vendor",
        type: "text",
        required: false,
        displayOrder: 1,
      },
    ];
    const stubRegistry = { upsert: () => {}, remove: () => {} };
    render(
      <Wrapper>
        <ExtensionFormRegistryProvider value={stubRegistry}>
          <CustomFieldsFormSection entityName="component" entityId="row-42" />
        </ExtensionFormRegistryProvider>
      </Wrapper>,
    );
    screen.getByTestId("custom-fields-form-section");
    // The inputs remain available, but composed mode omits the standalone Save button because
    // the main form provides the Save action.
    expect(screen.queryByTestId("custom-fields-form-save")).toBeNull();
  });

  test("money field shows the stored minor units as an amount and writes minor units with its currency", async () => {
    const user = userEvent.setup();
    mockedQueryRows = [
      {
        id: "f1",
        entityName: "component",
        fieldKey: "budget",
        type: "money",
        required: false,
        displayOrder: 1,
        serializedField: JSON.stringify({ type: "money", currency: "GBP" }),
      },
    ];
    dispatchSpy.mockClear();

    render(
      <Wrapper>
        <CustomFieldsFormSection
          entityName="component"
          entityId="row-42"
          initialValues={{ budget: { amount: 1250, currency: "GBP" } }}
        />
      </Wrapper>,
    );

    const budgetInput = document.getElementById("custom-field-budget") as HTMLInputElement;
    expect(budgetInput.value).toBe("12.50");

    await user.clear(budgetInput);
    await user.type(budgetInput, "99.95");
    await user.tab();
    await user.click(screen.getByTestId("custom-fields-form-save"));
    await waitFor(() => expect(dispatchSpy).toHaveBeenCalledTimes(1));
    expect(dispatchSpy).toHaveBeenCalledWith("custom-fields:write:set-custom-field", {
      entityName: "component",
      entityId: "row-42",
      fieldKey: "budget",
      value: { amount: 9995, currency: "GBP" },
    });
  });

  // set-custom-field accepts only the definition's currency, so a value stored
  // before a currency change can only be replaced, never edited in place.
  describe("money value stored in another currency than the definition's", () => {
    function renderBudget(storedCurrency: string): void {
      mockedQueryRows = [
        {
          id: "f1",
          entityName: "component",
          fieldKey: "budget",
          type: "money",
          required: false,
          displayOrder: 1,
          serializedField: JSON.stringify({ type: "money", currency: "EUR" }),
        },
      ];
      dispatchSpy.mockClear();
      render(
        <Wrapper>
          <CustomFieldsFormSection
            entityName="component"
            entityId="row-42"
            initialValues={{ budget: { amount: 1250, currency: storedCurrency } }}
          />
        </Wrapper>,
      );
    }

    test("shows the stored amount in its own currency and starts an empty input in the definition's currency", () => {
      renderBudget("GBP");
      const budgetInput = document.getElementById("custom-field-budget") as HTMLInputElement;
      expect(budgetInput.value).toBe("");
      const section = screen.getByTestId("custom-fields-form-section");
      expect(section.textContent).toContain("£12.50");
      expect(section.textContent).toContain("EUR");
      expect((screen.getByTestId("custom-fields-form-save") as HTMLButtonElement).disabled).toBe(
        true,
      );
    });

    test("a typed amount is written as a new value in the definition's currency", async () => {
      const user = userEvent.setup();
      renderBudget("GBP");
      const budgetInput = document.getElementById("custom-field-budget") as HTMLInputElement;
      await user.type(budgetInput, "12.50");
      await user.tab();
      await user.click(screen.getByTestId("custom-fields-form-save"));
      await waitFor(() => expect(dispatchSpy).toHaveBeenCalledTimes(1));
      expect(dispatchSpy).toHaveBeenCalledWith("custom-fields:write:set-custom-field", {
        entityName: "component",
        entityId: "row-42",
        fieldKey: "budget",
        value: { amount: 1250, currency: "EUR" },
      });
    });

    test("typing and emptying the input clears the stored value", async () => {
      const user = userEvent.setup();
      renderBudget("GBP");
      const budgetInput = document.getElementById("custom-field-budget") as HTMLInputElement;
      await user.type(budgetInput, "1");
      await user.clear(budgetInput);
      await user.tab();
      await user.click(screen.getByTestId("custom-fields-form-save"));
      await waitFor(() => expect(dispatchSpy).toHaveBeenCalledTimes(1));
      expect(dispatchSpy).toHaveBeenCalledWith("custom-fields:write:clear-custom-field", {
        entityName: "component",
        entityId: "row-42",
        fieldKey: "budget",
      });
    });
  });
});
