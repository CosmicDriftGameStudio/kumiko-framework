// A host drives the form: onChange, the handed-out controls and patches from extension sections.

import { describe, expect, mock, test } from "bun:test";
import { useCallback, useState } from "react";
import * as z from "zod";
import type { FormSnapshot, SubmitResult } from "../../headless/index.ts";
import {
  DispatcherProvider,
  type ExtensionSectionProps,
  RenderEdit,
  type RenderEditControls,
} from "../../index.ts";
import {
  type EditProps,
  editScreen,
  entityWith,
  extensionSection,
  fieldInput,
  mount,
  mountControlled,
  press,
  section,
  submitButton,
  submitForm,
  type TestValues,
  typeInto,
} from "./_render-edit-stage.tsx";
import { act, createMockDispatcher, render, screen } from "./test-utils.tsx";

const empty: TestValues = { title: "", count: 0, isUrgent: false };
const order = { ...empty, title: "Order" };
const titleSchema = z.object({
  title: z.string().min(1),
  count: z.number().optional(),
  isUrgent: z.boolean().optional(),
});

const plainForm = {
  screen: editScreen(),
  entity: entityWith({ title: { type: "text", required: true } }),
  featureName: "orders",
  initial: empty,
  writeCommand: "order:create",
};

function LateControlsHost() {
  const [ready, setReady] = useState(false);
  const [received, setReceived] = useState<RenderEditControls<TestValues> | undefined>(undefined);
  // Stable identity: an inline arrow would defeat the re-delivery guard and loop the effect.
  const onControlsReady = useCallback(
    (controls: RenderEditControls<TestValues>) => setReceived(controls),
    [],
  );
  return (
    <>
      <button type="button" data-testid="make-ready" onClick={() => setReady(true)} />
      <div data-testid="received">{received !== undefined ? "yes" : "no"}</div>
      <RenderEdit<TestValues> {...plainForm} {...(ready && { onControlsReady })} />
    </>
  );
}

/** Builds a fresh schema object on every render and re-renders on every onChange. */
function FreshSchemaParent({ onChange }: { readonly onChange: () => number }) {
  const [, setTick] = useState(0);
  return (
    <RenderEdit<TestValues>
      {...plainForm}
      schema={z.object({ title: z.string().min(1) })}
      onChange={() => {
        // Capped so a looping implementation fails on the count instead of hanging the runner.
        if (onChange() < 15) setTick((tick) => tick + 1);
      }}
    />
  );
}

