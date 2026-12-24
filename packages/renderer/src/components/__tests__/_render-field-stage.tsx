// RenderField on recording primitives for the render-field*.test.tsx files: a test names the field
// and reads the props that reached the primitives. How those look is tested in web/ and native/.

import type { EntityDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { render } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import {
  computeEditViewModel,
  type Dispatcher,
  type EditFieldViewModel,
} from "../../headless/index.ts";
import {
  createStaticLocaleResolver,
  LocaleProvider,
  type TranslationsByLocale,
} from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import {
  type BannerProps,
  type ButtonProps,
  type CorePrimitives,
  type EmbeddedListInputProps,
  type FieldProps,
  type GridProps,
  type InputProps,
  type JsonViewProps,
  type LinkProps,
  PrimitivesProvider,
  type TextProps,
} from "../../primitives.tsx";
import { createMockDispatcher, createStubPrimitives } from "../../testing.ts";
import { RenderField, type RenderFieldProps } from "../render-field.tsx";

export type InputOf<Kind extends InputProps["kind"]> = Extract<InputProps, { readonly kind: Kind }>;

export const isInputOf = <Kind extends InputProps["kind"]>(
  input: InputProps | undefined,
  kind: Kind,
): input is InputOf<Kind> => input?.kind === kind;

export type FieldOverrides = Partial<EditFieldViewModel>;

/** An editable, empty text field `title`. */
export const viewField = (overrides: FieldOverrides = {}): EditFieldViewModel => ({
  field: "title",
  label: "Title",
  type: "text",
  value: "",
  visible: true,
  readOnly: false,
  required: false,
  ...overrides,
});

/** The view model a form derives for one field of `entity` from the values of the record. */
export function fieldOf(
  entity: EntityDefinition,
  name: string,
  values: Readonly<Record<string, unknown>>,
): EditFieldViewModel {
  const { sections } = computeEditViewModel({
    screen: {
      id: "record-edit",
      type: "entityEdit",
      entity: "record",
      layout: { sections: [{ fields: Object.keys(entity.fields) }] },
    },
    entity,
    values,
    translate: (key) => key,
    featureName: "shop",
  });
  const fields = sections[0]?.kind === "fields" ? sections[0].fields : [];
  const field = fields.find((candidate) => candidate.field === name);
  if (field === undefined) throw new Error(`expected a ${name} field`);
  return field;
}

function recording<Props>(seen: Props[], draw: (props: Props) => ReactNode): ComponentType<Props> {
  return (props) => {
    seen.push(props);
    return draw(props);
  };
}

const children = (props: { readonly children?: ReactNode }): ReactNode => props.children;
const nothing = (): ReactNode => null;

export type FieldSetup = Partial<Omit<RenderFieldProps, "field">> & {
  readonly locale?: string;
  readonly translations?: TranslationsByLocale;
  readonly dispatcher?: Dispatcher;
  readonly primitives?: Partial<CorePrimitives>;
  /** Providers around the field, inside all others. */
  readonly frame?: (view: ReactNode) => ReactNode;
};

/** Mounts the field and records what it reports and which props its primitives receive. */
export function showField(field: EditFieldViewModel, setup: FieldSetup = {}) {
  const inputs: InputProps[] = [];
  const texts: TextProps[] = [];
  const links: LinkProps[] = [];
  const banners: BannerProps[] = [];
  const buttons: ButtonProps[] = [];
  const grids: GridProps[] = [];
  const jsonViews: JsonViewProps[] = [];
  const embeddedLists: EmbeddedListInputProps[] = [];
  const labels: FieldProps[] = [];
  const changes: unknown[] = [];
  const primitives = createStubPrimitives({
    Input: recording(inputs, nothing),
    Text: recording(texts, ({ testId, variant, children }) => (
      <span data-testid={testId} data-variant={variant}>
        {children}
      </span>
    )),
    Link: recording(links, nothing),
    Banner: recording(banners, children),
    Button: recording(buttons, nothing),
    Grid: recording(grids, children),
    GridCell: children,
    JsonView: recording(jsonViews, nothing),
    EmbeddedListInput: recording(embeddedLists, nothing),
    Field: recording(labels, children),
    ...setup.primitives,
  });
  const tree = (shown: EditFieldViewModel, props: FieldSetup): ReactNode => {
    const { locale = "en-US", translations, dispatcher, primitives: _, ...rest } = props;
    const { frame = (view) => view, ...fieldProps } = rest;
    return (
      <LocaleProvider
        resolver={createStaticLocaleResolver({ locale })}
        fallbackBundles={[translations ?? {}, kumikoDefaultTranslations]}
      >
        <DispatcherProvider dispatcher={dispatcher ?? createMockDispatcher()}>
          <PrimitivesProvider value={primitives}>
            {frame(
              <RenderField
                field={shown}
                onChange={(value) => changes.push(value)}
                {...fieldProps}
              />,
            )}
          </PrimitivesProvider>
        </DispatcherProvider>
      </LocaleProvider>
    );
  };
  const view = render(tree(field, setup));
  return {
    ...view,
    changes,
    inputs,
    links,
    banners,
    buttons,
    grids,
    jsonViews,
    texts,
    embeddedLists,
    issues: () => labels.at(-1)?.issues ?? [],
    input: () => inputs.at(-1),
    /** The current input, which must be of this kind. */
    inputOf: <Kind extends InputProps["kind"]>(kind: Kind): InputOf<Kind> => {
      const input = inputs.at(-1);
      if (!isInputOf(input, kind)) throw new Error(`expected ${kind}, got ${input?.kind}`);
      return input;
    },
    update: (next: EditFieldViewModel, props: FieldSetup = setup) =>
      view.rerender(tree(next, props)),
  };
}
