// Stage for the configEdit tests: screen `settings` of feature `demo` with recorded saves.
import type { ConfigEditScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { BatchResult, Command } from "../../headless/index.ts";
import {
  type Answer,
  click,
  inputOf,
  type MountScreenOptions,
  mountScreen,
  screen,
  typeInto,
} from "./test-utils.tsx";

type Values = Readonly<Record<string, unknown>>;

/** The config key of a field: `siteName` is stored as `demo:config:site-name`. */
export const keyOf = (field: string) =>
  `demo:config:${field.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;

export const byKey = (values: Values, entry: (value: unknown) => unknown = (value) => value) =>
  Object.fromEntries(Object.entries(values).map(([field, value]) => [keyOf(field), entry(value)]));

export const level = (source: string, value: unknown, isActive = false) => ({
  source,
  label: source,
  value,
  isActive,
  hasValue: value !== "",
});

export const configScreen = (
  fields: ConfigEditScreenDefinition["fields"],
  extra: Partial<ConfigEditScreenDefinition> = {},
): ConfigEditScreenDefinition => ({
  id: "settings",
  type: "configEdit",
  scope: "tenant",
  configKeys: Object.fromEntries(Object.keys(fields).map((field) => [field, keyOf(field)])),
  fields,
  layout: { sections: [{ title: "Basics", fields: Object.keys(fields) }] },
  ...extra,
});

export type ConfigSetup = Omit<MountScreenOptions, "data" | "server"> & {
  /** Stored values by field name, of the given `source`. */
  readonly stored?: Values;
  readonly source?: string;
  /** Fields with an own value over an inherited one: `{ siteName: ["Acme", "Site"] }`. */
  readonly overridden?: Readonly<Record<string, readonly [own: string, inherited: string]>>;
  readonly batchResult?: BatchResult;
  readonly write?: NonNullable<MountScreenOptions["server"]>["write"];
};

/** Mounts the screen without waiting for its form. */
export function mountConfig(definition: ConfigEditScreenDefinition, setup: ConfigSetup = {}) {
  const { stored = {}, source, overridden = {}, batchResult, write, answers, ...rest } = setup;
  const entry = (from?: string) => (value: unknown) => ({
    value,
    scope: definition.scope,
    ...(from !== undefined && { source: from }),
  });
  const own = Object.fromEntries(
    Object.entries(overridden).map(([field, [value]]) => [field, value]),
  );
  const values: Answer = { ...byKey(stored, entry(source)), ...byKey(own, entry("tenant-row")) };
  const cascade: Answer = Object.fromEntries(
    Object.entries(overridden).map(([field, [value, inherited]]) => [
      keyOf(field),
      {
        value,
        source: "tenant-row",
        levels: [level("tenant-row", value, true), level("default", inherited)],
      },
    ]),
  );
  const saves: (readonly Command[])[] = [];
  const view = mountScreen(definition, {
    appFeatures: [],
    feature: { featureName: "demo" },
    ...rest,
    data: {},
    answers: { "config:query:values": values, "config:query:cascade": cascade, ...answers },
    server: {
      ...(write && { write }),
      batch: async (commands) => {
        saves.push(commands);
        return batchResult ?? { isSuccess: true, results: [] };
      },
    },
  });
  /** How often a query was asked so far. */
  const asked = (query: string) => view.queries.filter(({ type }) => type === query).length;
  /** `saves` holds the commands of every save, one list per batch. */
  return { ...view, saves, asked };
}
export const openForm = () => screen.findByTestId("render-edit-form");
export async function showConfig(...args: Parameters<typeof mountConfig>) {
  const view = mountConfig(...args);
  await openForm();
  return view;
}

export const saveButton = () => screen.getByTestId<HTMLButtonElement>("render-edit-submit");
export const save = () => click(saveButton());
export async function saveWith(field: string, value: string): Promise<void> {
  typeInto(field, value);
  await save();
}
export const shownIn = (field: string) => inputOf(field).value;

export const setCommand = (field: string, value: unknown, scope = "tenant") => ({
  type: "config:write:set",
  payload: { key: keyOf(field), value, scope },
});
export const resetCommand = (field: string, scope = "tenant") => ({
  type: "config:write:reset",
  payload: { key: keyOf(field), scope },
});