describe("RenderEdit controlled mode", () => {
  test("onChange reports values, changes, dirty and valid on mount and on typing", () => {
    const { seen } = mountControlled();
    // The required title is still empty, so already invalid.
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ changes: {}, dirty: false, valid: false, submitting: false });

    typeInto("title", "Acme");
    const last = seen.at(-1);
    expect(last?.values.title).toBe("Acme");
    // Only the touched field appears in the delta.
    expect(last?.changes).toEqual({ title: "Acme" });
    expect(last?.dirty).toBe(true);
    expect(last?.valid).toBe(true);
  });

  test("onChange's valid is a schema dry-run that never paints field errors", () => {
    const { seen } = mountControlled({ schema: titleSchema });
    expect(seen.at(-1)?.valid).toBe(false);
    expect(screen.queryByTestId("render-edit-form-error")).toBeNull();
    expect(screen.queryByTestId("field-title-errors")).toBeNull();
  });

  const needsNotes = z.object({ title: z.string(), notes: z.string().min(1) });
  const needsCount = z.object({ title: z.string(), count: z.number().min(5) });
  test.each<[string, EditProps]>([
    ["on hidden fields", { schema: needsNotes }],
    ["outside the `fields` scope", { schema: needsCount, fields: ["title"] }],
  ])("onChange's valid ignores schema issues %s", (_case, props) => {
    const { seen } = mountControlled({ initial: order, ...props });
    expect(screen.queryByTestId("field-notes")).toBeNull();
    expect(seen.at(-1)?.valid).toBe(true);
  });

  // A prefilled `initial` can only derive a dependent field on mount if the controls are
  // already handed out when onChange fires for the first time. setValues' no-op guard ends the
  // chain once patch() computes the same value again.
  test("a host deriving a field in onChange works from the mount on and settles", () => {
    const held: { controls?: RenderEditControls<TestValues> } = {};
    const controlsAtCall: boolean[] = [];
    mount({
      initial: order,
      onControlsReady: (controls) => {
        held.controls = controls;
      },
      onChange: ({ values }) => {
        controlsAtCall.push(held.controls !== undefined);
        held.controls?.patch({ count: values.title?.length });
      },
    });
    expect(controlsAtCall[0]).toBe(true);
    expect(held.controls?.getValues().count).toBe("Order".length);

    const callsOnMount = controlsAtCall.length;
    typeInto("title", "Acme");
    expect(controlsAtCall.length - callsOnMount).toBeGreaterThan(1);
    expect(controlsAtCall.length).toBeLessThan(10);
    expect(held.controls?.getValues().count).toBe("Acme".length);
  });

  // The effect's deps once excluded onControlsReady, so a later handler never got delivered to.
  test("onControlsReady delivers to a handler supplied after mount", async () => {
    render(
      <DispatcherProvider dispatcher={createMockDispatcher()}>
        <LateControlsHost />
      </DispatcherProvider>,
    );
    expect(screen.getByTestId("received").textContent).toBe("no");
    await press("make-ready");
    expect(screen.getByTestId("received").textContent).toBe("yes");
  });

  test("controls.patch sets values from outside without losing edits in other fields", () => {
    const { controls } = mountControlled();
    typeInto("title", "User-typed");
    act(() => controls().patch({ count: 42 }));

    expect(controls().getValues()).toMatchObject({ count: 42, title: "User-typed" });
    expect(fieldInput("title").value).toBe("User-typed");
  });

  test("controls.validate() reports errors on the field, no summary banner, no write", () => {
    const { controls, sent } = mountControlled({ schema: titleSchema });
    // Mount alone never validates.
    expect(screen.queryByTestId("field-title-errors")).toBeNull();

    let isValid = true;
    act(() => {
      isValid = controls().validate();
    });
    expect(isValid).toBe(false);
    expect(sent).toEqual([]);
    expect(screen.queryByTestId("render-edit-form-error")).toBeNull();
    screen.getByTestId("field-title-errors");
  });

  // An inline `schema={z.object(...)}` has unstable identity; an effect depending on it would
  // refire on every parent re-render and loop.
  test("a parent re-rendering with a fresh schema object on every onChange does not loop", () => {
    let calls = 0;
    render(
      <DispatcherProvider dispatcher={createMockDispatcher()}>
        <FreshSchemaParent onChange={() => ++calls} />
      </DispatcherProvider>,
    );
    expect(calls).toBeGreaterThanOrEqual(1);
    expect(calls).toBeLessThan(5);
  });
});

describe("RenderEdit with a host-driven save", () => {
  const acme = { title: "Acme", count: 1, isUrgent: false };
  const saved = { validationBlocked: false, isSuccess: true, data: { id: "42" } } as const;

  /** customSubmit stays in flight until `finish` is called. */
  function mountHost(props: EditProps = {}) {
    let finish: () => void = () => {};
    const customSubmit = mock(
      (_snapshot: FormSnapshot<TestValues>) =>
        new Promise<SubmitResult<unknown>>((resolve) => {
          finish = () => resolve(saved);
        }),
    );
    const host = mountControlled({ initial: acme, customSubmit, ...props });
    return { ...host, customSubmit, finish: () => act(async () => finish()) };
  }

  test("hideActions renders the fields but drops RenderEdit's own action bar", () => {
    mountHost({ hideActions: true });
    expect(fieldInput("title")).not.toBeNull();
    expect(screen.queryByTestId("render-edit-submit")).toBeNull();
  });

  test("controls.submit() writes an unchanged form once and reports it as submitting", async () => {
    const onSubmit = mock<NonNullable<EditProps["onSubmit"]>>();
    const { controls, seen, customSubmit, finish } = mountHost({ onSubmit });
    // Unlike the built-in button, which stays disabled while unchanged, controls.submit()
    // has no such guard and must still write.
    expect(submitButton().disabled).toBe(true);
    expect(seen.at(-1)?.submitting).toBe(false);

    act(() => {
      void controls().submit();
      void controls().submit();
    });
    expect(seen.at(-1)?.submitting).toBe(true);
    await finish();

    expect(seen.at(-1)?.submitting).toBe(false);
    expect(customSubmit).toHaveBeenCalledTimes(1);
    expect(customSubmit.mock.calls[0]?.[0].values).toEqual(acme);
    expect(onSubmit.mock.calls).toEqual([[saved, acme]]);
  });

  test("a validation-blocked save never emits submitting: true", () => {
    const initial = { ...acme, title: "" };
    const { controls, seen, customSubmit } = mountHost({ initial, schema: titleSchema });
    act(() => {
      void controls().submit();
    });
    expect(seen.some((state) => state.submitting)).toBe(false);
    expect(customSubmit).not.toHaveBeenCalled();
  });
});

