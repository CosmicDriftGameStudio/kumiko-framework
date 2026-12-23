// Regression coverage: `EntityEditScreenDefinition.
// description` / `ActionFormScreenDefinition.description` existed in the type
// but was never rendered anywhere — used only as agent/API metadata
// (packages/framework/src/api/server.ts). RenderEdit now renders it as the
// form's subtitle, same visual slot section.description already fills for a
// section (render-edit.tsx's `Section`), falling back to it only when no
// `screen:<id>.subtitle` i18n override is set. `description` is run through
// translate(): an i18n key (the established convention, e.g.
// user-data-rights/feature.ts) resolves to its translation, plain prose
// passes through unchanged (review finding on this PR).

import { describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import {
  createStaticLocaleResolver,
  LocaleProvider,
  type TranslationsByLocale,
} from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import { type FormProps, PrimitivesProvider } from "../../primitives.tsx";
import { createStubPrimitives } from "../../testing.ts";
import { RenderEdit } from "../render-edit.tsx";

const passChildren = ({ children }: { readonly children?: ReactNode }): ReactNode => children;

const entity: EntityDefinition = {
  name: "describedItem",
  fields: {
    name: {
      type: "text",
      allowPlaintext: "test fixture value, not personal data",
      maxLength: 200,
      required: false,
      searchable: false,
      sortable: false,
    },
  },
};

type Case = {
  readonly description?: string;
  readonly translations?: Record<string, string>;
  readonly tabs?: true;
  readonly entityId?: string;
};

function renderedForm({ description, translations, tabs, entityId }: Case): FormProps | undefined {
  const screen: EntityEditScreenDefinition = {
    id: "widget-edit",
    type: "entityEdit",
    entity: "widget",
    ...(description !== undefined && { description }),
    layout: { ...(tabs && { mode: "tabs" }), sections: [{ title: "Basics", fields: ["name"] }] },
  };
  let captured: FormProps | undefined;
  const capturingForm = (props: FormProps): ReactNode => {
    captured = props;
    return props.children;
  };
  const primitives = createStubPrimitives({
    Form: capturingForm,
    Field: passChildren,
    Section: passChildren,
    Card: passChildren,
    Grid: passChildren,
    GridCell: passChildren,
    Text: passChildren,
  });
  const appBundles: TranslationsByLocale[] = translations ? [{ "en-US": translations }] : [];
  render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en-US" })}
      fallbackBundles={[...appBundles, kumikoDefaultTranslations]}
    >
      <PrimitivesProvider value={primitives}>
        <RenderEdit
          screen={screen}
          entity={entity}
          featureName="widgets"
          initial={{ name: "" }}
          {...(tabs && { hideSectionTitles: true })}
          {...(entityId !== undefined && { entityId })}
        />
      </PrimitivesProvider>
    </LocaleProvider>,
  );
  return captured;
}

describe("RenderEdit screen.description as form subtitle", () => {
  test.each<[string, Case, string]>([
    [
      "a screen with description renders it as the form's subtitle",
      { description: "Edit the widget's basic details." },
      "Edit the widget's basic details.",
    ],
    [
      "a description that is a known i18n key renders translated, not as the raw key",
      {
        description: "widgets:widget-edit.explainer",
        translations: { "widgets:widget-edit.explainer": "Every field here is optional." },
      },
      "Every field here is optional.",
    ],
    [
      "tabs mode keeps an explicit subtitle override that differs from the description",
      {
        description: "Plain description.",
        translations: { "screen:widget-edit.subtitle": "Explicit subtitle." },
        tabs: true,
      },
      "Explicit subtitle.",
    ],
  ])("%s", (_name, input, subtitle) => {
    expect(renderedForm(input)?.subtitle).toBe(subtitle);
  });

  test.each<[string, Case]>([
    ["a screen without description renders no subtitle prop at all (no empty placeholder)", {}],
    [
      "tabs mode suppresses a description whose key matches the subtitle probe",
      {
        description: "screen:widget-edit.subtitle",
        translations: { "screen:widget-edit.subtitle": "Widget details." },
        tabs: true,
      },
    ],
    [
      "tabs mode drops a description whose key is unrelated to the subtitle probe",
      {
        description: "screen:widget-edit.description",
        translations: { "screen:widget-edit.description": "Widget details." },
        tabs: true,
      },
    ],
  ])("%s", (_name, input) => {
    const form = renderedForm(input);
    expect(form).toBeDefined();
    expect(form && "subtitle" in form).toBe(false);
  });

  test("tabs mode keeps a mode-specific subtitle override without a description", () => {
    const translations = {
      "screen:widget-edit.create.subtitle": "Create subtitle.",
      "screen:widget-edit.edit.subtitle": "Edit subtitle.",
    };
    expect(renderedForm({ translations, tabs: true })?.subtitle).toBe("Create subtitle.");
    const edit = renderedForm({ translations, tabs: true, entityId: "widget-1" });
    expect(edit?.subtitle).toBe("Edit subtitle.");
  });
});
