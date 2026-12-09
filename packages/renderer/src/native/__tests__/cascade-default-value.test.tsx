import { afterEach, describe, expect, test } from "bun:test";
import type { ConfigCascadeLevel } from "@cosmicdrift/kumiko-framework/engine";
import type { ConfigEditScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import { type Dispatcher, fieldOptionLabelKey } from "../../headless/index.ts";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  type FeatureSchema,
  KumikoScreen,
  kumikoDefaultTranslations,
  LocaleProvider,
  PrimitivesProvider,
} from "../../index.ts";
import {
  cleanup,
  createMockDispatcher,
  render,
  screen,
  waitFor,
} from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { createNativePrimitives } = await import("../primitives.tsx");

afterEach(cleanup);

const OPTION_KEY = fieldOptionLabelKey("demo", "__config-edit__", "currency", "eur");

const settingsScreen: ConfigEditScreenDefinition = {
  id: "settings",
  type: "configEdit",
  scope: "tenant",
  configKeys: {
    siteName: "demo:config:site-name",
    maxUploadMb: "demo:config:max-upload-mb",
    currency: "demo:config:currency",
    notify: "demo:config:notify",
    priceLimit: "demo:config:price-limit",
  },
  fields: {
    siteName: { type: "text" },
    maxUploadMb: { type: "number" },
    currency: { type: "select", options: ["eur", "usd"] },
    notify: { type: "boolean" },
    priceLimit: { type: "money" },
    // @cast-boundary inline schema-author shape, FieldDefinition union too narrow
  } as ConfigEditScreenDefinition["fields"],
  layout: {
    sections: [
      {
        title: "Basics",
        fields: ["siteName", "maxUploadMb", "currency", "notify", "priceLimit"],
      },
    ],
  },
  fieldLabels: {
    siteName: "Site name",
    maxUploadMb: "Upload limit",
    currency: "Currency",
    notify: "Notify",
    priceLimit: "Price limit",
  },
};

const schema: FeatureSchema = { featureName: "demo", entities: {}, screens: [settingsScreen] };

type Stored = string | number | boolean;

// Every key inherits the default unless it has an own tenant value.
function dispatcherOf(
  defaults: Readonly<Record<string, Stored>>,
  own: Readonly<Record<string, Stored>> = {},
): Dispatcher {
  const levelsOf = (key: string, fallback: Stored): ConfigCascadeLevel[] => {
    const ownValue = own[key];
    const hasOwn = ownValue !== undefined;
    return [
      {
        label: "tenant-row",
        source: "tenant-row",
        value: ownValue,
        isActive: hasOwn,
        hasValue: hasOwn,
      },
      { label: "default", source: "default", value: fallback, isActive: !hasOwn, hasValue: true },
    ];
  };
  return createMockDispatcher({
    query: async (qn: string) => {
      const keys = Object.keys(defaults);
      if (qn === "config:query:cascade") {
        return {
          isSuccess: true,
          data: Object.fromEntries(
            keys.map((key) => {
              const fallback = defaults[key] as Stored;
              const value = own[key] ?? fallback;
              const source = own[key] === undefined ? "default" : "tenant-row";
              return [key, { value, source, levels: levelsOf(key, fallback) }];
            }),
          ),
        };
      }
      return {
        isSuccess: true,
        data: Object.fromEntries(
          keys.map((key) => {
            const source = own[key] === undefined ? "default" : "tenant-row";
            return [key, { value: own[key] ?? defaults[key], scope: "tenant", source }];
          }),
        ),
      };
    },
  });
}

const DEFAULTS = {
  "demo:config:site-name": "Acme",
  "demo:config:max-upload-mb": 25,
  "demo:config:currency": "eur",
  "demo:config:notify": true,
  "demo:config:price-limit": 125000,
} as const;

function Screen({ dispatcher }: { readonly dispatcher: Dispatcher }): ReactNode {
  return (
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[kumikoDefaultTranslations, { en: { [OPTION_KEY]: "Euro" } }]}
    >
      <PrimitivesProvider value={createNativePrimitives()}>
        <DispatcherProvider dispatcher={dispatcher}>
          <KumikoScreen schema={schema} qn="demo:screen:settings" />
        </DispatcherProvider>
      </PrimitivesProvider>
    </LocaleProvider>
  );
}

describe("inherited config value in the settings screen", () => {
  test("each kind of field keeps its prefilled value and names the default under it", async () => {
    render(<Screen dispatcher={dispatcherOf(DEFAULTS)} />);

    await waitFor(() => screen.getByText("Default: Acme"));
    expect(screen.getByRole("textbox", { name: "Site name" }).getAttribute("value")).toBe("Acme");
    screen.getByText("Default: 25");
    screen.getByText("Default: Euro");
    screen.getByText("Default: On");
    screen.getByText("Default: €1,250.00");
    expect(screen.getByRole("switch", { name: "Notify" })).toHaveProperty("checked", true);
    expect(screen.queryByText("Uses the default")).toBeNull();
  });

  test("a switch that inherits off says Off", async () => {
    render(<Screen dispatcher={dispatcherOf({ ...DEFAULTS, "demo:config:notify": false })} />);

    await waitFor(() => screen.getByText("Default: Off"));
  });

  test("an own value shows its own note and no default line", async () => {
    render(
      <Screen
        dispatcher={dispatcherOf(DEFAULTS, {
          "demo:config:site-name": "Globex",
          "demo:config:max-upload-mb": 50,
        })}
      />,
    );

    await waitFor(() => screen.getByText("Default: Euro"));
    expect(screen.queryByText("Default: Acme")).toBeNull();
    expect(screen.queryByText("Default: 25")).toBeNull();
    expect(screen.getAllByTestId("config-cascade-origin").map((node) => node.textContent)).toEqual([
      "Set for this tenant. Default is Acme.",
      "Set for this tenant. Default is 25.",
    ]);
  });
});