// The VIN-decode shape: an extension section patches values at runtime, and FieldConditions
// (visible/readOnly/required) have to react to those just like to keystrokes.
const patches = {
  "decode-hit": { decodeStatus: "hit", trim: "Sport" },
  "decode-miss": { decodeStatus: "miss" },
  "decode-clear": { decodeStatus: undefined, trim: undefined },
};
const VinDecodeSection = ({ values, patch }: ExtensionSectionProps) => (
  <>
    <span data-testid="decode-status">{String(values?.["decodeStatus"])}</span>
    {Object.entries(patches).map(([id, partial]) => (
      <button key={id} type="button" data-testid={id} onClick={() => patch?.(partial)} />
    ))}
  </>
);

describe("RenderEdit FieldConditions react to an extension's patch()", () => {
  const hit = { field: "decodeStatus", eq: "hit" };
  function mountVehicle(schema?: z.ZodType) {
    const vin = { field: "vin", readOnly: hit };
    const trim = { field: "trim", visible: hit, required: hit };
    const sections = [
      section("Basics", "title", vin, trim),
      extensionSection("VIN Decode", "VinDecodeSection"),
    ];
    return mount(
      {
        screen: editScreen({ sections }),
        entity: entityWith({
          title: { type: "text", required: true },
          vin: { type: "text" },
          trim: { type: "text" },
        }),
        initial: { title: "Listing", vin: "" },
        ...(schema !== undefined && { schema }),
      },
      { extensions: { VinDecodeSection } },
    );
  }
  const expectUndecoded = () => {
    expect(screen.queryByTestId("field-trim")).toBeNull();
    expect(fieldInput("vin").disabled).toBe(false);
  };
  const expectDecoded = () => {
    expect(fieldInput("trim").value).toBe("Sport");
    expect(fieldInput("trim").getAttribute("aria-required")).toBe("true");
    expect(fieldInput("vin").disabled).toBe(true);
  };
  const decodeStatus = () => screen.getByTestId("decode-status").textContent;

  test("a hit shows and requires the gated field and locks the source; clearing undoes it", async () => {
    mountVehicle();
    expectUndecoded();

    await press("decode-hit");
    expect(decodeStatus()).toBe("hit");
    expectDecoded();

    await press("decode-clear");
    expect(decodeStatus()).toBe("undefined");
    expectUndecoded();
  });

  test("a patch() without a matching condition value leaves the gated fields alone", async () => {
    mountVehicle();
    await press("decode-miss");
    // Proves the patch landed, so this is no false pass from a patch that never re-rendered.
    expect(decodeStatus()).toBe("miss");
    expectUndecoded();
  });

  // The patched values must reach the validation record, not only the rendered asterisk. The
  // inline schema mirrors buildFormSchema's conditional-required shape (form-schema.ts).
  test("clearing trim after a hit blocks submit: the condition is enforced", async () => {
    const schema = z
      .looseObject({ decodeStatus: z.string().optional(), trim: z.string().optional() })
      .refine((values) => values.decodeStatus !== "hit" || Boolean(values.trim), {
        path: ["trim"],
        message: '"trim" is required.',
      });
    const { sent } = mountVehicle(schema);
    await press("decode-hit");
    expectDecoded();
    typeInto("trim", "");
    await submitForm();

    expect(sent).toEqual([]);
    screen.getByTestId("field-trim-errors");
  });
});
