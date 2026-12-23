import { describe, expect, mock, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { useCallback, useState } from "react";
import * as z from "zod";
import type { RenderEditProps } from "../../components/render-edit.tsx";
import {
  DispatcherProvider,
  ExtensionSectionsProvider,
  RenderEdit,
  type RenderEditChangeState,
  type RenderEditControls,
  useExtensionFormSubmit,
} from "../../index.ts";
import {
  makeDispatcher,
  makeScreen,
  orderEntity,
  type TestValues,
} from "./_render-edit-helpers.tsx";
import { act, fireEvent, type MockWriteHandler, render, screen } from "./test-utils.tsx";

type Controls = RenderEditControls<TestValues>;
type ChangeState = RenderEditChangeState<TestValues>;

const empty: TestValues = { title: "", count: 0, isUrgent: false };

function renderEdit(props: Partial<RenderEditProps<TestValues>> = {}, write?: MockWriteHandler) {
  return render(
    <DispatcherProvider dispatcher={makeDispatcher(write)}>
      <RenderEdit<TestValues>
        screen={makeScreen()}
        entity={orderEntity}
        featureName="orders"
        initial={empty}
        writeCommand="order:create"
        {...props}
      />
    </DispatcherProvider>,
  );
}

const inputOf = (field: string) =>
  screen.getByTestId(`field-${field}`).querySelector("input") as HTMLInputElement;
const hiddenAncestor = (testId: string) => screen.getByTestId(testId).closest("[hidden]");
const typeInto = (field: string, value: string) =>
  fireEvent.change(inputOf(field), { target: { value } });
const clickTestId = (testId: string) =>
  act(() => {
    fireEvent.click(screen.getByTestId(testId));
  });
const clickAndSettle = (testId: string) =>
  act(async () => {
    fireEvent.click(screen.getByTestId(testId));
    await Promise.resolve();
  });
const submitForm = () =>
  act(async () => {
    fireEvent.submit(screen.getByTestId("render-edit-form"));
    await Promise.resolve();
  });
const succeedingWrite = () =>
  mock<MockWriteHandler>(async () => ({ isSuccess: true, data: { id: "1" } }));
const titleSchema = z.object({
  title: z.string().min(1),
  count: z.number().optional(),
  isUrgent: z.boolean().optional(),
});

function probe() {
  const seen: ChangeState[] = [];
  const held: { controls?: Controls } = {};
  return {
    seen,
    held,
    onChange: (state: ChangeState) => seen.push(state),
    onControlsReady: (controls: Controls) => {
      held.controls = controls;
    },
  };
}

function LateControlsHost() {
  const [ready, setReady] = useState(false);
  const [received, setReceived] = useState<Controls | undefined>(undefined);
  // Stable identity: an inline arrow would defeat the re-delivery guard and loop the effect.
  const onControlsReady = useCallback((controls: Controls) => setReceived(controls), []);
  return (
    <>
      <button type="button" data-testid="make-ready" onClick={() => setReady(true)}>
        ready
      </button>
      <div data-testid="received">{received !== undefined ? "yes" : "no"}</div>
      <RenderEdit<TestValues>
        screen={makeScreen()}
        entity={orderEntity}
        featureName="orders"
        initial={empty}
        writeCommand="order:create"
        {...(ready && { onControlsReady })}
      />
    </>
  );
}

/** Builds a fresh schema object on every render and re-renders on every onChange. */
function FreshSchemaParent({ onChange }: { readonly onChange: () => number }) {
  const [, setTick] = useState(0);
  return (
    <RenderEdit<TestValues>
      screen={makeScreen()}
      entity={orderEntity}
      featureName="orders"
      initial={empty}
      writeCommand="order:create"
      schema={z.object({ title: z.string().min(1) })}
      onChange={() => {
        // Capped so a looping implementation fails on the count instead of hanging the runner.
        if (onChange() < 15) setTick((t) => t + 1);
      }}
    />
  );
}

describe("RenderEdit — controlled mode", () => {
  test("onChange fires with the current values, the changes-delta, and dirty on typing", () => {
    const { seen, onChange } = probe();
    renderEdit({ onChange });

    // Fires once on mount; the required title is still empty, so already invalid.
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ changes: {}, dirty: false, valid: false });

    typeInto("title", "Acme");

    const last = seen.at(-1);
    expect(last?.values.title).toBe("Acme");
    // Only the touched field appears in the delta.
    expect(last?.changes).toEqual({ title: "Acme" });
    expect(last?.dirty).toBe(true);
    expect(last?.valid).toBe(true);
  });

  test("onChange's valid reflects a schema dry-run and never paints field errors", () => {
    const { seen, onChange } = probe();
    renderEdit({ schema: titleSchema, onChange });

    expect(seen.at(-1)?.valid).toBe(false);
    expect(screen.queryByTestId("render-edit-form-error")).toBeNull();
    expect(screen.queryByTestId("field-title-errors")).toBeNull();
  });

  test("onChange's valid ignores schema issues on hidden fields", () => {
    // notes is required by the schema but hidden while isUrgent is false.
    const schema = z.object({ title: z.string(), notes: z.string().min(1) });
    const { seen, onChange } = probe();
    renderEdit({ initial: { ...empty, title: "Order" }, schema, onChange });

    expect(screen.queryByTestId("field-notes")).toBeNull();
    expect(seen.at(-1)?.valid).toBe(true);
  });

  test("onChange's valid ignores schema issues outside the `fields` scope", () => {
    const schema = z.object({ title: z.string(), count: z.number().min(5) });
    const { seen, onChange } = probe();
    renderEdit({ initial: { ...empty, title: "Order" }, fields: ["title"], schema, onChange });

    expect(seen.at(-1)?.valid).toBe(true);
  });

  test("a caller whose onChange calls patch() to derive a field settles instead of looping", () => {
    const { held, onControlsReady } = probe();
    let calls = 0;
    renderEdit({
      onControlsReady,
      onChange: (state) => {
        calls += 1;
        // setValues' no-op guard ends the chain once patch() computes the same value again.
        held.controls?.patch({ count: state.values.title.length });
      },
    });

    typeInto("title", "Acme");

    expect(calls).toBeGreaterThan(1);
    expect(calls).toBeLessThan(10);
    expect(held.controls?.getValues().count).toBe("Acme".length);
  });

  // A prefilled `initial` can only derive a dependent field on mount if the controls are
  // already handed out when onChange fires for the first time.
  test("onControlsReady fires before the mount-time onChange call", () => {
    const { held, onControlsReady } = probe();
    let mountTimeControlsWereDefined = false;
    let onChangeCalls = 0;
    renderEdit({
      initial: { ...empty, title: "Acme" },
      onControlsReady,
      onChange: (state) => {
        onChangeCalls += 1;
        if (onChangeCalls === 1) {
          mountTimeControlsWereDefined = held.controls !== undefined;
          held.controls?.patch({ count: state.values.title.length });
        }
      },
    });

    expect(mountTimeControlsWereDefined).toBe(true);
    expect(held.controls?.getValues().count).toBe("Acme".length);
  });

  // The effect's deps once excluded onControlsReady, so a later handler never got delivered to.
  test("onControlsReady delivers to a handler supplied after mount, not just at mount time", () => {
    render(
      <DispatcherProvider dispatcher={makeDispatcher()}>
        <LateControlsHost />
      </DispatcherProvider>,
    );

    expect(screen.getByTestId("received").textContent).toBe("no");

    clickTestId("make-ready");

    expect(screen.getByTestId("received").textContent).toBe("yes");
  });

  test("controls.patch sets values from outside without losing edits in other fields", () => {
    const { held, onControlsReady } = probe();
    renderEdit({ onControlsReady });

    typeInto("title", "User-typed");
    expect(inputOf("title").value).toBe("User-typed");

    act(() => {
      held.controls?.patch({ count: 42 });
    });

    expect(held.controls?.getValues().count).toBe(42);
    expect(held.controls?.getValues().title).toBe("User-typed");
    expect(inputOf("title").value).toBe("User-typed");
  });

  test("controls.validate() reports errors on the field, no summary banner, no write", () => {
    const write = succeedingWrite();
    const { held, onControlsReady } = probe();
    renderEdit({ schema: titleSchema, onControlsReady }, write);

    // Mount alone never validates.
    expect(screen.queryByTestId("field-title-errors")).toBeNull();

    let isValid = true;
    act(() => {
      isValid = held.controls?.validate() ?? true;
    });

    expect(isValid).toBe(false);
    expect(write).not.toHaveBeenCalled();
    expect(screen.queryByTestId("render-edit-form-error")).toBeNull();
    screen.getByTestId("field-title-errors");
  });

  test("without onChange/onControlsReady, typing behaves as before", () => {
    renderEdit();

    typeInto("title", "Acme");
    expect(inputOf("title").value).toBe("Acme");
    expect(screen.queryByTestId("render-edit-form-error")).toBeNull();
  });

  // An inline `schema={z.object(...)}` has unstable identity; an effect depending on it would
  // refire on every parent re-render and loop.
  test("a parent re-rendering with a fresh schema object on every onChange does not loop", () => {
    let calls = 0;
    render(
      <DispatcherProvider dispatcher={makeDispatcher()}>
        <FreshSchemaParent onChange={() => ++calls} />
      </DispatcherProvider>,
    );

    expect(calls).toBeGreaterThanOrEqual(1);
    expect(calls).toBeLessThan(5);
  });
});

