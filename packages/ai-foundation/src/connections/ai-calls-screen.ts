// The "KI-Aufrufe" list: every recorded AI call of the active tenant, newest first.

import type { ProjectionListScreenDefinition } from "@cosmicdrift/kumiko-framework/engine";
import type { AiCallsCosts, AiCallsHandlerLabels } from "../foundation-options.ts";

const FEATURE = "ai-foundation";

export function aiCallsAccess(readerRoles: readonly string[] = []) {
  return { roles: ["TenantAdmin", "SystemAdmin", ...readerRoles] };
}

export const AI_CALLS_SCREEN_ID = "ai-calls";
export const AI_CALLS_NAV_ID = "ai-calls";

const t = (key: string) => `${FEATURE}:${key}`;
const both = (en: string, de: string, es: string) => ({ en, de, es });
const stopReasonPrefix = `${FEATURE}:aiCalls.stopReason.option:`;
const handlerPrefix = `${FEATURE}:aiCalls.handler.option:`;

export function createAiCallsScreen(
  costs: AiCallsCosts,
  readerRoles: readonly string[] = [],
): ProjectionListScreenDefinition {
  return {
    id: AI_CALLS_SCREEN_ID,
    type: "projectionList",
    query: `${FEATURE}:query:ai-calls`,
    description: t(costs === "hidden" ? "aiCalls.descriptionWithoutCosts" : "aiCalls.description"),
    pagination: "infinite",
    pageSize: 50,
    columns: [
      {
        field: "createdAt",
        label: t("aiCalls.col.createdAt"),
        renderer: { format: "timestamp", dateStyle: "medium", timeStyle: "short" },
      },
      {
        field: "handlerName",
        label: t("aiCalls.col.handlerName"),
        // Unknown handler names fall back to the raw name (enumOption behaviour).
        renderer: { format: "enumOption", keyPrefix: handlerPrefix },
        hideOnNarrow: true,
      },
      { field: "model", label: t("aiCalls.col.model") },
      {
        field: "stopReason",
        label: t("aiCalls.col.stopReason"),
        renderer: { format: "enumOption", keyPrefix: stopReasonPrefix },
      },
      {
        field: "totalInputTokens",
        label: t("aiCalls.col.inputTokens"),
        valueType: "number",
        renderer: { format: "number" },
        hideOnNarrow: true,
      },
      {
        field: "cachedInputTokens",
        label: t("aiCalls.col.cachedInputTokens"),
        valueType: "number",
        renderer: { format: "number" },
        hideOnNarrow: true,
      },
      {
        field: "outputTokens",
        label: t("aiCalls.col.outputTokens"),
        valueType: "number",
        renderer: { format: "number" },
        hideOnNarrow: true,
      },
      ...(costs === "hidden"
        ? []
        : [
            {
              field: "costUsd",
              label: t("aiCalls.col.costUsd"),
              valueType: "decimal" as const,
              renderer: { format: "decimal" as const },
            },
          ]),
    ],
    facets: [
      {
        field: "createdAt",
        type: "dateRange",
        label: t("aiCalls.facet.period"),
        params: { from: "from", to: "to" },
      },
    ],
    emptyState: { title: t("aiCalls.empty.title") },
    access: aiCallsAccess(readerRoles),
  };
}

export function createAiCallsNav(readerRoles: readonly string[] = []) {
  return {
    id: AI_CALLS_NAV_ID,
    label: t("nav.aiCalls"),
    icon: "list",
    screen: `${FEATURE}:screen:${AI_CALLS_SCREEN_ID}`,
    order: 35,
    access: aiCallsAccess(readerRoles),
  } as const;
}

export function aiCallsHandlerLabelTranslations(labels: AiCallsHandlerLabels) {
  return Object.fromEntries(
    Object.entries(labels).map(([handlerName, label]) => [`${handlerPrefix}${handlerName}`, label]),
  );
}

