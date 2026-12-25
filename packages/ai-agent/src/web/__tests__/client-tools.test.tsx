// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { describe, expect, mock, test } from "bun:test";
import { createTextField } from "@cosmicdrift/kumiko-framework/engine";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  type FeatureSchema,
  KumikoScreen,
  LocaleProvider,
  type NavApi,
  NavProvider,
  type NavTarget,
  PrimitivesProvider,
} from "@cosmicdrift/kumiko-renderer";
import type { Dispatcher, DispatcherStatus } from "@cosmicdrift/kumiko-renderer/headless";
import { createStore } from "@cosmicdrift/kumiko-renderer/headless";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { act, render } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { useAgentClientTools } from "../client-tools.ts";

const unitEntity: EntityDefinition = {
  name: "unit",
  fields: {
    name: createTextField({
      maxLength: 200,
      required: false,
      searchable: false,
      sortable: false,
      personal: false,
      reason: "is_business_data",
    }),
    ownerEmail: createTextField({
      maxLength: 200,
      required: false,
      personal: "tenant",
      find: "none",
    }),
    accessCode: createTextField({
      maxLength: 200,
      required: false,
      searchable: false,
      sensitive: true,
      personal: false,
      reason: "technical_reference",
    }),
  },
};

const unitEditScreen: EntityEditScreenDefinition = {
  id: "unit-edit",
  type: "entityEdit",
  entity: "unit",
  layout: { sections: [{ columns: 1, fields: ["name", "ownerEmail", "accessCode"] }] },
};

const HOUSING_SCHEMA: FeatureSchema = {
  featureName: "housing",
  entities: { unit: unitEntity },
  screens: [unitEditScreen],
} as FeatureSchema;

function stubDispatcher(): Dispatcher {
  const statusStore = createStore<DispatcherStatus>("online");
  return {
    write: async () => ({ isSuccess: true, data: {} }),
    query: async () => ({ isSuccess: true, data: {} }),
    batch: async () => ({ isSuccess: true, results: [] }),
    statusStore,
    async *stream() {},
    pendingWrites: () => [],
    pendingFiles: () => [],
  } as unknown as Dispatcher;
}

type OpenFormValues = Readonly<Record<string, string>>;

function Opener({
  openFormValues,
  exposeOpenForm,
}: {
  readonly openFormValues: OpenFormValues;
  readonly exposeOpenForm: (openForm: () => void) => void;
}): ReactNode {
  const { openForm } = useAgentClientTools();
  exposeOpenForm(() => openForm("unit-edit", openFormValues));
  return null;
}

function OpenFormApp({
  openFormValues,
  exposeOpenForm,
  setSearchParams,
}: {
  readonly openFormValues: OpenFormValues;
  readonly exposeOpenForm: (openForm: () => void) => void;
  readonly setSearchParams: NavApi["setSearchParams"];
}): ReactNode {
  const [screenId, setScreenId] = useState("home");
  const nav: NavApi = {
    route: { screenId },
    navigate: (target: NavTarget) => {
      if ("screenId" in target) setScreenId(target.screenId);
    },
    replace: () => {},
    hrefFor: () => "",
    searchParams: {},
    setSearchParams,
  };
  return (
    <LocaleProvider resolver={createStaticLocaleResolver({ locale: "de-DE" })}>
      <DispatcherProvider dispatcher={stubDispatcher()}>
        <NavProvider value={nav}>
          <PrimitivesProvider value={defaultPrimitives}>
            {screenId === "unit-edit" ? (
              <KumikoScreen schema={HOUSING_SCHEMA} qn="housing:screen:unit-edit" />
            ) : (
              <Opener openFormValues={openFormValues} exposeOpenForm={exposeOpenForm} />
            )}
          </PrimitivesProvider>
        </NavProvider>
      </DispatcherProvider>
    </LocaleProvider>
  );
}

function renderAgentOpenFormApp(openFormValues: OpenFormValues): {
  readonly clickOpenForm: () => void;
  readonly container: HTMLElement;
  readonly setSearchParams: ReturnType<typeof mock>;
} {
  const setSearchParams = mock();
  let clickOpenForm: () => void = () => {
    throw new Error("opener not mounted");
  };

  const { container } = render(
    <OpenFormApp
      openFormValues={openFormValues}
      exposeOpenForm={(openForm) => {
        clickOpenForm = openForm;
      }}
      setSearchParams={setSearchParams}
    />,
  );
  return { clickOpenForm: () => clickOpenForm(), container, setSearchParams };
}

function inputValue(container: HTMLElement, name: string): string | undefined {
  return container.querySelector<HTMLInputElement>(`input[name="${name}"]`)?.value;
}

describe("useAgentClientTools — openForm", () => {
  test("hands the values to the opened form in memory and writes nothing to the URL", () => {
    const { clickOpenForm, container, setSearchParams } = renderAgentOpenFormApp({
      name: "Erdgeschoss",
      ownerEmail: "owner@example.com",
    });

    act(() => clickOpenForm());

    expect(inputValue(container, "name")).toBe("Erdgeschoss");
    expect(inputValue(container, "ownerEmail")).toBe("owner@example.com");
    expect(setSearchParams).not.toHaveBeenCalled();
  });

  test("a sensitive field stays empty even when the agent proposes a value", () => {
    const { clickOpenForm, container } = renderAgentOpenFormApp({
      name: "Erdgeschoss",
      accessCode: "1234",
    });

    act(() => clickOpenForm());

    expect(inputValue(container, "name")).toBe("Erdgeschoss");
    expect(inputValue(container, "accessCode")).toBe("");
  });
});