// The VIN-decode shape: an extension section patches values at runtime, and FieldConditions
// (visible/readOnly/required) have to react to those just like to keystrokes.
function VinDecodeSection({
  values,
  patch,
}: {
  readonly values?: Readonly<Record<string, unknown>>;
  readonly patch?: (partial: Readonly<Record<string, unknown>>) => void;
}) {
  const decode = (id: string, partial: Readonly<Record<string, unknown>>) => (
    <button type="button" data-testid={id} onClick={() => patch?.(partial)}>
      {id}
    </button>
  );
  return (
    <div data-testid="vin-decode-section">
      <span data-testid="decode-status">{String(values?.["decodeStatus"])}</span>
      {decode("decode-hit", { decodeStatus: "hit", trim: "Sport" })}
      {decode("decode-miss", { decodeStatus: "miss" })}
      {decode("decode-clear", { decodeStatus: undefined, trim: undefined })}
    </div>
  );
}

describe("RenderEdit — FieldConditions react to extension patch()", () => {
  type VehicleValues = { title: string; vin?: string; trim?: string; decodeStatus?: string };
  const vehicleEntity = {
    fields: {
      title: { type: "text", required: true },
      vin: { type: "text" },
      trim: { type: "text" },
    },
  } as unknown as EntityDefinition;
  const hit = { field: "decodeStatus", eq: "hit" };
  const vehicleScreen: EntityEditScreenDefinition = {
    id: "vehicles:screen:vehicle-edit",
    type: "entityEdit",
    entity: "vehicle",
    layout: {
      sections: [
        {
          title: "Basics",
          columns: 2,
          fields: [
            { field: "title", span: 2 },
            { field: "vin", readOnly: hit },
            { field: "trim", visible: hit, required: hit },
          ],
        },
        {
          kind: "extension",
          title: "VIN Decode",
          component: { react: { __component: "VinDecodeSection" } },
        },
      ],
    },
  };

  function renderVehicleForm(writeFn?: MockWriteHandler, schema?: z.ZodType): void {
    render(
      <DispatcherProvider dispatcher={makeDispatcher(writeFn)}>
        <ExtensionSectionsProvider value={{ VinDecodeSection }}>
          <RenderEdit<VehicleValues>
            screen={vehicleScreen}
            entity={vehicleEntity}
            featureName="vehicles"
            initial={{ title: "Listing", vin: "" }}
            writeCommand="vehicle:create"
            {...(schema !== undefined && { schema })}
          />
        </ExtensionSectionsProvider>
      </DispatcherProvider>,
    );
  }

  const isRequired = (field: string) =>
    screen.getByTestId(`field-${field}`).querySelector("[aria-required='true']") !== null;
  const decodeStatus = () => screen.getByTestId("decode-status").textContent;

  test("a delivered value shows and requires the gated field and locks the source field", () => {
    renderVehicleForm();
    expect(screen.queryByTestId("field-trim")).toBeNull();
    expect(inputOf("vin").disabled).toBe(false);

    clickTestId("decode-hit");

    expect(decodeStatus()).toBe("hit");
    expect(inputOf("trim").value).toBe("Sport");
    expect(isRequired("trim")).toBe(true);
    expect(inputOf("vin").disabled).toBe(true);
  });

  test("a patch() without a matching condition value leaves the gated fields alone", () => {
    renderVehicleForm();

    clickTestId("decode-miss");

    // Proves the patch landed, so this is no false pass from a patch that never re-rendered.
    expect(decodeStatus()).toBe("miss");
    expect(screen.queryByTestId("field-trim")).toBeNull();
    expect(inputOf("vin").disabled).toBe(false);
  });

  test("a previously delivered value cleared by a later patch() falls the fields back", () => {
    renderVehicleForm();

    clickTestId("decode-hit");
    screen.getByTestId("field-trim");
    expect(inputOf("vin").disabled).toBe(true);

    clickTestId("decode-clear");

    expect(decodeStatus()).toBe("undefined");
    expect(screen.queryByTestId("field-trim")).toBeNull();
    expect(inputOf("vin").disabled).toBe(false);
  });

  // The patched values must reach the validation record, not only the rendered asterisk. The
  // inline schema mirrors buildFormSchema's conditional-required shape (form-schema.ts).
  test("clearing trim after a decode-hit blocks submit: the condition is enforced", async () => {
    const write = succeedingWrite();
    const schema = z
      .object({ title: z.string().min(1) })
      .passthrough()
      .superRefine((values, ctx) => {
        const v = values as { decodeStatus?: string; trim?: string };
        if (v.decodeStatus === "hit" && (v.trim === undefined || v.trim === "")) {
          ctx.addIssue({ code: "custom", path: ["trim"], message: '"trim" is required.' });
        }
      });
    renderVehicleForm(write, schema);

    clickTestId("decode-hit");
    expect(isRequired("trim")).toBe(true);
    typeInto("trim", "");
    await submitForm();

    expect(write).not.toHaveBeenCalled();
    screen.getByTestId("field-trim-errors");
  });
});

