// @runtime client

import { CONFIG_EDIT_ENTITY } from "@cosmicdrift/kumiko-framework/ui-types";
import { fieldOptionLabelKey } from "@cosmicdrift/kumiko-renderer/headless";
import { AGENT_MODES, type AgentMode } from "../types.ts";

type LocalizedString = { readonly de: string; readonly en: string; readonly es: string };

// The framework does not export the settings-hub feature name client-safely; i18n-keys.test.ts pins it to the engine constant.
export const SETTINGS_HUB_FEATURE_NAME = "config";
export const MODE_FIELD_ID = "mode";

const MODE_LABELS: Record<AgentMode, LocalizedString> = {
  "read-only": { de: "Nur lesen", en: "Read only", es: "Solo lectura" },
  approval: {
    de: "Vor Änderungen fragen",
    en: "Ask before changes",
    es: "Preguntar antes de cambiar",
  },
  edit: { de: "Direkt bearbeiten", en: "Edit directly", es: "Editar directamente" },
};

const modeOptionLabels = Object.fromEntries(
  AGENT_MODES.map((mode) => [
    fieldOptionLabelKey(SETTINGS_HUB_FEATURE_NAME, CONFIG_EDIT_ENTITY, MODE_FIELD_ID, mode),
    MODE_LABELS[mode],
  ]),
);

