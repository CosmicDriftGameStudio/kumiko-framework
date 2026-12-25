// Stage for the actionForm tests: form `form` of feature `demo` with recorded submits.
import type { ActionFormScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { FeatureSchema } from "../../index.ts";
import { requestLeave } from "../../leave-guard.ts";
import {
  type Answer,
  click,
  type MountScreenOptions,
  mountScreen,
  screen,
  typeInto,
} from "./test-utils.tsx";

export type FormSpec = Partial<Omit<ActionFormScreenDefinition, "id" | "type">> &
  Pick<ActionFormScreenDefinition, "fields">;

export type FormSetup = Omit<MountScreenOptions, "data" | "nav" | "server" | "feature"> & {
  /** Search params of the URL. */
  readonly params?: Readonly<Record<string, string>>;
  /** Answer of `load`, the query `demo:query:record`. */
  readonly record?: Answer;
  /** Data the handler returns, `rejected` lets it refuse; a promise holds the write open. */
  readonly result?: unknown;
  readonly texts?: Readonly<Record<string, string>>;
  /** Further screens of the feature, as link targets. */
  readonly screens?: FeatureSchema["screens"];
};

export const load = { query: "demo:query:record" };
export const failure = (message: string, i18nKey = "errors.internal") =>
  ({
    isSuccess: false,
    error: { code: "handler_failed", httpStatus: 500, i18nKey, message },
  }) as const;
export const rejected = failure("Handler said no");

/** Without its own layout the form shows every field in one section. */
export function showForm(form: FormSpec, setup: FormSetup = {}) {
  const { params = {}, record, result = {}, texts, screens = [], answers, ...rest } = setup;
  const opened: unknown[][] = [];
  const view = mountScreen(
    {
      handler: "demo:write:submit",
      layout: { sections: [{ fields: Object.keys(form.fields) }] },
      ...form,
      id: "form",
      type: "actionForm",
    },
    {
      ...(texts && { translate: (key) => texts[key] ?? key }),
      ...rest,
      answers: { ...(record !== undefined && { [load.query]: record }), ...answers },
      nav: {
        searchParams: params,
        // Like the real nav, a navigation asks first while a form holds unsaved input.
        navigate: (...target) => requestLeave(() => opened.push(target)),
        hrefFor: (target) => JSON.stringify(target),
      },
      server: {
        write: async () => {
          const data = await result;
          return data === rejected ? rejected : { isSuccess: true, data };
        },
      },
      feature: { featureName: "demo", screens },
    },
  );
  /** Payloads of the submits, in order. */
  const sent = () => view.dispatcher.sent.map((write) => write.payload);
  /** `opened` holds the arguments of every navigation. */
  return { ...view, sent, opened };
}

export const submitButton = () => screen.getByTestId<HTMLButtonElement>("render-edit-submit");
export const submit = () => click(submitButton());
export async function submitWith(field: string, value: string): Promise<void> {
  typeInto(field, value);
  await submit();
}
