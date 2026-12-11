import type { FieldCondition } from "./field-state-conditions.ts";
import type { FieldAccess, PiiAndFieldState, SortNulls } from "./fields.ts";
import type { IconKey } from "./nav-icon.ts";

export const SELECT_OPTION_TONES = ["ok", "warn", "bad", "critical", "accent", "neutral"] as const;

export type SelectOptionTone = (typeof SELECT_OPTION_TONES)[number];

/** One `optionsQueryPayload` entry: a literal, or `{ field }` = the current value of
 *  a sibling field of the same form (config keys: another key of the owner feature). */
export type OptionsQueryPayloadValue = string | number | boolean | { readonly field: string };

export type OptionsQueryPayload = Readonly<Record<string, OptionsQueryPayloadValue>>;

export function isOptionsQueryFieldRef(
  value: OptionsQueryPayloadValue,
): value is { readonly field: string } {
  return typeof value === "object" && value !== null;
}

export function optionsQueryFieldRefs(payload: OptionsQueryPayload | undefined): string[] {
  return Object.values(payload ?? {})
    .filter(isOptionsQueryFieldRef)
    .map((ref) => ref.field);
}

/** Options of a select field that are only available while `when` holds for the row values. */
export type SelectConditionalOptions<TOption extends string = string> = {
  readonly options: readonly TOption[];
  readonly when: Exclude<FieldCondition, boolean>;
};

export type SelectFieldDef<TOptions extends readonly string[] = readonly string[]> = {
  readonly type: "select";
  readonly description?: string;
  readonly options: TOptions;
  readonly required?: boolean;
  readonly sortable?: boolean;
  readonly sortNulls?: SortNulls;
  readonly filterable?: boolean;
  readonly sensitive?: boolean;
  readonly default?: TOptions[number];
  readonly access?: FieldAccess;
  /** Renderer metadata: `"radio"` always renders the option set as a visible
   *  radio group, `"dropdown"` always renders the combobox. Omitted = the
   *  renderer's own heuristic picks (radio group for a few short labels,
   *  dropdown otherwise). A `"radio"` group with many or long labels wraps —
   *  the author owns that trade-off, the renderer does not override it. */
  readonly display?: "radio" | "dropdown";
  /** `"card"` draws bordered option cards (label, description, `aside`); needs `display: "radio"`. */
  readonly radioVariant?: "list" | "card";
  /** Status tone per option (toned badge in lists and detail bands); unlisted options keep the value heuristic. */
  readonly optionTones?: { readonly [K in TOptions[number]]?: SelectOptionTone };
  /** Muted second line per option, as translation keys; the translated text shows under the label of a radio card or list row. Unlisted options show no description. */
  readonly optionDescriptions?: { readonly [K in TOptions[number]]?: string };
  /** Icon per option, drawn beside the status by native shells only; the web ignores it. Unlisted options show no icon. */
  readonly optionIcons?: { readonly [K in TOptions[number]]?: IconKey };
  /** Loads the options from this query (QN), labels shown verbatim: `{ rows: { value, label,
   *  description?, group?, default?, disabled?, hint?, aside? }[] }`; description is a muted second line (`hint` replaces it), group a heading, `aside` the right-aligned text of a card (needs `radioVariant: "card"`); a `disabled` row is not choosable, the write handler must reject it.
   *  actionForm only: the first `default: true` row seeds an empty field like a prefill (not a
   *  change); set `submitPrefilled` to submit it unchanged. `options` must be empty when set.
   *  Only valid on configEdit/actionForm screen fields and config keys, not entity fields. */
  readonly optionsQuery?: string;
  /** Payload sent with every `optionsQuery` call. `{ field }` entries re-load the
   *  options when that sibling field changes. */
  readonly optionsQueryPayload?: OptionsQueryPayload;
  /** Marks static options as unavailable per tenant (e.g. by tier). Contract:
   *  `{ rows: { value: string; disabled?: boolean; hint?: string }[] }`. The renderer
   *  loads it (with `optionsQueryPayload` resolved like for `optionsQuery`, `{}` when
   *  absent) and merges it onto `options`: `disabled` disables the option, `hint` becomes
   *  its description. The currently stored value always stays enabled; unknown values
   *  are ignored. Static `options` stay authoritative, and the write path must enforce
   *  the same rule (see `withTierOptionGate`), the renderer only mirrors it. */
  readonly optionsAvailabilityQuery?: string;
  /** Options that are only available while `when` holds for the row values; options
   *  in no rule are always available. The write path enforces it, the renderer only
   *  filters. Only valid on entity fields. */
  readonly conditionalOptions?: readonly SelectConditionalOptions<TOptions[number]>[];
} & PiiAndFieldState;
