// An action form (the "new incident" sheet of a list toolbar) has no footer status, yet the Form
// must learn that input is open: a native sheet asks before it drops it.

import { describe, expect, test } from "bun:test";
import type { ActionFormScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { fireEvent, render, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import { type FormProps, type InputProps, PrimitivesProvider } from "../../primitives.tsx";
import { createMockDispatcher, createStubPrimitives } from "../../testing.ts";
import { ActionFormBody } from "../action-form-body.tsx";
import type { FeatureSchema } from "../feature-schema.ts";
import { NavProvider } from "../nav.tsx";

const noop = (): ReactNode => null;
const passChildren = ({ children }: { readonly children?: ReactNode }): ReactNode => children;

const TextInput: ComponentType<InputProps> = (props) =>
  props.kind === "text" ? (
    <input
      data-testid={`input-${props.name}`}
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
    />
  ) : null;

const captured: { form?: FormProps } = {};
const CapturingForm: ComponentType<FormProps> = (props) => {
  captured.form = props;
  return <form>{props.children}</form>;
};

const primitives = createStubPrimitives({
  Button: noop,
  Banner: passChildren,
  Field: passChildren,
  Input: TextInput,
  DataTable: noop,
  Form: CapturingForm,
  Section: passChildren,
  Card: passChildren,
  Grid: passChildren,
  GridCell: passChildren,
  Text: passChildren,
  Heading: noop,
  Dialog: noop,
  Modal: noop,
  Lightbox: noop,
  ConfigSourceBadge: noop,
  ConfigCascadeView: noop,
  Link: noop,
});

const screen: ActionFormScreenDefinition = {
  id: "incident-open",
  type: "actionForm",
  handler: "status:write:open-incident",
  fields: { title: { type: "text" } },
  layout: { sections: [{ columns: 1, fields: ["title"] }] },
};

describe("action form unsaved input", () => {
  test("the form reports unsaved input once a field was typed into, and not before", async () => {
    const schema = { featureName: "status", entities: {}, screens: [screen] } as FeatureSchema;
    const view = render(
      <LocaleProvider
        resolver={createStaticLocaleResolver({ locale: "de-DE" })}
        fallbackBundles={[kumikoDefaultTranslations]}
      >
        <DispatcherProvider
          dispatcher={createMockDispatcher({
            write: async () => ({ isSuccess: true, data: {} }),
            query: async () => ({ isSuccess: true, data: {} }),
            batch: async () => ({ isSuccess: true, results: [] }),
          })}
        >
          <NavProvider
            value={{
              route: { screenId: "status:incident-open" },
              navigate: () => {},
              replace: () => {},
              hrefFor: () => "",
              searchParams: {},
              setSearchParams: () => {},
            }}
          >
            <PrimitivesProvider value={primitives}>
              <ActionFormBody schema={schema} screen={screen} />
            </PrimitivesProvider>
          </NavProvider>
        </DispatcherProvider>
      </LocaleProvider>,
    );
    const input = await waitFor(() => view.getByTestId("input-title"));
    expect(captured.form?.hasUnsavedChanges).toBeUndefined();
    fireEvent.change(input, { target: { value: "Testvorfall" } });
    await waitFor(() => expect(captured.form?.hasUnsavedChanges).toBe(true));
  });
});
