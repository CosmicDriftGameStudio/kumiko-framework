import { SELECT_OPTION_TONES } from "@cosmicdrift/kumiko-types/fields";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { bootRuleError } from "./boot-rule.ts";
import { LIST_ROW_GUIDANCE_RULES } from "./list-row-guidance-rules.ts";
import { screenPlace } from "./place.ts";
import { validateRelativeTimeFormat } from "./relative-time-format.ts";
import { LIST_SCREEN_RULES } from "./screens-lists-rules.ts";
import type { ScreenSite } from "./screens-nav-targets.ts";
import { isSelectOptionTone } from "./select-option-tone.ts";

// Column-level sortable: true only enables relatedList headers. On entityList
// the entity field's flag wins; on projectionList sortable comes from the
// query schema and a column can only opt OUT with sortable: false.
export function rejectInertColumnSortable(
  site: ScreenSite<"entityList" | "projectionList">,
  column: { readonly field: string; readonly sortable?: boolean },
): void {
  const { screenKind: screenType } = site;
  const isInert =
    screenType === "entityList" ? column.sortable !== undefined : column.sortable === true;
  // skip: the sortable flag is meaningful for this screen type
  if (!isInert) return;
  const source =
    screenType === "entityList"
      ? "set sortable: true on the entity field instead"
      : "sorting is derived from the query's Zod schema; only sortable: false is honored";
  throw bootRuleError(LIST_SCREEN_RULES.columnSortableInert, {
    message:
      `${site.where} column "${column.field}" sets sortable — ` +
      `it is ignored here; ${source}. Remove sortable from this column.`,
  });
}

type CheckedColumn = {
  readonly field: string;
  readonly renderer?: unknown;
  readonly linkScreenField?: string;
  readonly linkParamsField?: string;
  readonly edit?: unknown;
};

export function validateColumnRendererForm(
  site: ScreenSite,
  column: CheckedColumn,
  options?: { readonly allowEdit?: true },
): void {
  const { featureName, screenId } = site;
  const screenWhere = screenPlace(featureName, screenId);
  const columnWhere = `${screenWhere} column "${column.field}"`;
  if (column.edit !== undefined && options?.allowEdit !== true) {
    throw bootRuleError(LIST_SCREEN_RULES.columnEditInvalid, {
      message: `${columnWhere} sets edit — an editable cell exists only in a relatedList section. Remove edit.`,
    });
  }
  validateEnumOptionTones(screenWhere, column);
  validateBooleanTones(screenWhere, column);
  validateFormatSpecOptions(screenWhere, column);
  validateRelativeTimeFormat(screenWhere, `column "${column.field}"`, column.renderer);
  if (column.linkParamsField !== undefined && column.linkScreenField === undefined) {
    throw bootRuleError(LIST_ROW_GUIDANCE_RULES.linkParamsWithoutScreenField, {
      message:
        `${columnWhere} sets linkParamsField ` +
        `without linkScreenField — the params belong to the linkScreenField target. ` +
        `Set linkScreenField or remove linkParamsField.`,
    });
  }
  validatePlatformRenderer(columnWhere, column.renderer);
}

// Form check for ListColumn renderers in the PlatformComponent form
// (`{ react: { __component: "Name" } }`). The server does not know the
// client-side columnRenderers map, so it only checks the structure; a key
// omitted on the client only triggers a warning there.
function validatePlatformRenderer(columnWhere: string, renderer: unknown): void {
  // skip: only the PlatformComponent form ({ react: { __component: "..." } })
  // is validated structurally. Function, string-QN and null/undefined
  // renderers are all valid other forms — not a form error.
  if (renderer === null || typeof renderer !== "object") return;
  // @cast-boundary schema-walk — feature-config renderer-shape introspection
  const react = (renderer as { react?: unknown }).react;
  // skip: no react branch → either native-only or not a PlatformComponent —
  // both outside this check.
  if (react === undefined || react === null) return;
  if (typeof react !== "object") {
    throw bootRuleError(LIST_SCREEN_RULES.columnRendererReactNotObject, {
      message:
        `${columnWhere} has a renderer with ` +
        `a non-object \`react\` branch — expected \`{ react: { __component: "Name" } }\`.`,
    });
  }
  // @cast-boundary schema-walk — feature-config react-branch introspection
  const component = (react as { __component?: unknown }).__component;
  // skip: without a __component key this is not the string-key form
  // (e.g. a future direct component ref); not our domain.
  if (component === undefined) return;
  if (typeof component !== "string" || component.length === 0) {
    throw bootRuleError(LIST_SCREEN_RULES.columnRendererComponentInvalid, {
      message:
        `${columnWhere} has a renderer with ` +
        `\`react.__component\` = ${JSON.stringify(
          component,
        )} — expected a non-empty string identifying ` +
        `a client-side columnRenderers entry.`,
    });
  }
}