// Keyed by the raw AGENT_REASONS values (types.ts) so a client can look up a
// clarify/error turn's `payload.reason` directly against this table without
// a second translation layer.
export const AI_AGENT_I18N: Readonly<Record<string, LocalizedString>> = {
  "ai-agent.mode": {
    de: "Modus des KI-Assistenten",
    en: "AI assistant mode",
    es: "Modo del asistente de IA",
  },
  "ai-agent.tokenLimit": {
    de: "Monatliches Token-Limit",
    en: "Monthly token limit",
    es: "Límite mensual de tokens",
  },
  "ai-agent.userCapShareEnabled": {
    de: "Benutzeranteil am Monatsbudget begrenzen",
    en: "Limit each user's share of the monthly budget",
    es: "Limitar la parte de cada usuario del presupuesto mensual",
  },
  "ai-agent.userCapSharePercent": {
    de: "Anteil pro Benutzer (%)",
    en: "Share per user (%)",
    es: "Parte por usuario (%)",
  },

  "ai-agent:errors.cap-exceeded": {
    de: "Monatliches Limit erreicht, wieder ab {resetDate}.",
    en: "Monthly limit reached, available again from {resetDate}.",
    es: "Límite mensual alcanzado, disponible de nuevo a partir del {resetDate}.",
  },

  "agent.iteration_limit": {
    de: "Maximale Anzahl an Schritten erreicht, ohne eine eindeutige Antwort zu finden.",
    en: "Reached the maximum number of steps without a clear answer.",
    es: "Se alcanzó el número máximo de pasos sin encontrar una respuesta clara.",
  },
  "agent.tool_not_allowed": {
    de: "Dieses Tool ist im aktuellen Modus nicht verfügbar.",
    en: "This tool is not available in the current mode.",
    es: "Esta herramienta no está disponible en el modo actual.",
  },
  "agent.tool_failed": {
    de: "Die Aktion konnte nicht ausgeführt werden.",
    en: "The action could not be executed.",
    es: "No se pudo ejecutar la acción.",
  },
  "agent.step_result_not_saved": {
    de: "Der Schritt wurde ausgeführt, sein Ergebnis konnte aber nicht gespeichert werden. Bitte nicht erneut ausführen.",
    en: "The step was carried out, but its result could not be saved. Please do not run it again.",
    es: "El paso se ejecutó, pero no se pudo guardar su resultado. No lo ejecutes de nuevo.",
  },
  "agent.provider_error": {
    de: "Die KI-Anfrage ist fehlgeschlagen.",
    en: "The AI request failed.",
    es: "La solicitud de IA ha fallado.",
  },
  "agent.provider_rate_limited": {
    de: "Die KI ist gerade ausgelastet. Bitte versuche es gleich noch einmal.",
    en: "The AI is busy right now. Please try again shortly.",
    es: "La IA está ocupada ahora mismo. Inténtalo de nuevo en un momento.",
  },
  "agent.provider_unavailable": {
    de: "Die KI ist gerade nicht erreichbar. Bitte versuche es später noch einmal.",
    en: "The AI is not reachable right now. Please try again later.",
    es: "La IA no está disponible ahora mismo. Inténtalo de nuevo más tarde.",
  },
  "agent.provider_timeout": {
    de: "Die KI hat nicht rechtzeitig geantwortet. Bitte versuche es noch einmal.",
    en: "The AI did not answer in time. Please try again.",
    es: "La IA no respondió a tiempo. Inténtalo de nuevo.",
  },
  "agent.model_cannot_use_tools": {
    de: "Das gewählte KI-Modell kann keine Tools nutzen. Wähle ein Modell mit Tool-Unterstützung.",
    en: "The selected AI model cannot use tools. Choose a model with tool support.",
    es: "El modelo de IA seleccionado no puede usar herramientas. Elige un modelo con soporte de herramientas.",
  },
  "agent.model_cannot_read_images": {
    de: "Das gewählte KI-Modell kann keine Bilder lesen. Wähle ein Modell mit Bildeingabe.",
    en: "The selected AI model cannot read images. Choose a model with image input.",
    es: "El modelo de IA seleccionado no puede leer imágenes. Elige un modelo con entrada de imágenes.",
  },
  "agent.turn_budget_exceeded": {
    de: "Die Antwort hat zu lange gedauert. Bitte versuch es noch einmal oder formuliere die Frage kürzer.",
    en: "The answer took too long. Please try again or phrase the question more briefly.",
    es: "La respuesta tardó demasiado. Inténtalo de nuevo o formula la pregunta de forma más breve.",
  },
  "agent.cap_exceeded": {
    de: "Das KI-Kontingent dieses Monats ist aufgebraucht. Die Anfrage wurde nicht fertig bearbeitet.",
    en: "This month's AI allowance is used up. The request was not finished.",
    es: "La cuota de IA de este mes se ha agotado. La solicitud no se completó.",
  },
  "agent.proposal_rejected": {
    de: "Der Vorschlag wurde abgelehnt.",
    en: "The proposal was rejected.",
    es: "La propuesta fue rechazada.",
  },
  "agent.proposal_approved": {
    de: "Der Vorschlag wurde angenommen.",
    en: "The proposal was approved.",
    es: "La propuesta fue aprobada.",
  },
  "agent.proposal_not_found": {
    de: "Der referenzierte Vorschlag wurde nicht gefunden.",
    en: "The referenced proposal was not found.",
    es: "No se encontró la propuesta indicada.",
  },
  "agent.proposal_already_resolved": {
    de: "Über diesen Vorschlag wurde bereits entschieden.",
    en: "This proposal has already been resolved.",
    es: "Esta propuesta ya fue resuelta.",
  },
  "agent.proposal_not_postponed": {
    de: "Nur ein verschobener Schritt lässt sich erneut starten.",
    en: "Only a postponed step can be started again.",
    es: "Solo un paso aplazado puede iniciarse de nuevo.",
  },
  "agent.selection_empty": {
    de: "Wähle mindestens einen Schritt aus.",
    en: "Select at least one step.",
    es: "Selecciona al menos un paso.",
  },
  "agent.selection_unknown_step": {
    de: "Die Auswahl enthält einen Schritt, der nicht zu diesem Vorschlag gehört.",
    en: "The selection contains a step that is not part of this proposal.",
    es: "La selección contiene un paso que no pertenece a esta propuesta.",
  },
  "agent.selection_dependency": {
    de: "Ein gewählter Schritt baut auf einem abgewählten auf. Wähle beide oder keinen.",
    en: "A selected step builds on a step you left out. Select both or neither.",
    es: "Un paso seleccionado depende de uno que has quitado. Selecciona ambos o ninguno.",
  },
  "agent.selection_high_risk": {
    de: "Ein Plan mit einem Schritt mit hohem Risiko oder mit Folgebestätigung lässt sich nur als Ganzes freigeben.",
    en: "A plan with a high-risk step or a step that needs a follow-up confirmation can only be approved as a whole.",
    es: "Un plan con un paso de riesgo alto o con confirmación posterior solo se puede aprobar completo.",
  },
  "agent.conversation_forbidden": {
    de: "Diese Unterhaltung gehört einer anderen Person.",
    en: "This conversation belongs to someone else.",
    es: "Esta conversación pertenece a otra persona.",
  },
  "agent.answers_turn_invalid": {
    de: "Der referenzierte Turn kann nicht beantwortet werden.",
    en: "The referenced turn cannot be answered.",
    es: "El turno indicado no se puede responder.",
  },
  "agent.high_risk_no_always": {
    de: "Diese Aktion lässt sich nicht rückgängig machen oder hat weitreichende Folgen. Sie braucht jedes Mal deine Freigabe.",
    en: "This action can't be undone or has far-reaching effects. It needs your approval every time.",
    es: "Esta acción no se puede deshacer o tiene consecuencias de gran alcance. Necesita tu aprobación cada vez.",
  },
  "agent.outbound_no_always": {
    de: "Für Aktionen, die nach außen senden, gibt es keine Dauerfreigabe.",
    en: "Actions that send something out cannot be approved permanently.",
    es: "Las acciones que envían algo al exterior no admiten una aprobación permanente.",
  },
  "agent.step_reference_invalid": {
    de: "Ein Schritt bezog sich auf keinen früheren Schritt desselben Plans. Bitte formuliere die Anfrage noch einmal.",
    en: "A step referred to no earlier step of the same plan. Please ask again.",
    es: "Un paso no hacía referencia a un paso anterior del mismo plan. Vuelve a pedirlo, por favor.",
  },
  "agent.consequence_no_always": {
    de: "Schritte mit Folgen außerhalb der App bestätigst du jedes Mal selbst.",
    en: "Steps with consequences outside the app need your confirmation every time.",
    es: "Los pasos con consecuencias fuera de la app necesitan tu confirmación cada vez.",
  },
  "agent.preview_invalid": {
    de: "Die Vorschau dieses Schritts konnte nicht geladen werden, er kann so nicht gestartet werden.",
    en: "The preview of this step could not be loaded, so it cannot be started.",
    es: "No se pudo cargar la vista previa de este paso, por lo que no se puede iniciar.",
  },
  "agent.notes_unavailable": {
    de: "Konnte nicht geprüft werden, bitte erneut versuchen.",
    en: "Could not be checked, please try again.",
    es: "No se pudo comprobar, inténtalo de nuevo.",
  },
  "agent.tenant_scope_forbidden": {
    de: "Nur Tenant-Admins können unternehmensweite Regeln festlegen.",
    en: "Only tenant admins can set tenant-wide rules.",
    es: "Solo los administradores de la organización pueden establecer reglas para toda la organización.",
  },
  "agent.transcribe_unavailable": {
    de: "Für diese Firma ist kein Transkriptions-Anbieter eingerichtet.",
    en: "No transcription provider is configured for this tenant.",
    es: "No hay ningún proveedor de transcripción configurado para esta organización.",
  },
  "agent.transcribe_failed": {
    de: "Die Aufnahme konnte nicht transkribiert werden.",
    en: "The recording could not be transcribed.",
    es: "No se pudo transcribir la grabación.",
  },
  "agent.transcribe_format_unsupported": {
    de: "Dieses Audioformat wird vom eingestellten Transkriptions-Modell nicht unterstützt.",
    en: "The configured transcription model does not support this audio format.",
    es: "El modelo de transcripción configurado no admite este formato de audio.",
  },
  "agent.live_transcribe_unavailable": {
    de: "Live-Diktat ist für diese Firma nicht verfügbar.",
    en: "Live dictation is not available for this tenant.",
    es: "El dictado en directo no está disponible para esta organización.",
  },
  "agent.transcription_quota_exhausted": {
    de: "Das Transkriptionskontingent für diesen Monat ist aufgebraucht.",
    en: "This month's transcription quota is used up.",
    es: "Se agotó la cuota de transcripción de este mes.",
  },
  "agent.speak_unavailable": {
    de: "Für diese Firma ist kein Vorlese-Anbieter eingerichtet.",
    en: "No read-aloud provider is configured for this tenant.",
    es: "No hay ningún proveedor de lectura en voz alta configurado para esta organización.",
  },
  "agent.speak_failed": {
    de: "Die Antwort konnte nicht vorgelesen werden.",
    en: "The answer could not be read aloud.",
    es: "No se pudo leer la respuesta en voz alta.",
  },
  "agent.attachment_not_found": {
    de: "Der Anhang wurde nicht gefunden.",
    en: "The attachment was not found.",
    es: "No se encontró el adjunto.",
  },
  "agent.attachment_not_accepted": {
    de: "Der Anhang passt nicht zu diesem Feld (Dateityp oder Größe).",
    en: "The attachment does not fit this field (file type or size).",
    es: "El adjunto no encaja en este campo (tipo o tamaño de archivo).",
  },
  "agent.attachment_forbidden": {
    de: "Dieser Anhang gehört einer anderen Person.",
    en: "This attachment belongs to someone else.",
    es: "Este adjunto pertenece a otra persona.",
  },
  "agent.attachment_type_invalid": {
    de: "Dieser Dateityp wird nicht unterstützt.",
    en: "This file type is not supported.",
    es: "Este tipo de archivo no es compatible.",
  },
  "agent.attachment_too_large": {
    de: "Die Datei überschreitet die zulässige Größe.",
    en: "The file exceeds the allowed size.",
    es: "El archivo supera el tamaño permitido.",
  },
  "agent.attachment_content_invalid": {
    de: "Der Dateiinhalt passt nicht zum angegebenen Typ.",
    en: "The file content doesn't match its declared type.",
    es: "El contenido del archivo no coincide con el tipo declarado.",
  },
  "agent.attachment_budget_exceeded": {
    de: "Diese Unterhaltung hat das Anhang-Limit erreicht.",
    en: "This conversation has reached its attachment limit.",
    es: "Esta conversación ha alcanzado su límite de adjuntos.",
  },
  "agent.attachment_already_attached": {
    de: "Diese Datei ist bereits angehängt.",
    en: "This file is already attached.",
    es: "Este archivo ya está adjunto.",
  },
  "agent.attachment_duplicate": {
    de: "Dieser Anhang wurde bereits übermittelt.",
    en: "This attachment was already submitted.",
    es: "Este adjunto ya se envió.",
  },
  "agent.attachments_disabled": {
    de: "Anhänge sind für diese App nicht aktiviert.",
    en: "Attachments aren't enabled for this app.",
    es: "Los adjuntos no están habilitados para esta aplicación.",
  },
  "agent.attachment_not_ready": {
    de: "Die Datei wird noch gelesen. Bitte kurz warten.",
    en: "The file is still being read. Please wait a moment.",
    es: "El archivo aún se está leyendo. Espera un momento.",
  },
  "agent.attachment_ingest_failed": {
    de: "Der Inhalt dieser Datei konnte nicht gelesen werden.",
    en: "This file's content could not be read.",
    es: "No se pudo leer el contenido de este archivo.",
  },

  "ai-agent:entity:ai-agent-turn:field:conversationId": {
    de: "Unterhaltung",
    en: "Conversation",
    es: "Conversación",
  },
  "ai-agent:entity:ai-agent-turn:field:seq": { de: "Reihenfolge", en: "Sequence", es: "Secuencia" },
  "ai-agent:entity:ai-agent-turn:field:role": { de: "Rolle", en: "Role", es: "Rol" },
  "ai-agent:entity:ai-agent-turn:field:kind": { de: "Art", en: "Kind", es: "Tipo" },
  "ai-agent:entity:ai-agent-turn:field:payload": { de: "Inhalt", en: "Content", es: "Contenido" },
  "ai-agent:entity:ai-agent-turn:field:authorId": { de: "Verfasser", en: "Author", es: "Autor" },
  "ai-agent:entity:ai-agent-turn:field:answersTurnId": {
    de: "Antwortet auf",
    en: "Answers",
    es: "Respuestas",
  },
  "ai-agent:entity:ai-agent-turn:field:runId": { de: "Lauf", en: "Run", es: "Ejecución" },

  "ai-agent:entity:ai-agent-tool-call:field:conversationId": {
    de: "Unterhaltung",
    en: "Conversation",
    es: "Conversación",
  },
  "ai-agent:entity:ai-agent-tool-call:field:runId": { de: "Lauf", en: "Run", es: "Ejecución" },
  "ai-agent:entity:ai-agent-tool-call:field:toolCallId": {
    de: "Tool-Aufruf",
    en: "Tool call",
    es: "Llamada a herramienta",
  },
  "ai-agent:entity:ai-agent-tool-call:field:toolName": {
    de: "Tool",
    en: "Tool",
    es: "Herramienta",
  },
  "ai-agent:entity:ai-agent-tool-call:field:handlerQn": {
    de: "Handler",
    en: "Handler",
    es: "Manejador",
  },
  "ai-agent:entity:ai-agent-tool-call:field:outcome": {
    de: "Ergebnis",
    en: "Outcome",
    es: "Resultado",
  },

  "ai-agent:entity:ai-agent-permission:field:handlerQn": {
    de: "Handler",
    en: "Handler",
    es: "Manejador",
  },
  "ai-agent:entity:ai-agent-permission:field:scope": {
    de: "Geltungsbereich",
    en: "Scope",
    es: "Ámbito",
  },
  "ai-agent:entity:ai-agent-permission:field:ownerUserId": {
    de: "Besitzer",
    en: "Owner",
    es: "Propietario",
  },
  "ai-agent:entity:ai-agent-permission:field:decision": {
    de: "Entscheidung",
    en: "Decision",
    es: "Decisión",
  },

  "ai-agent:entity:ai-agent-permission:field:scope:option:user": {
    de: "Nur ich",
    en: "Just me",
    es: "Solo yo",
  },
  "ai-agent:entity:ai-agent-permission:field:scope:option:tenant": {
    de: "🔒 Alle im Tenant",
    en: "🔒 Tenant-wide",
    es: "🔒 Para toda la organización",
  },
  "ai-agent:entity:ai-agent-permission:field:decision:option:always": {
    de: "Immer erlauben",
    en: "Always allow",
    es: "Permitir siempre",
  },
  "ai-agent:entity:ai-agent-permission:field:decision:option:ask": {
    de: "Nachfragen",
    en: "Ask",
    es: "Preguntar",
  },
  "ai-agent:entity:ai-agent-permission:field:decision:option:never": {
    de: "Nie erlauben",
    en: "Never allow",
    es: "No permitir nunca",
  },

  ...modeOptionLabels,
  "ai-agent:entity:__action-form__:field:handlerQn": {
    de: "Handler",
    en: "Handler",
    es: "Manejador",
  },
  "ai-agent:entity:__action-form__:field:scope": {
    de: "Geltungsbereich",
    en: "Scope",
    es: "Ámbito",
  },
  "ai-agent:entity:__action-form__:field:decision": {
    de: "Entscheidung",
    en: "Decision",
    es: "Decisión",
  },

  // Option labels resolve against the actionForm pseudo-entity, not the real
  // one (headless edit view-model). Kept <= 14 chars so `scope` stays a
  // SegmentedSelect (role="radiogroup") instead of degrading to a dropdown.
  "ai-agent:entity:__action-form__:field:scope:option:user": {
    de: "Nur ich",
    en: "Just me",
    es: "Solo yo",
  },
  "ai-agent:entity:__action-form__:field:scope:option:tenant": {
    de: "Alle im Tenant",
    en: "Tenant-wide",
    es: "Para toda la organización",
  },
  "ai-agent:entity:__action-form__:field:decision:option:always": {
    de: "Immer erlauben",
    en: "Always allow",
    es: "Permitir siempre",
  },
  "ai-agent:entity:__action-form__:field:decision:option:ask": {
    de: "Nachfragen",
    en: "Ask",
    es: "Preguntar",
  },
  "ai-agent:entity:__action-form__:field:decision:option:never": {
    de: "Nie erlauben",
    en: "Never allow",
    es: "No permitir nunca",
  },

  "ai-agent.settings": {
    de: "KI-Assistent",
    en: "AI assistant",
    es: "Asistente de IA",
  },
  "screen:ai-agent-system.title": {
    de: "KI-Assistent",
    en: "AI assistant",
    es: "Asistente de IA",
  },
  "screen:ai-agent-tenant.title": {
    de: "KI-Assistent",
    en: "AI assistant",
    es: "Asistente de IA",
  },
  "screen:my-permissions.title": {
    de: "Meine Berechtigungen",
    en: "My permissions",
    es: "Mis permisos",
  },
  "screen:permissions.title": {
    de: "Rechte des KI-Assistenten",
    en: "AI assistant permissions",
    es: "Permisos del asistente de IA",
  },
  "screen:set-my-permission.title": {
    de: "Regel festlegen",
    en: "Set rule",
    es: "Establecer regla",
  },
  "screen:set-tenant-permission.title": {
    de: "Regel festlegen",
    en: "Set rule",
    es: "Establecer regla",
  },

  "ai-agent:action.editPermission": { de: "Bearbeiten", en: "Edit", es: "Editar" },
  "ai-agent:action.newPermission": {
    de: "Neue eigene Regel",
    en: "New personal rule",
    es: "Nueva regla propia",
  },
  "ai-agent:action.editTenantPermission": { de: "Bearbeiten", en: "Edit", es: "Editar" },
  "ai-agent:action.newTenantPermission": {
    de: "Neue Regel für alle",
    en: "New rule for everyone",
    es: "Nueva regla para todos",
  },

  "ai-agent:nav.myPermissions": {
    de: "Meine Berechtigungen",
    en: "My permissions",
    es: "Mis permisos",
  },
  "ai-agent:nav.permissions": {
    de: "Rechte des KI-Assistenten",
    en: "AI assistant permissions",
    es: "Permisos del asistente de IA",
  },

  "ai-agent:ui.triggerLabel": { de: "Assistent", en: "Assistant", es: "Asistente" },
  "ai-agent:ui.triggerAriaLabel": {
    de: "KI-Assistent öffnen (⌘K)",
    en: "Open AI assistant (⌘K)",
    es: "Abrir asistente de IA (⌘K)",
  },
  "ai-agent:ui.shortcutHint": { de: "⌘K", en: "⌘K", es: "⌘K" },
  "ai-agent:ui.pending": { de: "Denkt nach …", en: "Thinking …", es: "Pensando …" },
  "ai-agent:ui.closeAriaLabel": {
    de: "Schließen (Verlauf bleibt erhalten)",
    en: "Close (history is kept)",
    es: "Cerrar (el historial se conserva)",
  },

  "ai-agent:ui.assistantLabelCompact": {
    de: "KI-Assistent",
    en: "AI assistant",
    es: "Asistente IA",
  },
  "ai-agent:ui.contextSubtitle": { de: "Zu: {label}", en: "Re: {label}", es: "Sobre: {label}" },
  "ai-agent:ui.inputPlaceholderCompact": {
    de: "Weiter fragen oder beauftragen",
    en: "Ask more or give a task",
    es: "Pregunta más o encarga algo",
  },
  "ai-agent:ui.contextEntity": { de: "{entity}", en: "{entity}", es: "{entity}" },
  "ai-agent:ui.contextNone": { de: "Kein Kontext", en: "No context", es: "Sin contexto" },
  "ai-agent:ui.readOnlyOff": {
    de: "Nur lesen ausschalten",
    en: "Turn read only off",
    es: "Desactivar solo lectura",
  },
  "ai-agent:ui.inputPlaceholderDocked": {
    de: "Nachricht an den KI-Assistenten …",
    en: "Message to the AI assistant …",
    es: "Mensaje al asistente de IA …",
  },
  "ai-agent:ui.contextSeesLabel": {
    de: "Der Assistent sieht",
    en: "The assistant sees",
    es: "El asistente ve",
  },
  "ai-agent:ui.planNo": { de: "Nein", en: "No", es: "No" },
  "ai-agent:ui.contextOff": { de: "Kontext aus", en: "Context off", es: "Contexto desactivado" },
  "ai-agent:ui.modeDock": { de: "Andocken", en: "Dock", es: "Acoplar" },
  "ai-agent:ui.modeFloat": { de: "Als schwebendes Fenster", en: "Float", es: "Flotante" },
  "ai-agent:ui.minimize": { de: "Minimieren", en: "Minimize", es: "Minimizar" },
  "ai-agent:ui.popOut": {
    de: "Als eigenes Fenster",
    en: "Open in its own window",
    es: "Abrir en su propia ventana",
  },
  "ai-agent:ui.poppedOut": {
    de: "Assistent im eigenen Fenster",
    en: "Assistant in its own window",
    es: "Asistente en su propia ventana",
  },
  "ai-agent:ui.bubbleAriaLabel": {
    de: "Assistent öffnen",
    en: "Open assistant",
    es: "Abrir asistente",
  },

  "ai-agent:ui.assistantLabel": { de: "Assistent", en: "Assistant", es: "Asistente" },
  "ai-agent:ui.userLabel": { de: "Ich", en: "You", es: "Tú" },

  "ai-agent:ui.emptyTitle": {
    de: "Wie kann ich helfen?",
    en: "How can I help?",
    es: "¿En qué puedo ayudarte?",
  },
  "ai-agent:ui.emptyDescription": {
    de: "Eine Frage stellen oder einen Vorschlag ausprobieren.",
    en: "Ask a question or try a suggestion.",
    es: "Haz una pregunta o prueba una sugerencia.",
  },
  "ai-agent:ui.suggestionGeneric": {
    de: "Was zeigt diese Ansicht?",
    en: "Tell me about this view",
    es: "Cuéntame sobre esta vista",
  },

  "ai-agent:ui.composerPlaceholder": {
    de: "Frag oder sag, was zu tun ist",
    en: "Ask or say what needs doing",
    es: "Pregunta o di qué hay que hacer",
  },
  "ai-agent:ui.composerHintVoice": {
    de: "Mikrofon halten zum Sprechen · Enter sendet · Esc schließt",
    en: "Hold the microphone to speak · Enter sends · Esc closes",
    es: "Mantén el micrófono para hablar · Intro envía · Esc cierra",
  },
  "ai-agent:ui.composerHint": {
    de: "Enter sendet · Esc schließt",
    en: "Enter sends · Esc closes",
    es: "Intro envía · Esc cierra",
  },
  "ai-agent:ui.voiceCaptureEmpty": {
    de: "Nichts erkannt. Halte das Mikrofon und sprich noch einmal.",
    en: "Nothing recognised. Hold the microphone and speak again.",
    es: "No se reconoció nada. Mantén el micrófono y habla de nuevo.",
  },
  "ai-agent:ui.voiceCaptureUnavailable": {
    de: "Spracheingabe ist hier nicht verfügbar.",
    en: "Voice input is not available here.",
    es: "La entrada de voz no está disponible aquí.",
  },
  "ai-agent:ui.send": { de: "Senden", en: "Send", es: "Enviar" },
  "ai-agent:ui.slashCommands": { de: "Befehle", en: "Commands", es: "Comandos" },
  "ai-agent:ui.retrySend": {
    de: "Erneut senden",
    en: "Send again",
    es: "Volver a enviar",
  },
  "ai-agent:ui.retryReady": {
    de: "Du kannst die Nachricht jetzt erneut senden.",
    en: "You can send the message again now.",
    es: "Ya puedes volver a enviar el mensaje.",
  },
  "ai-agent:ui.retryAfter": {
    de: "Erneut möglich in {seconds} s.",
    en: "You can try again in {seconds} s.",
    es: "Podrás volver a intentarlo en {seconds} s.",
  },
  "ai-agent:ui.abort": { de: "Abbrechen", en: "Abort", es: "Cancelar" },
  "ai-agent:ui.voiceToggle": { de: "Diktat", en: "Dictation", es: "Dictado" },
  "ai-agent:ui.voiceStart": {
    de: "Aufnahme starten",
    en: "Start recording",
    es: "Iniciar grabación",
  },
  "ai-agent:ui.voiceStop": {
    de: "Aufnahme beenden",
    en: "Stop recording",
    es: "Detener grabación",
  },
  "ai-agent:ui.voiceTranscribing": {
    de: "Wird transkribiert …",
    en: "Transcribing …",
    es: "Transcribiendo …",
  },
  "ai-agent:ui.autoSendHint": { de: "Wird gesendet …", en: "Sending …", es: "Enviando …" },
  "ai-agent:ui.autoSendCancel": { de: "Nicht senden", en: "Don't send", es: "No enviar" },
  "ai-agent:ui.sendAfterDictationToggle": {
    de: "Nach dem Diktieren automatisch senden",
    en: "Send automatically after dictation",
    es: "Enviar automáticamente tras el dictado",
  },
  "ai-agent:ui.handsFreeToggle": {
    de: "Freihand-Modus",
    en: "Hands-free mode",
    es: "Modo manos libres",
  },
  "ai-agent:ui.handsFreeSetting": {
    de: "Freihändig sprechen: Er hört zu, sendet und liest die Antwort vor",
    en: "Talk hands-free: it listens, sends and reads the answer aloud",
    es: "Ofrecer el modo manos libres (escuchar, enviar y leer la respuesta en voz alta)",
  },
  "ai-agent:ui.handsFree.listening": { de: "Hört zu …", en: "Listening …", es: "Escuchando …" },
  "ai-agent:ui.handsFree.transcribing": {
    de: "Wird transkribiert …",
    en: "Transcribing …",
    es: "Transcribiendo …",
  },
  "ai-agent:ui.handsFree.waiting": {
    de: "Wartet auf die Antwort …",
    en: "Waiting for the answer …",
    es: "Esperando la respuesta …",
  },
  "ai-agent:ui.handsFree.failed": {
    de: "Freihändig gestoppt: keine Antwort",
    en: "Hands-free stopped: no answer",
    es: "Manos libres detenido: sin respuesta",
  },
  "ai-agent:ui.handsFree.speaking": {
    de: "Liest vor …",
    en: "Reading aloud …",
    es: "Leyendo en voz alta …",
  },
  "ai-agent:ui.speakStart": { de: "Vorlesen", en: "Read aloud", es: "Leer en voz alta" },
  "ai-agent:ui.speakStop": { de: "Stopp", en: "Stop", es: "Detener" },
  "ai-agent:ui.speakFailed": {
    de: "Vorlesen fehlgeschlagen.",
    en: "Reading aloud failed.",
    es: "No se pudo leer en voz alta.",
  },
  "ai-agent:ui.voiceEnded.limit": {
    de: "Aufnahme beendet: Das Transkriptionskontingent ist aufgebraucht.",
    en: "Recording ended: the transcription quota is used up.",
    es: "Grabación finalizada: se agotó la cuota de transcripción.",
  },
  "ai-agent:ui.voiceEnded.max-duration": {
    de: "Aufnahme beendet: die maximale Dauer ist erreicht.",
    en: "Recording ended: the maximum length was reached.",
    es: "Grabación finalizada: se alcanzó la duración máxima.",
  },
  "ai-agent:ui.voiceFailed": {
    de: "Aufnahme fehlgeschlagen.",
    en: "Recording failed.",
    es: "La grabación ha fallado.",
  },

  "ai-agent:ui.toolGeneric": { de: "Aktion", en: "Action", es: "Acción" },
  "ai-agent:ui.toolOk": { de: "Erfolgreich", en: "Succeeded", es: "Correcto" },
  "ai-agent:ui.toolFailed": { de: "Fehlgeschlagen", en: "Failed", es: "Fallido" },
  "ai-agent:ui.failedStepsHeading": { de: "Nicht erledigt:", en: "Not done:", es: "No realizado:" },
  "ai-agent:ui.toolDetails": { de: "Details", en: "Details", es: "Detalles" },
  "ai-agent:ui.openRecord": { de: "Öffnen ›", en: "Open ›", es: "Abrir ›" },
  "ai-agent:ui.noAnswer": {
    de: "Dazu habe ich keine Antwort bekommen. Formuliere die Frage bitte anders oder versuch es noch einmal.",
    en: "I did not get an answer to that. Please rephrase the question or try again.",
    es: "No obtuve una respuesta a eso. Reformula la pregunta o inténtalo de nuevo.",
  },
  "ai-agent:ui.openedScreen": { de: "Geöffnet:", en: "Opened:", es: "Abierto:" },
  "ai-agent:ui.planChanged": { de: "Plan geändert:", en: "Plan changed:", es: "Plan cambiado:" },
  "ai-agent:ui.planChangedView": { de: "Ansehen", en: "View", es: "Ver" },
  "ai-agent:ui.openRecordOf": {
    de: "{entity} öffnen ›",
    en: "Open {entity} ›",
    es: "Abrir {entity} ›",
  },

  "ai-agent:ui.clarifyFreeTextPlaceholder": {
    de: "Eigene Antwort …",
    en: "Custom answer …",
    es: "Respuesta personalizada …",
  },
  "ai-agent:ui.clarifyPreviewLead": {
    de: "Bei {label} schreibe ich",
    en: "If {label}, I will write",
    es: "Si {label}, escribiré",
  },
  "ai-agent:ui.clarifyWriteOwn": {
    de: "Andere Antwort",
    en: "Another answer",
    es: "Otra respuesta",
  },
  "ai-agent:ui.clarifyAnswered": { de: "Beantwortet", en: "Answered", es: "Respondida" },
  "ai-agent:ui.clarifySubmit": { de: "Antworten", en: "Answer", es: "Responder" },

  "ai-agent:ui.planHeading": {
    de: "Das wird gemacht",
    en: "What will happen",
    es: "Lo que se hará",
  },
  "ai-agent:ui.planCreate": { de: "Anlegen", en: "Create", es: "Crear" },
  "ai-agent:ui.planApply": { de: "Übernehmen", en: "Apply", es: "Aplicar" },
  "ai-agent:ui.planApproveSelected": {
    de: "{count} Schritte freigeben",
    en: "Approve {count} steps",
    es: "Aprobar {count} pasos",
  },
  "ai-agent:ui.planApproveOne": {
    de: "1 Schritt freigeben",
    en: "Approve 1 step",
    es: "Aprobar 1 paso",
  },
  "ai-agent:ui.planReviewEach": {
    de: "Einzeln prüfen",
    en: "Review each step",
    es: "Revisar cada paso",
  },
  "ai-agent:ui.planBulkNote": {
    de: "Schritte, die Geld bewegen oder sich nicht rückgängig machen lassen, gibst du einzeln frei. Nichts passiert ohne deinen Klick.",
    en: "Steps that move money or cannot be undone you approve one by one. Nothing happens without your click.",
    es: "Los pasos que mueven dinero o no se pueden deshacer los apruebas uno por uno. No pasa nada sin tu clic.",
  },
  "ai-agent:ui.planStepCount": { de: "{count} Schritte", en: "{count} steps", es: "{count} pasos" },
  "ai-agent:ui.planStepCountOne": { de: "1 Schritt", en: "1 step", es: "1 paso" },
  "ai-agent:ui.stepPreview": { de: "Vorschau", en: "Preview", es: "Vista previa" },
  "ai-agent:ui.confidenceHigh": { de: "Sicher erkannt", en: "Recognized", es: "Reconocido" },
  "ai-agent:ui.confidenceMid": { de: "Bitte prüfen", en: "Please check", es: "Revísalo" },
  "ai-agent:ui.confidenceLow": { de: "Unsicher", en: "Uncertain", es: "Dudoso" },
  "ai-agent:ui.confidenceMissing": {
    de: "Angabe fehlt: {fields}",
    en: "Missing: {fields}",
    es: "Falta: {fields}",
  },
  "ai-agent:ui.planChange": { de: "Etwas ändern", en: "Change something", es: "Cambiar algo" },
  "ai-agent:ui.planChangePlaceholder": {
    de: "Was soll anders sein?",
    en: "What should be different?",
    es: "¿Qué debería ser distinto?",
  },
  "ai-agent:ui.planChangeSend": { de: "Senden", en: "Send", es: "Enviar" },
  "ai-agent:ui.planChangeSendFirst": {
    de: "Erst die Änderung senden oder das Feld leeren, dann freigeben.",
    en: "Send the change or clear the field before approving.",
    es: "Envía el cambio o vacía el campo antes de aprobar.",
  },
  "ai-agent:ui.planCancel": { de: "Abbrechen", en: "Cancel", es: "Cancelar" },
  "ai-agent:ui.planCancelled": {
    de: "Abgebrochen. Es wurde nichts ausgeführt.",
    en: "Cancelled. Nothing was done.",
    es: "Cancelado. No se hizo nada.",
  },
  "ai-agent:ui.stepDetails": { de: "Details", en: "Details", es: "Detalles" },
  "ai-agent:ui.stepOpenForm": {
    de: "Im Formular bearbeiten",
    en: "Edit in the form",
    es: "Editar en el formulario",
  },
  "ai-agent:ui.stepResultOf": {
    de: "Ergebnis von Schritt {position}",
    en: "Result of step {position}",
    es: "Resultado del paso {position}",
  },
  "ai-agent:ui.checklistRunning": { de: "Wird ausgeführt …", en: "Running …", es: "En curso …" },
  "ai-agent:ui.checklistDone": { de: "Erledigt", en: "Done", es: "Hecho" },
  "ai-agent:ui.checklistIncomplete": {
    de: "Nicht alles hat geklappt",
    en: "Not everything worked",
    es: "No todo salió bien",
  },
  "ai-agent:ui.consequenceConfirm": { de: "Bestätigen", en: "Confirm", es: "Confirmar" },
  "ai-agent:ui.consequenceLater": { de: "Später", en: "Later", es: "Más tarde" },
  "ai-agent:ui.notesUnavailable": {
    de: "Konnte nicht geprüft werden, bitte erneut versuchen.",
    en: "Could not be checked, please try again.",
    es: "No se pudo comprobar, inténtalo de nuevo.",
  },
  "ai-agent:ui.recheck": { de: "Erneut prüfen", en: "Check again", es: "Comprobar de nuevo" },
  "ai-agent:ui.previewInvalid": {
    de: "Die Vorschau dieses Schritts ist ungültig. Er kann nicht bestätigt werden, nur später oder abbrechen.",
    en: "The preview of this step is invalid. It cannot be confirmed, only postponed or cancelled.",
    es: "La vista previa de este paso no es válida. No se puede confirmar, solo posponer o cancelar.",
  },
  "ai-agent:ui.previewShowAll": {
    de: "Ganzen Text anzeigen",
    en: "Show full text",
    es: "Mostrar texto completo",
  },
  "ai-agent:ui.previewShowLess": { de: "Weniger anzeigen", en: "Show less", es: "Mostrar menos" },
  "ai-agent:ui.continuedInForm": {
    de: "Der Vorschlag steht jetzt im Formular. Ändere dort, was du willst. Erst der Knopf im Formular führt ihn aus.",
    en: "The suggestion is now in the form. Change what you like there. Nothing happens until you use the button in the form.",
    es: "La propuesta está ahora en el formulario. Cambia allí lo que quieras. No pasa nada hasta que uses el botón del formulario.",
  },
  "ai-agent:ui.consequencePostponed": {
    de: "Verschoben. Es wurde nichts ausgeführt.",
    en: "Postponed. Nothing was done.",
    es: "Pospuesto. No se hizo nada.",
  },
  "ai-agent:ui.openStepsHeading": { de: "Noch zu tun:", en: "Still to do:", es: "Pendiente:" },
  "ai-agent:ui.proposalAlwaysApprove": {
    de: "Künftig ohne Rückfrage ausführen",
    en: "Run without asking from now on",
    es: "Ejecutar sin preguntar a partir de ahora",
  },
  "ai-agent:ui.proposalStatus.approved": { de: "Ausgeführt", en: "Executed", es: "Ejecutada" },
  "ai-agent:ui.proposalStatus.always": {
    de: "Immer erlaubt",
    en: "Always allowed",
    es: "Permitida siempre",
  },
  "ai-agent:ui.proposalStatus.rejected": { de: "Verworfen", en: "Discarded", es: "Descartada" },
  "ai-agent:ui.proposalStatus.failed": { de: "Fehlgeschlagen", en: "Failed", es: "Fallida" },
  "ai-agent:ui.proposalStatus.skipped": {
    de: "Nicht ausgeführt",
    en: "Not executed",
    es: "No ejecutada",
  },

  "ai-agent:ui.readOnlyToggle": { de: "Nur lesen", en: "Read only", es: "Solo lectura" },
  "ai-agent:ui.readOnlyHint": {
    de: "Der Assistent schlägt dann keine Änderungen vor.",
    en: "The assistant then proposes no changes.",
    es: "Entonces el asistente no propone cambios.",
  },
  "ai-agent:ui.contextLine": {
    de: "Sieht gerade {name}",
    en: "Looking at {name}",
    es: "Viendo {name}",
  },
  "ai-agent:ui.costEstimate": {
    de: "Geschätzte Kosten: {amount} {unit}",
    en: "Estimated cost: {amount} {unit}",
    es: "Coste estimado: {amount} {unit}",
  },
  "ai-agent:ui.proposalMoreEntries": {
    de: "+{count} weitere",
    en: "+{count} more",
    es: "+{count} más",
  },
  "ai-agent:ui.settingsSection": {
    de: "Einstellungen des Assistenten",
    en: "Assistant settings",
    es: "Ajustes del asistente",
  },
  "ai-agent:ui.moreActions": { de: "Weitere Aktionen", en: "More actions", es: "Más acciones" },
  "ai-agent:ui.settingsToggle": { de: "Einstellungen", en: "Settings", es: "Ajustes" },
  "ai-agent:ui.conversationsToggle": {
    de: "Frühere Gespräche",
    en: "Earlier conversations",
    es: "Conversaciones anteriores",
  },
  "ai-agent:ui.conversationsSection": {
    de: "Frühere Gespräche",
    en: "Earlier conversations",
    es: "Conversaciones anteriores",
  },
  "ai-agent:ui.conversationNew": {
    de: "Neues Gespräch",
    en: "New conversation",
    es: "Nueva conversación",
  },
  "ai-agent:ui.switchDiscardsAttachments": {
    de: "Die angehängten Dateien gehören zu dieser Konversation und gehen beim Wechsel verloren. Dein Text bleibt erhalten.",
    en: "The attached files belong to this conversation and are discarded when you switch. Your typed text is kept.",
    es: "Los archivos adjuntos pertenecen a esta conversación y se descartan al cambiar. El texto que has escrito se conserva.",
  },
  "ai-agent:ui.switchDiscardConfirm": {
    de: "Wechseln und verwerfen",
    en: "Switch and discard",
    es: "Cambiar y descartar",
  },
  "ai-agent:ui.switchDiscardCancel": { de: "Abbrechen", en: "Cancel", es: "Cancelar" },
  "ai-agent:ui.conversationsEmptyTitle": {
    de: "Noch keine Gespräche",
    en: "No conversations yet",
    es: "Aún no hay conversaciones",
  },
  "ai-agent:ui.conversationsEmptyDescription": {
    de: "Ältere Gespräche erscheinen hier, sobald eine Frage gestellt wurde.",
    en: "Earlier conversations show up here once you have asked a question.",
    es: "Las conversaciones anteriores aparecerán aquí cuando hagas una pregunta.",
  },
  "ai-agent:ui.conversationRename": { de: "Umbenennen", en: "Rename", es: "Renombrar" },
  "ai-agent:ui.conversationRenameSave": { de: "Speichern", en: "Save", es: "Guardar" },
  "ai-agent:ui.conversationRenameCancel": { de: "Abbrechen", en: "Cancel", es: "Cancelar" },
  "ai-agent:ui.conversationRenameFailed": {
    de: "Umbenennen fehlgeschlagen.",
    en: "Renaming failed.",
    es: "No se pudo renombrar.",
  },
  "ai-agent:ui.setupNeededAdmin": {
    de: "Der Assistent ist noch nicht eingerichtet. Wähle unter Standard-Modelle eine Text-Verbindung.",
    en: "The assistant is not set up yet. Choose a text connection under Standard models.",
    es: "El asistente aún no está configurado. Elige una conexión de texto en Modelos estándar.",
  },
  "ai-agent:ui.setupNeededUser": {
    de: "Der Assistent ist noch nicht eingerichtet. Bitte wende dich an deine Administration.",
    en: "The assistant is not set up yet. Please contact your administrator.",
    es: "El asistente aún no está configurado. Ponte en contacto con tu administración.",
  },
  "ai-agent:ui.setupReason.noModelSelected": {
    de: "Es ist noch kein Text-Modell gewählt.",
    en: "No text model is selected yet.",
    es: "Aún no se ha elegido un modelo de texto.",
  },
  "ai-agent:ui.setupReason.noConnection": {
    de: "Es ist noch kein KI-Anbieter verbunden.",
    en: "No AI provider is connected yet.",
    es: "Aún no hay ningún proveedor de IA conectado.",
  },
  "ai-agent:ui.setupReason.noKey": {
    de: "Für die gewählte Plattform-Verbindung fehlt der API-Schlüssel.",
    en: "The API key for the selected platform connection is missing.",
    es: "Falta la clave API de la conexión de plataforma elegida.",
  },
  "ai-agent:ui.setupReason.noProviderCapable": {
    de: "Kein installierter Anbieter kann Text.",
    en: "No installed provider can handle text.",
    es: "Ningún proveedor instalado admite texto.",
  },
  "ai-agent:ui.setupReason.modelNotAllowed": {
    de: "Das gewählte Modell ist für diese Firma nicht freigegeben.",
    en: "The selected model is not allowed for this tenant.",
    es: "El modelo elegido no está permitido para este inquilino.",
  },
  "ai-agent:ui.setupReason.notConfigured": {
    de: "Die Verbindung ist nicht vollständig eingerichtet.",
    en: "The connection is not fully set up.",
    es: "La conexión no está configurada por completo.",
  },
  "ai-agent:ui.setupReason.euZdrBlocked": {
    de: "EU/ZDR ist Pflicht, aber die Adresse der Verbindung ist kein EU-Endpunkt.",
    en: "EU/ZDR is required, but the connection address is not an EU endpoint.",
    es: "EU/ZDR es obligatorio, pero la dirección de la conexión no es un endpoint de la UE.",
  },
  "ai-agent:ui.setupReasonOperator.noKey": {
    de: "Für die gewählte Plattform-Verbindung ist kein API-Schlüssel hinterlegt. Das muss der Betreiber beheben, oder du wählst unter Standard-Modelle eine andere Verbindung.",
    en: "The operator has not stored an API key for the selected platform connection. The operator has to fix this, or you pick another connection under Standard models.",
    es: "El operador no ha guardado una clave de API para la conexión de plataforma elegida. Debe corregirlo el operador, o eliges otra conexión en Modelos estándar.",
  },
  "ai-agent:ui.setupReasonOperator.euZdrBlocked": {
    de: "EU/ZDR ist Pflicht, aber die Adresse der gewählten Verbindung ist kein EU-Endpunkt. Bei einer Plattform-Verbindung muss das der Betreiber beheben.",
    en: "EU/ZDR is required, but the address of the selected connection is not an EU endpoint. For a platform connection the operator has to fix this.",
    es: "Se exige UE/ZDR, pero la dirección de la conexión elegida no es un endpoint de la UE. En una conexión de plataforma debe corregirlo el operador.",
  },
  "ai-agent:ui.setupReasonOwn.noKey": {
    de: "Für die gewählte eigene Verbindung ist kein API-Schlüssel hinterlegt. Trage ihn unter KI-Anbieter ein.",
    en: "The selected connection of your own has no API key. Enter one under AI providers.",
    es: "La conexión propia elegida no tiene clave de API. Introdúcela en Proveedores de IA.",
  },
  "ai-agent:ui.setupReasonOwn.euZdrBlocked": {
    de: "EU/ZDR ist Pflicht, aber die Adresse der gewählten eigenen Verbindung ist kein EU-Endpunkt. Ändere die Adresse unter KI-Anbieter.",
    en: "EU/ZDR is required, but the address of the selected connection of your own is not an EU endpoint. Change the address under AI providers.",
    es: "Se exige UE/ZDR, pero la dirección de la conexión propia elegida no es un endpoint de la UE. Cambia la dirección en Proveedores de IA.",
  },
  "ai-agent:ui.setupOpenConnections": {
    de: "KI-Anbieter öffnen",
    en: "Open AI providers",
    es: "Abrir proveedores de IA",
  },
  "ai-agent:ui.setupOpenPlatform": {
    de: "KI-Plattform öffnen",
    en: "Open AI platform",
    es: "Abrir plataforma de IA",
  },
  "ai-agent:ui.setupOpenPlatformStandardModels": {
    de: "Plattform-Standardmodelle öffnen",
    en: "Open platform standard models",
    es: "Abrir modelos estándar de la plataforma",
  },
  "ai-agent:ui.setupOpenStandardModels": {
    de: "Standard-Modelle öffnen",
    en: "Open standard models",
    es: "Abrir modelos estándar",
  },
  "ai-agent:ui.settingsBack": {
    de: "Zurück zum Gespräch",
    en: "Back to conversation",
    es: "Volver a la conversación",
  },
  "ai-agent:ui.settingsRulesHeading": {
    de: "Das macht er ohne Rückfrage",
    en: "It does this without asking",
    es: "Lo hace sin preguntar",
  },
  "ai-agent:ui.settingsVoiceHeading": {
    de: "Sprechen statt tippen",
    en: "Talk instead of typing",
    es: "Hablar en lugar de escribir",
  },
  "ai-agent:ui.settingsRulesHint": {
    de: "Mehr kommt dazu, wenn du bei einem Vorschlag „Künftig ohne Rückfrage ausführen“ wählst. Alles andere legt er dir vorher vor.",
    en: "More is added when you choose “Run without asking from now on” on a proposal. Everything else waits for your approval first.",
    es: "Se añade más cuando eliges «Ejecutar sin preguntar a partir de ahora» en una propuesta. Todo lo demás espera antes tu aprobación.",
  },
  "ai-agent:ui.settingsRuleDelete": {
    de: "Erlaubnis zurücknehmen",
    en: "Withdraw permission",
    es: "Retirar permiso",
  },
  "ai-agent:ui.settingsResetFailed": {
    de: "Die Regeln konnten nicht zurückgesetzt werden.",
    en: "The rules could not be reset.",
    es: "No se pudieron restablecer las reglas.",
  },
  "ai-agent:ui.settingsRulesMore": {
    de: "Es gibt noch mehr davon, als hier stehen. „Bei allem wieder fragen“ gilt auch für diese.",
    en: "There are more than listed here. “Ask again for everything” covers those too.",
    es: "Hay más de las que se muestran aquí. «Volver a preguntar por todo» también las incluye.",
  },
  "ai-agent:ui.settingsResetAll": {
    de: "Bei allem wieder fragen",
    en: "Ask again for everything",
    es: "Volver a preguntar por todo",
  },

  "ai-agent:ui.attachToggle": { de: "Datei anhängen", en: "Attach file", es: "Adjuntar archivo" },
  "ai-agent:ui.attachZoneTitle": {
    de: "Datei hierher ziehen oder auswählen",
    en: "Drag a file here or click to choose",
    es: "Arrastra un archivo aquí o haz clic para elegir",
  },
  "ai-agent:ui.cameraButton": { de: "Foto aufnehmen", en: "Take photo", es: "Hacer foto" },
  "ai-agent:ui.cameraShoot": { de: "Auslösen", en: "Capture", es: "Capturar" },
  "ai-agent:ui.cameraRetake": { de: "Wiederholen", en: "Retake", es: "Repetir" },
  "ai-agent:ui.cameraUse": { de: "Verwenden", en: "Use photo", es: "Usar foto" },
  "ai-agent:ui.cameraCancel": { de: "Abbrechen", en: "Cancel", es: "Cancelar" },
  "ai-agent:ui.cameraPreviewAlt": {
    de: "Aufgenommenes Foto",
    en: "Captured photo",
    es: "Foto capturada",
  },
  "ai-agent:ui.cameraError": {
    de: "Die Kamera ist nicht verfügbar. Bitte die Berechtigung im Browser prüfen.",
    en: "The camera is not available. Check the browser permission.",
    es: "La cámara no está disponible. Revisa el permiso del navegador.",
  },
  "ai-agent:ui.dropHint": {
    de: "Dateien hier ablegen",
    en: "Drop files here",
    es: "Suelta los archivos aquí",
  },
  "ai-agent:ui.dropTypeRejected": {
    de: "Dieser Dateityp wird nicht unterstützt.",
    en: "This file type is not supported.",
    es: "Este tipo de archivo no es compatible.",
  },
  "ai-agent:ui.attachReading": { de: "Wird gelesen …", en: "Reading …", es: "Leyendo …" },
  "ai-agent:ui.attachReadingTimeout": {
    de: "Das Lesen der Datei dauert ungewöhnlich lange.",
    en: "Reading this file is taking unusually long.",
    es: "La lectura de este archivo está tardando más de lo normal.",
  },
  "ai-agent:ui.attachDismiss": { de: "Entfernen", en: "Remove", es: "Quitar" },

  "ai-agent:template.meta.subject": { de: "Betreff", en: "Subject", es: "Asunto" },
  "ai-agent:template.meta.previewText": {
    de: "Vorschautext",
    en: "Preview text",
    es: "Texto de vista previa",
  },
  "ai-agent:template.preview.excerpt": { de: "Ausschnitt", en: "Excerpt", es: "Extracto" },
  "ai-agent:template.publish.consequence": {
    de: "Ab sofort verwendet die App diese Fassung für alle neuen Mails. Die bisherige Fassung wird ersetzt.",
    en: "From now on the app uses this version for all new mails. The previous version is replaced.",
    es: "A partir de ahora la aplicación usa esta versión para todos los correos nuevos. La versión anterior se sustituye.",
  },
  "ai-agent:template.publish.confirm": {
    de: "Veröffentlichen",
    en: "Publish",
    es: "Publicar",
  },
  "ai-agent:template.publish.edit": {
    de: "In der Vorlage ansehen",
    en: "View in the template",
    es: "Ver en la plantilla",
  },
  "ai-agent:ui.templateImportOriginal": { de: "Original", en: "Original", es: "Original" },
  "ai-agent:ui.templateImportDraft": { de: "Entwurf", en: "Draft", es: "Borrador" },
  "ai-agent:ui.templateImportLoadPreview": {
    de: "Vorschau laden",
    en: "Load preview",
    es: "Cargar vista previa",
  },
  "ai-agent:ui.templateImportLoading": {
    de: "Wird geladen …",
    en: "Loading …",
    es: "Cargando …",
  },
  "ai-agent:ui.templateImportFailed": {
    de: "Das Bild konnte nicht geladen werden.",
    en: "The image could not be loaded.",
    es: "No se pudo cargar la imagen.",
  },
  "ai-agent:ui.templateImportKept": {
    de: "Als fester Text geblieben",
    en: "Kept as fixed text",
    es: "Se mantuvo como texto fijo",
  },
  "ai-agent:ui.templateImportNotReproducible": {
    de: "Nicht abbildbar",
    en: "Not reproducible",
    es: "No reproducible",
  },
  "ai-agent:ui.templateImportApply": {
    de: "Auf weitere Vorlagen anwenden",
    en: "Apply to more templates",
    es: "Aplicar a más plantillas",
  },
  "ai-agent:ui.templateImportApplyPrompt": {
    de: "Übertrage das Layout dieses Imports auf weitere Vorlagen und gleiche Positionen wie das Adressfeld je Vorlage an.",
    en: "Apply the layout of this import to more templates and align positions such as the address field per template.",
    es: "Aplica el diseño de esta importación a más plantillas y ajusta posiciones como el campo de dirección en cada plantilla.",
  },
  "ai-agent:ui.templateImportPrefill": {
    de: "Baue die Vorlage „{title}“ ({slug}, {locale}) aus der PDF nach, die ich anhänge.",
    en: 'Rebuild the template "{title}" ({slug}, {locale}) from the PDF I attach.',
    es: 'Reconstruye la plantilla "{title}" ({slug}, {locale}) a partir del PDF que adjunto.',
  },
  "ai-agent:ui.askInvalidRequest": {
    de: "Die Frage an den Assistenten ist leer oder unvollständig.",
    en: "The question for the assistant is empty or incomplete.",
    es: "La pregunta para el asistente está vacía o incompleta.",
  },
  "ai-agent:ui.templateImportInvalidRequest": {
    de: "Die Anfrage zum Übernehmen aus einer Vorlage ist unvollständig.",
    en: "The request to import from a template is incomplete.",
    es: "La solicitud de importar desde una plantilla está incompleta.",
  },
};