const extensionSubmit = mock();
function ComposedCF(_: { entityName: string; entityId: string | null }) {
  useExtensionFormSubmit({
    dirty: true,
    onSubmit: async (ctx) => {
      extensionSubmit(ctx);
      return { isSuccess: true as const };
    },
  });
  return <div data-testid="composed-cf" />;
}

describe("RenderEdit wizard mode", () => {
  const section = (title: string, field: string) => ({
    title,
    columns: 1 as const,
    fields: [{ field }],
  });
  const basics = section("Basics", "title");
  const details = section("Details", "count");
  const wizard = (
    id: string,
    sections: EntityEditScreenDefinition["layout"]["sections"],
  ): EntityEditScreenDefinition => ({
    id: `orders:screen:${id}`,
    type: "entityEdit",
    entity: "order",
    layout: { mode: "wizard", sections },
  });
  const twoSteps = wizard("order-wizard", [basics, details]);
  const renderWizard = (
    props: Partial<RenderEditProps<TestValues>> = {},
    write?: MockWriteHandler,
  ) => renderEdit({ screen: twoSteps, initial: { title: "", count: 0 }, ...props }, write);
  const acme = { initial: { title: "Acme", count: 0 } };
  const stepLabel = () => screen.getByTestId("render-edit-wizard-step-label").textContent;
  const next = () => clickAndSettle("render-edit-wizard-next");

  test("wizard pins the primary action and pads the content; a plain edit screen does not", () => {
    const layoutParts = () => {
      const actions = screen.getByTestId("render-edit-form-actions");
      const content = actions.parentElement?.previousElementSibling as HTMLElement;
      return { actions: actions.className, content: content.className };
    };
    const { unmount } = renderWizard();
    expect(layoutParts().actions).toContain("max-sm:fixed");
    expect(layoutParts().content).toContain("max-sm:pb-[calc(6rem");
    unmount();

    renderEdit({ initial: { title: "", count: 0 } });
    expect(layoutParts().actions).not.toContain("max-sm:fixed");
    expect(layoutParts().content).not.toContain("max-sm:pb-[calc(6rem");
  });

  test("renders only the current step's section", () => {
    renderWizard();

    screen.getByTestId("field-title");
    expect(hiddenAncestor("field-count")).not.toBeNull();
    expect(stepLabel()).toContain("1");
  });

  test("hideActions host: next()/back() step, submit() saves on an intermediate step", async () => {
    const writes: { type: string; payload: unknown }[] = [];
    const { held, onControlsReady } = probe();
    renderWizard(
      { ...acme, hideActions: true, onControlsReady },
      async (type: string, payload: unknown) => {
        writes.push({ type, payload });
        return { isSuccess: true, data: { id: "1" } };
      },
    );

    await act(async () => {
      held.controls?.next();
    });
    expect(stepLabel()).toContain("2");
    await act(async () => {
      held.controls?.back();
    });
    expect(stepLabel()).toContain("1");

    await act(async () => {
      await held.controls?.submit();
    });
    expect(writes).toHaveLength(1);
    expect(stepLabel()).toContain("1");
  });

  test("Weiter is blocked by a field validation error and does not advance the step", async () => {
    renderWizard({ schema: titleSchema });

    await submitForm();

    screen.getByTestId("field-title-errors");
    screen.getByTestId("field-title");
    expect(hiddenAncestor("field-count")).not.toBeNull();
  });

  test("Weiter advances once the step is valid; the last step shows submit", async () => {
    renderWizard({ schema: titleSchema });
    expect(screen.queryByTestId("render-edit-submit")).toBeNull();

    typeInto("title", "Acme");
    await submitForm();

    expect(hiddenAncestor("field-title")).not.toBeNull();
    screen.getByTestId("field-count");
    screen.getByTestId("render-edit-submit");
    expect(screen.queryByTestId("render-edit-wizard-next")).toBeNull();
  });

  test("Back preserves already-entered values without validating", async () => {
    // count.min(1) makes step 2 invalid on arrival: a validating Back would be blocked.
    renderWizard({ schema: z.object({ title: z.string().min(1), count: z.number().min(1) }) });

    typeInto("title", "Acme");
    await submitForm();
    screen.getByTestId("field-count");

    fireEvent.click(screen.getByTestId("render-edit-wizard-back"));

    expect(inputOf("title").value).toBe("Acme");
    expect(screen.queryByTestId("field-title-errors")).toBeNull();
  });

  // Guards form-controller.ts's `hiddenFields`: the schema knows nothing of the condition, so
  // only the hidden-field exclusion keeps this from blocking.
  test("Weiter is not blocked by a required field hidden by its own condition", async () => {
    const companyEntity = {
      fields: {
        isCompany: { type: "boolean" },
        vatId: { type: "text", required: true },
        count: { type: "number" },
      },
    } as unknown as EntityDefinition;
    const isCompany = { field: "isCompany", eq: true };
    const screenDef = wizard("order-wizard-conditional", [
      {
        title: "Basics",
        columns: 1,
        fields: ["isCompany", { field: "vatId", visible: isCompany, required: isCompany }],
      },
      details,
    ]);

    render(
      <DispatcherProvider dispatcher={makeDispatcher()}>
        <RenderEdit
          screen={screenDef}
          entity={companyEntity}
          featureName="orders"
          initial={{ isCompany: false, vatId: "", count: 0 } as never}
          writeCommand="order:create"
          schema={z.object({ isCompany: z.boolean(), vatId: z.string().min(1) })}
        />
      </DispatcherProvider>,
    );

    expect(screen.queryByTestId("field-vatId")).toBeNull();
    await next();

    screen.getByTestId("field-count");
    expect(screen.queryByTestId("render-edit-wizard-next")).toBeNull();
  });

  test("a fully-hidden section is skipped in the step count, no empty step", async () => {
    const companyOnly = {
      title: "Company-only",
      columns: 1 as const,
      fields: [{ field: "notes", visible: { field: "isUrgent", eq: true } }],
    };
    renderEdit({
      screen: wizard("order-wizard-hidden-section", [basics, companyOnly, details]),
      initial: { ...empty, title: "Acme" },
    });

    expect(stepLabel()).toContain("of 2");
    await next();

    screen.getByTestId("field-count");
    expect(screen.queryByTestId("render-edit-wizard-next")).toBeNull();
  });

  const rejecting = (path: string, code: string, i18nKey: string) =>
    mock<MockWriteHandler>(
      async () =>
        ({
          isSuccess: false,
          error: {
            code: "validation_failed",
            httpStatus: 422,
            i18nKey: "kumiko.errors.validation",
            message: "Validation failed",
            details: { fields: [{ path, code, i18nKey }] },
          },
        }) as never,
    );
  const rootIssue = () => rejecting("(root)", "custom", "kumiko.errors.cross-field");

  async function submitSecondStep(write: MockWriteHandler): Promise<void> {
    renderWizard(acme, write);
    await next();
    typeInto("count", "5");
    await clickAndSettle("render-edit-submit");
  }

  test("a server error for a hidden step jumps there and shows the field error", async () => {
    await submitSecondStep(rejecting("title", "too_small", "kumiko.errors.required"));

    screen.getByTestId("field-title");
    screen.getByTestId("field-title-errors");
    expect(hiddenAncestor("field-count")).not.toBeNull();
    expect(screen.queryByTestId("render-edit-form-error")).toBeNull();
  });

  test("a root-level server error with no matching field shows the banner", async () => {
    await submitSecondStep(rootIssue());

    screen.getByTestId("render-edit-form-error");
  });

  test("a server root issue without a field shows once, in the banner", async () => {
    renderEdit({ initial: { ...empty, title: "Acme" } }, rootIssue());

    await submitForm();

    expect(screen.getByTestId("render-edit-form-error-root").textContent).toBe(
      "kumiko.errors.cross-field",
    );
    expect(screen.queryByTestId("render-edit-root-issue")).toBeNull();
  });

  // Unmounting a passed step would drop its useExtensionFormSubmit registration, and Finish
  // would silently lose that step's write; steps have to stay mounted, only hidden.
  test("an extension section on an earlier step still submits on Finish", async () => {
    extensionSubmit.mockClear();
    const screenDef = wizard("order-wizard-extension", [
      {
        kind: "extension",
        title: "Custom Fields",
        component: { react: { __component: "ComposedCF" } },
        contributesToFormSubmit: true,
      },
      basics,
    ]);
    render(
      <DispatcherProvider dispatcher={makeDispatcher()}>
        <ExtensionSectionsProvider value={{ ComposedCF }}>
          <RenderEdit<TestValues>
            screen={screenDef}
            entity={orderEntity}
            featureName="orders"
            initial={{ title: "Acme", count: 0 } as TestValues}
            entityId="order-1"
            writeCommand="order:update"
          />
        </ExtensionSectionsProvider>
      </DispatcherProvider>,
    );

    screen.getByTestId("composed-cf");
    fireEvent.click(screen.getByTestId("render-edit-wizard-next"));
    screen.getByTestId("field-title");
    expect(hiddenAncestor("composed-cf")).not.toBeNull();

    await clickAndSettle("render-edit-submit");

    expect(extensionSubmit).toHaveBeenCalledTimes(1);
    expect(extensionSubmit).toHaveBeenCalledWith({ entityId: "order-1", saveNow: false });
  });
});
