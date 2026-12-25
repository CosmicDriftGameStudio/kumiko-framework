// @runtime client
import { handlerTitleKey } from "@cosmicdrift/kumiko-framework/ui-types";
import type { FeatureSchema } from "@cosmicdrift/kumiko-renderer";
import {
  actionFormScreenId,
  screenIdForEntity,
  screenIdForProposal,
} from "./screen-for-proposal.ts";
import type { Translate } from "./translate.ts";
import { translateOrFallback } from "./translate.ts";

function screenTitle(t: Translate, screenId: string | undefined, fallback: string): string {
  return screenId === undefined
    ? fallback
    : translateOrFallback(t, `screen:${screenId}.title`, fallback);
}

// The client only ever sees FeatureSchema (screens/entities), never the
// server-side AgentManifest that carries a handler's `description`
// — FeatureSchema has no `handlers` field at all.
// Order: the handler's own action form title, its own title key, then an
// entity screen's title (that names the entity, "Campaigns", not the write),
// then the raw qualified name (never a UUID: handler QNs are static identifiers).
export function handlerLabel(
  features: readonly FeatureSchema[],
  handlerQn: string,
  t: Translate,
): string {
  const entityScreenTitle = screenTitle(t, screenIdForProposal(features, handlerQn), handlerQn);
  const ownTitle = translateOrFallback(t, handlerTitleKey(handlerQn), entityScreenTitle);
  return screenTitle(t, actionFormScreenId(features, handlerQn), ownTitle);
}

/** The title the app set on this call, else the handler's label. */
export function callTitle(
  features: readonly FeatureSchema[],
  call: { readonly handlerQn: string; readonly title?: string },
  t: Translate,
): string {
  return call.title === undefined
    ? handlerLabel(features, call.handlerQn, t)
    : translateOrFallback(t, call.title, call.title);
}

// Screen titles name a list ("Campaigns") or a form ("New vehicle"), not one record, so the
// app's singular `ai-agent:entity.<name>` wins; the screen title is only the fallback.
export function entityTitle(
  features: readonly FeatureSchema[],
  entity: string,
  t: Translate,
): string {
  return translateOrFallback(
    t,
    `ai-agent:entity.${entity}`,
    screenTitle(t, screenIdForEntity(features, entity), entity),
  );
}

/** Open-button text: plain "Open" for a single target, "<entity title> open" when several sit side by side. */
export function openRecordLabel(
  features: readonly FeatureSchema[],
  entity: string,
  targetCount: number,
  t: Translate,
): string {
  return targetCount === 1
    ? t("ai-agent:ui.openRecord")
    : t("ai-agent:ui.openRecordOf", { entity: entityTitle(features, entity, t) });
}

/** Like handlerLabel, but undefined when nothing better than the raw qualified name resolves. */
export function resolvedHandlerLabel(
  features: readonly FeatureSchema[],
  handlerQn: string,
  t: Translate,
): string | undefined {
  const label = handlerLabel(features, handlerQn, t);
  return label === handlerQn ? undefined : label;
}

/** "<title>: <records>" for a step row; just the title when no record is named. */
export function stepRowText(title: string, records: string | undefined): string {
  return records === undefined ? title : `${title}: ${records}`;
}
