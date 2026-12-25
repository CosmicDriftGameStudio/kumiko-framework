import type { AiCapability } from "../web.ts";

export const AI_PROBE_KEYS = {
  area: "ai-foundation:probe.area",
  connectionsLabel: "ai-foundation:probe.connections.label",
  connection: "ai-foundation:probe.connection",
  platformLabel: "ai-foundation:probe.platform-connections.label",
  platformConnection: "ai-foundation:probe.platform-connection",
  listed: "ai-foundation:probe.connection.listed",
  noListing: "ai-foundation:probe.connection.no-listing",
  standardModelsLabel: "ai-foundation:probe.standard-models.label",
  modelAvailable: "ai-foundation:probe.standard-models.available",
  modelGone: "ai-foundation:probe.standard-models.gone",
  modelNotChosen: "ai-foundation:probe.standard-models.not-chosen",
  noProvider: "ai-foundation:probe.standard-models.no-provider",
  notInTier: "ai-foundation:probe.standard-models.not-in-tier",
  extractLabel: "ai-foundation:probe.extract-test-invoice.label",
  extractOk: "ai-foundation:probe.extract-test-invoice.ok",
  extractNotConfigured: "ai-foundation:probe.extract-test-invoice.not-configured",
  extractMismatch: "ai-foundation:probe.extract-test-invoice.mismatch",
  extractUnmetered: "ai-foundation:probe.extract-test-invoice.unmetered",
} as const;

export const standardModelTargetKey = (capability: AiCapability) =>
  `ai-foundation:probe.standard-models.target.${capability}`;

const both = (en: string, de: string, es: string) => ({ en, de, es });

export const aiProbeTranslations = {
  [AI_PROBE_KEYS.area]: both("AI", "KI", "IA"),
  [AI_PROBE_KEYS.connectionsLabel]: both("AI providers", "KI-Anbieter", "Proveedores de IA"),
  [AI_PROBE_KEYS.connection]: both("Provider {name}", "Anbieter {name}", "Proveedor {name}"),
  [AI_PROBE_KEYS.platformLabel]: both(
    "AI platform connections",
    "KI-Plattform-Verbindungen",
    "Conexiones de la plataforma de IA",
  ),
  [AI_PROBE_KEYS.platformConnection]: both(
    "Platform connection {name}",
    "Plattform-Verbindung {name}",
    "Conexión de la plataforma {name}",
  ),
  [AI_PROBE_KEYS.listed]: both(
    "Reachable, {count} models listed",
    "Erreichbar, {count} Modelle gelistet",
    "Accesible, {count} modelos listados",
  ),
  [AI_PROBE_KEYS.noListing]: both(
    "This provider offers no model list",
    "Dieser Anbieter bietet keine Modellliste",
    "Este proveedor no ofrece una lista de modelos",
  ),
  [AI_PROBE_KEYS.standardModelsLabel]: both(
    "Standard models",
    "Standard-Modelle",
    "Modelos estándar",
  ),
  [standardModelTargetKey("text")]: both(
    "Standard model for text",
    "Standard-Modell für Text",
    "Modelo estándar para texto",
  ),
  [standardModelTargetKey("image")]: both(
    "Standard model for images",
    "Standard-Modell für Bilder",
    "Modelo estándar para imágenes",
  ),
  [standardModelTargetKey("transcription")]: both(
    "Standard model for dictation",
    "Standard-Modell für Diktat",
    "Modelo estándar para dictado",
  ),
  [standardModelTargetKey("speech")]: both(
    "Standard model for read-aloud",
    "Standard-Modell für Vorlesen",
    "Modelo estándar para lectura en voz alta",
  ),
  [AI_PROBE_KEYS.modelAvailable]: both(
    "Model is offered by the provider",
    "Modell wird vom Anbieter angeboten",
    "El proveedor ofrece el modelo",
  ),
  [AI_PROBE_KEYS.modelGone]: both(
    "The model is no longer offered by the provider",
    "Das Modell ist beim Anbieter nicht mehr vorhanden",
    "El proveedor ya no ofrece el modelo",
  ),
  [AI_PROBE_KEYS.modelNotChosen]: both(
    "No model chosen",
    "Kein Modell gewählt",
    "Ningún modelo elegido",
  ),
  [AI_PROBE_KEYS.noProvider]: both(
    "The provider type of this connection is not installed",
    "Der Anbietertyp dieser Verbindung ist nicht installiert",
    "El tipo de proveedor de esta conexión no está instalado",
  ),
  [AI_PROBE_KEYS.notInTier]: both(
    "The model is not enabled for this plan",
    "Das Modell ist für diesen Tarif nicht freigegeben",
    "El modelo no está habilitado para este plan",
  ),
  [AI_PROBE_KEYS.extractLabel]: both(
    "AI extraction of a test invoice",
    "KI-Auslesen einer Testrechnung",
    "Lectura de una factura de prueba con IA",
  ),
  [AI_PROBE_KEYS.extractNotConfigured]: both(
    "No text provider set up",
    "Kein Text-Anbieter eingerichtet",
    "Ningún proveedor de texto configurado",
  ),
  [AI_PROBE_KEYS.extractOk]: both(
    "The test invoice was read correctly",
    "Die Testrechnung wurde richtig ausgelesen",
    "La factura de prueba se leyó correctamente",
  ),
  [AI_PROBE_KEYS.extractMismatch]: both(
    "The answer differs from the test invoice",
    "Die Antwort weicht von der Testrechnung ab",
    "La respuesta difiere de la factura de prueba",
  ),
  [AI_PROBE_KEYS.extractUnmetered]: both(
    "Runs on the platform connection, which this app does not meter; a test run is therefore not offered",
    "Läuft über die Plattform-Verbindung, die diese App nicht abrechnet; ein Testlauf wird deshalb nicht angeboten",
    "Funciona con la conexión de la plataforma, que esta aplicación no contabiliza; por eso no se ofrece una prueba",
  ),
} as const;