// A typo'd tone would silently fall back to the neutral pill.
export function validateEnumOptionTones(
  prefix: string,
  column: { readonly field: string; readonly renderer?: unknown },
): void {
  const { renderer } = column;
  const isEnumOption =
    typeof renderer === "object" &&
    renderer !== null &&
    propertyOf(renderer, "format") === "enumOption";
  const tones = isEnumOption ? propertyOf(renderer, "tones") : undefined;
  // skip: only an enumOption column with tones has tones to check.
  if (tones === undefined) return;
  const invalid =
    typeof tones !== "object" || tones === null
      ? [String(tones)]
      : Object.values(tones)
          .filter((tone) => !isSelectOptionTone(tone))
          .map(String);
  if (invalid.length > 0) {
    throw bootRuleError(LIST_SCREEN_RULES.enumOptionTonesInvalid, {
      message:
        `${prefix} column "${column.field}" has enumOption tones ${invalid.join(", ")} — ` +
        `expected one of ${SELECT_OPTION_TONES.join(", ")}.`,
    });
  }
}

// A tone without its own label draws an empty pill; a typo'd tone falls back to the neutral pill.
export function validateBooleanTones(
  prefix: string,
  column: { readonly field: string; readonly renderer?: unknown },
): void {
  const { renderer } = column;
  // skip: only a boolean column renderer has trueTone/falseTone.
  if (
    typeof renderer !== "object" ||
    renderer === null ||
    propertyOf(renderer, "format") !== "boolean"
  ) {
    return;
  }
  for (const side of ["true", "false"] as const) {
    const tone = propertyOf(renderer, `${side}Tone`);
    // skip: no tone on this side, nothing to check.
    if (tone === undefined) continue;
    if (!isSelectOptionTone(tone)) {
      throw bootRuleError(LIST_SCREEN_RULES.booleanTonesInvalid, {
        message:
          `${prefix} column "${column.field}" has ${side}Tone ${String(tone)} — ` +
          `expected one of ${SELECT_OPTION_TONES.join(", ")}.`,
      });
    }
    if (propertyOf(renderer, `${side}Label`) === undefined) {
      throw bootRuleError(LIST_SCREEN_RULES.booleanTonesInvalid, {
        message:
          `${prefix} column "${column.field}" sets ${side}Tone without ${side}Label — ` +
          `each tone needs its own label.`,
      });
    }
  }
}

const MAX_FORMAT_FRACTION_DIGITS = 20;

function isValidFractionDigits(value: unknown): boolean {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAX_FORMAT_FRACTION_DIGITS
  );
}

function isKnownAmountIn(amountIn: unknown): boolean {
  return amountIn === undefined || amountIn === "minor" || amountIn === "major";
}

// A typo'd amountIn silently reads major units as minor (money shown 100 times too small),
// and an out-of-range digit option is dropped by the renderer without a trace.
export function validateFormatSpecOptions(
  prefix: string,
  column: { readonly field: string; readonly renderer?: unknown },
): void {
  const { renderer } = column;
  // skip: only a format spec object carries these options.
  if (typeof renderer !== "object" || renderer === null) return;
  const where = `${prefix} column "${column.field}"`;
  const amountIn = propertyOf(renderer, "amountIn");
  if (propertyOf(renderer, "format") === "currency" && !isKnownAmountIn(amountIn)) {
    throw bootRuleError(LIST_SCREEN_RULES.formatSpecOptionsInvalid, {
      message: `${where} has amountIn ${String(amountIn)} — expected "minor" or "major".`,
    });
  }
  const digits = {
    minimumFractionDigits: propertyOf(renderer, "minimumFractionDigits"),
    maximumFractionDigits: propertyOf(renderer, "maximumFractionDigits"),
  };
  for (const [name, value] of Object.entries(digits)) {
    if (value !== undefined && !isValidFractionDigits(value)) {
      throw bootRuleError(LIST_SCREEN_RULES.formatSpecOptionsInvalid, {
        message: `${where} has ${name} ${String(
          value,
        )} — expected an integer from 0 to ${MAX_FORMAT_FRACTION_DIGITS}.`,
      });
    }
  }
  const { minimumFractionDigits: min, maximumFractionDigits: max } = digits;
  if (typeof min === "number" && typeof max === "number" && min > max) {
    throw bootRuleError(LIST_SCREEN_RULES.formatSpecOptionsInvalid, {
      message: `${where} has minimumFractionDigits ${min} above maximumFractionDigits ${max}.`,
    });
  }
}