export const aiCallsTranslations = {
  [`screen:${AI_CALLS_SCREEN_ID}.title`]: both("AI calls", "KI-Aufrufe", "Llamadas de IA"),
  [t("nav.aiCalls")]: both("AI calls", "KI-Aufrufe", "Llamadas de IA"),
  [t("aiCalls.description")]: both(
    "Every call of an AI model in this tenant, newest first. Without a period the last 30 days are shown. Costs use the price on the day of the call and stay empty when no price is stored for the model.",
    "Jeder Aufruf eines KI-Modells in diesem Mandanten, neueste zuerst. Ohne Zeitraum gelten die letzten 30 Tage. Die Kosten sind mit dem Preis am Tag des Aufrufs berechnet und bleiben leer, wenn für das Modell kein Preis hinterlegt ist.",
    "Cada llamada a un modelo de IA en este inquilino, las más recientes primero. Sin periodo se muestran los últimos 30 días. Los costes usan el precio del día de la llamada y quedan vacíos si no hay precio para el modelo.",
  ),
  [t("aiCalls.descriptionWithoutCosts")]: both(
    "Every call of an AI model in this tenant, newest first. Without a period the last 30 days are shown.",
    "Jeder Aufruf eines KI-Modells in diesem Mandanten, neueste zuerst. Ohne Zeitraum gelten die letzten 30 Tage.",
    "Cada llamada a un modelo de IA en este inquilino, las más recientes primero. Sin periodo se muestran los últimos 30 días.",
  ),
  [t("aiCalls.facet.period")]: both("Period", "Zeitraum", "Periodo"),
  [t("aiCalls.empty.title")]: both(
    "No AI calls in this period",
    "Keine KI-Aufrufe in diesem Zeitraum",
    "Sin llamadas de IA en este periodo",
  ),
  [t("aiCalls.col.createdAt")]: both("Time", "Zeitpunkt", "Momento"),
  [t("aiCalls.col.handlerName")]: both("Function", "Funktion", "Función"),
  [t("aiCalls.col.model")]: both("Model", "Modell", "Modelo"),
  [t("aiCalls.col.stopReason")]: both("Result", "Ergebnis", "Resultado"),
  [t("aiCalls.col.inputTokens")]: both("Tokens in", "Tokens ein", "Tokens de entrada"),
  [t("aiCalls.col.cachedInputTokens")]: both("of which cached", "davon Cache", "de ellas en caché"),
  [t("aiCalls.col.outputTokens")]: both("Tokens out", "Tokens aus", "Tokens de salida"),
  [t("aiCalls.col.costUsd")]: both("Cost (USD)", "Kosten (USD)", "Coste (USD)"),
  [`${handlerPrefix}ai-foundation:connection-fetch`]: both("AI call", "KI-Aufruf", "Llamada de IA"),
  [`${handlerPrefix}ai-foundation:provider-factory`]: both("AI call", "KI-Aufruf", "Llamada de IA"),
  // ai-pipeline's dry-run runners resolve the provider without a handler name, so this default is a trial run
  // in practice; real step and prompt calls pass their own name.
  [`${handlerPrefix}ai-foundation:model-settings-provider-factory`]: both(
    "Model trial run",
    "Modell-Probelauf",
    "Prueba de modelo",
  ),
  [`${handlerPrefix}ai-foundation:transcribe-factory`]: both("Dictation", "Diktat", "Dictado"),
  [`${handlerPrefix}ai-foundation:transcribe-stream-factory`]: both(
    "Dictation",
    "Diktat",
    "Dictado",
  ),
  [`${handlerPrefix}ai-foundation:speech-factory`]: both(
    "Read aloud",
    "Vorlesen",
    "Lectura en voz alta",
  ),
  [`${handlerPrefix}ai-agent:stream:turn`]: both(
    "Assistant reply",
    "Assistent-Antwort",
    "Respuesta del asistente",
  ),
  [`${handlerPrefix}ai-agent:query:attachment-policy`]: both(
    "Attachment check",
    "Anhang prüfen",
    "Revisión de adjunto",
  ),
  [`${handlerPrefix}ai-agent:query:attachment-status`]: both(
    "Attachment check",
    "Anhang prüfen",
    "Revisión de adjunto",
  ),
  [`${handlerPrefix}ai-triage:query:triage`]: both("Triage", "Einordnung", "Clasificación"),
  [`${handlerPrefix}ai-extract:query:extract`]: both(
    "Data extraction",
    "Daten auslesen",
    "Extracción de datos",
  ),
  [`${stopReasonPrefix}end_turn`]: both("Done", "Fertig", "Terminado"),
  [`${stopReasonPrefix}max_tokens`]: both(
    "Token limit reached",
    "Token-Limit erreicht",
    "Límite de tokens alcanzado",
  ),
  [`${stopReasonPrefix}tool_use`]: both("Tool call", "Werkzeugaufruf", "Llamada a herramienta"),
  [`${stopReasonPrefix}refusal`]: both("Refused", "Abgelehnt", "Rechazado"),
  [`${stopReasonPrefix}error`]: both("Error", "Fehler", "Error"),
  [`${stopReasonPrefix}aborted`]: both("Cancelled", "Abgebrochen", "Cancelado"),
};
