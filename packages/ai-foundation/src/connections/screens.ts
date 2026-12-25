// The UI of AI connections: the "KI-Anbieter" list, the create/edit forms, the "Standard-Modelle"
// assignment and the SystemAdmin "KI-Plattform" keys. Built only from screen types the
// framework offers.

import {
  type ConfigEditScreenDefinition,
  createSelectField,
  createTextField,
  type EditFieldSpec,
  type EntityEditScreenDefinition,
  type FieldCondition,
  type ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  AI_CAPABILITIES,
  type AiCapability,
  AiFoundationI18nKeys,
  type CONNECTION_ERROR_REASONS,
  type CONNECTION_STATUSES,
  CONNECTIONS_SCREEN_ID,
  type ConnectionErrorDisplay,
  type ConnectionErrorReason,
  PLATFORM_SCREEN_ID,
  PLATFORM_STANDARD_MODELS_SCREEN_ID,
  STANDARD_MODELS_SCREEN_ID,
} from "../web.ts";
import { AI_CONNECTION_ENTITY } from "./entities.ts";
import { foundationConfigKeyName, OPENROUTER_BASE_URL, PLATFORM_SLOTS } from "./platform.ts";
import { PLATFORM_LOCKED_CONNECTION_VALUES } from "./standard-model-lock.ts";

const FEATURE = "ai-foundation";
const ADMIN_ACCESS = { roles: ["TenantAdmin", "SystemAdmin"] } as const;
const SYSTEM_ACCESS = { roles: ["SystemAdmin"] } as const;

export const CONNECTION_EDIT_SCREEN_ID = "connection-edit";

export const CONNECTIONS_NAV_ID = "connections";
export const STANDARD_MODELS_NAV_ID = "standard-models";
export const PLATFORM_NAV_ID = "platform";
export const PLATFORM_STANDARD_MODELS_NAV_ID = "platform-standard-models";

const isCompatible = { field: "kind", eq: "openai-compatible" } as const;
const canEditRow = { field: "canEdit", eq: true } as const;
const canRefreshRow = { field: "canRefresh", eq: true } as const;
const canManagePlatformRow = { field: "canManagePlatform", eq: true } as const;
const errorReasonPrefix = `${FEATURE}:connection.errorReason.`;

/** The translation key that words a connection error reason for the person who can fix it. */
export const connectionErrorReasonKey = (reason: ConnectionErrorReason) =>
  `${errorReasonPrefix}${reason}`;

const t = (key: string) => `${FEATURE}:${key}`;
const optionKeyPrefix = (field: string) => `${FEATURE}:connection.${field}.option:`;
const entityKindOption = `${FEATURE}:entity:${AI_CONNECTION_ENTITY}:field:kind:option:`;

const connectionList: ProjectionListScreenDefinition = {
  id: CONNECTIONS_SCREEN_ID,
  type: "projectionList",
  query: `${FEATURE}:query:list-connections`,
  columns: [
    { field: "name", label: t("connection.col.name") },
    {
      field: "kind",
      label: t("connection.col.kind"),
      renderer: { format: "enumOption", keyPrefix: optionKeyPrefix("kind") },
    },
    { field: "endpoint", label: t("connection.col.endpoint"), hideOnNarrow: true },
    {
      field: "status",
      label: t("connection.col.status"),
      renderer: { format: "enumOption", keyPrefix: optionKeyPrefix("status") },
    },
    {
      field: "errorDisplay",
      label: t("connection.col.errorReason"),
      renderer: { format: "enumOption", keyPrefix: errorReasonPrefix },
    },
    {
      field: "modelCount",
      label: t("connection.col.modelCount"),
      valueType: "number",
      hideOnNarrow: true,
    },
    {
      field: "modelsRefreshedAt",
      label: t("connection.col.modelsRefreshedAt"),
      renderer: { format: "timestamp", dateStyle: "medium", timeStyle: "short" },
      hideOnNarrow: true,
    },
  ],
  toolbarActions: [
    {
      kind: "navigate",
      id: "add",
      label: t("connection.action.add"),
      screen: CONNECTION_EDIT_SCREEN_ID,
      style: "primary",
    },
  ],
  rowActions: [
    {
      kind: "navigate",
      id: "edit",
      label: t("connection.action.edit"),
      screen: CONNECTION_EDIT_SCREEN_ID,
      entityId: "id",
      visible: canEditRow,
    },
    {
      kind: "navigate",
      id: "open-platform",
      label: t("connection.action.openPlatform"),
      screen: PLATFORM_SCREEN_ID,
      visible: canManagePlatformRow,
    },
    {
      kind: "writeHandler",
      id: "refresh",
      label: t("connection.action.refresh"),
      handler: `${FEATURE}:write:refresh-models`,
      payload: { map: { connectionId: "id" } },
      visible: canRefreshRow,
    },
    {
      kind: "writeHandler",
      id: "delete",
      label: t("connection.action.delete"),
      handler: `${FEATURE}:write:${AI_CONNECTION_ENTITY}:delete`,
      payload: { pick: ["id"] },
      confirm: t("connection.action.delete.confirm"),
      visible: canEditRow,
      style: "danger",
    },
  ],
  // The default mode wraps its link button and kebab into two lines inside the shrink-wrapped actions column.
  rowActionMode: "inline",
  defaultSort: { field: "name", dir: "asc" },
  access: { roles: ["TenantAdmin", "SystemAdmin", "User"] },
};

const connectionFieldLabels = {
  name: t("connection.field.name"),
  kind: t("connection.field.kind"),
  endpoint: t("connection.field.endpoint"),
  apiKey: t("connection.field.apiKey"),
  requireEuZdr: t("connection.field.requireEuZdr"),
};

// One form for create and edit. An Anthropic row may carry an inherited gateway address, so the
// endpoint is hidden for it but never cleared; the server keeps it unless the kind changes.
const connectionEdit: EntityEditScreenDefinition = {
  id: CONNECTION_EDIT_SCREEN_ID,
  type: "entityEdit",
  dormant: true,
  entity: AI_CONNECTION_ENTITY,
  recordTitleField: "name",
  fieldLabels: connectionFieldLabels,
  layout: {
    sections: [
      {
        title: t("connection.section.kind"),
        description: t("connection.section.kind.description"),
        fields: ["kind"],
      },
      {
        title: t("connection.section.settings"),
        description: t("connection.section.settings.description"),
        columns: 2,
        fields: [
          { field: "name", span: 2 },
          {
            field: "endpoint",
            span: 2,
            visible: isCompatible,
            required: isCompatible,
            placeholder: t("connection.field.endpoint.placeholder"),
          },
          { field: "apiKey", span: 2 },
          { field: "requireEuZdr", span: 2, visible: isCompatible },
        ],
      },
    ],
  },
  redirect: CONNECTIONS_SCREEN_ID,
  listScreenId: CONNECTIONS_SCREEN_ID,
  access: ADMIN_ACCESS,
};

const standardModelKeys: Readonly<Record<string, string>> = {
  ...Object.fromEntries(
    AI_CAPABILITIES.flatMap((capability) => [
      [`${capability}Connection`, foundationConfigKeyName(`${capability}Connection`)],
      [`${capability}Model`, foundationConfigKeyName(`${capability}Model`)],
    ]),
  ),
  speechVoice: foundationConfigKeyName("speechVoice"),
  defaultEffort: foundationConfigKeyName("defaultEffort"),
  defaultMaxTokens: foundationConfigKeyName("defaultMaxTokens"),
  monthlyTranscriptionSeconds: foundationConfigKeyName("monthlyTranscriptionSeconds"),
};

function lockedWhenConnectionIsPlatform(connectionField: string): FieldCondition {
  return { field: connectionField, in: PLATFORM_LOCKED_CONNECTION_VALUES };
}

function modelFieldLockedOnPlatform(capability: AiCapability): EditFieldSpec {
  return {
    field: `${capability}Model`,
    span: 2,
    readOnly: lockedWhenConnectionIsPlatform(`${capability}Connection`),
  };
}

// One builder for both screens: a tenant's own choice and the system-wide default differ only in
// scope, who may open it, the platform-only pickers and the locks that exist per tenant.
function buildStandardModelsScreen(options: {
  readonly id: string;
  readonly scope: "tenant" | "system";
  readonly description: string;
}): ConfigEditScreenDefinition {
  const isSystemDefault = options.scope === "system";
  const platformOnly: Record<string, boolean> = isSystemDefault ? { platformOnly: true } : {};
  return {
    id: options.id,
    type: "configEdit",
    scope: options.scope,
    description: options.description,
    configKeys: Object.fromEntries(
      Object.entries(standardModelKeys).filter(
        ([field]) => !(isSystemDefault && field === "monthlyTranscriptionSeconds"),
      ),
    ),
    fields: {
      ...Object.fromEntries(
        AI_CAPABILITIES.flatMap((capability) => [
          [
            `${capability}Connection`,
            createSelectField({
              options: [],
              optionsQuery: `${FEATURE}:query:connection-options`,
              optionsQueryPayload: {
                capability,
                ...platformOnly,
              },
            }),
          ],
          [
            `${capability}Model`,
            createSelectField({
              options: [],
              optionsQuery: `${FEATURE}:query:model-options`,
              optionsQueryPayload: {
                capability,
                connectionId: { field: `${capability}Connection` },
                ...platformOnly,
              },
            }),
          ],
        ]),
      ),
      speechVoice: createTextField({ personal: false, reason: "provider_voice_name" }),
      defaultEffort: { type: "select", options: ["low", "medium", "high"] },
      defaultMaxTokens: { type: "number" },
      ...(!isSystemDefault && { monthlyTranscriptionSeconds: { type: "number" } }),
    },
    fieldLabels: {
      ...Object.fromEntries(
        AI_CAPABILITIES.flatMap((capability) => [
          [`${capability}Connection`, t("standard.field.connection")],
          [`${capability}Model`, t("standard.field.model")],
        ]),
      ),
      speechVoice: t("standard.field.speechVoice"),
      defaultEffort: "ai-foundation.defaultEffort",
      defaultMaxTokens: "ai-foundation.defaultMaxTokens",
      ...(!isSystemDefault && {
        monthlyTranscriptionSeconds: "ai-foundation.monthlyTranscriptionSeconds",
      }),
    },
    layout: {
      sections: [
        ...AI_CAPABILITIES.map((capability) => ({
          title: t(`standard.capability.${capability}`),
          description: t(`standard.capability.${capability}.description`),
          columns: 2,
          // Config forms lay fields out as a flex-wrap flow where `columns` is ignored and a select
          // is as wide as its content (its hint text included), so the pair stacked or sat side by
          // side depending on the hint. Full-width cells make every section stack the same way.
          fields: [
            { field: `${capability}Connection`, span: 2 },
            isSystemDefault
              ? { field: `${capability}Model`, span: 2 }
              : modelFieldLockedOnPlatform(capability),
            ...(capability === "speech" ? [{ field: "speechVoice", span: 2 }] : []),
          ],
        })),
        {
          title: t("standard.section.advanced"),
          columns: 2,
          fields: [
            isSystemDefault
              ? "defaultEffort"
              : {
                  field: "defaultEffort",
                  readOnly: lockedWhenConnectionIsPlatform("textConnection"),
                },
            "defaultMaxTokens",
            ...(isSystemDefault ? [] : ["monthlyTranscriptionSeconds"]),
          ],
        },
      ],
    },
    access: isSystemDefault ? SYSTEM_ACCESS : ADMIN_ACCESS,
  };
}

const standardModels = buildStandardModelsScreen({
  id: STANDARD_MODELS_SCREEN_ID,
  scope: "tenant",
  description: t("standard.description"),
});

const platformStandardModels = buildStandardModelsScreen({
  id: PLATFORM_STANDARD_MODELS_SCREEN_ID,
  scope: "system",
  description: t("platformStandard.description"),
});

const PLATFORM_LIMIT_FIELDS = [
  "platformMonthlyTokens",
  "platformMonthlyTranscriptionSeconds",
  "platformMonthlySpeechCharacters",
] as const;

const platformKeys: Readonly<Record<string, string>> = Object.fromEntries([
  ...PLATFORM_SLOTS.flatMap((slot) => [
    [slot.apiKeyConfig, foundationConfigKeyName(slot.apiKeyConfig)],
    [slot.endpointConfig, foundationConfigKeyName(slot.endpointConfig)],
  ]),
  ...PLATFORM_LIMIT_FIELDS.map((field) => [field, foundationConfigKeyName(field)]),
]);

const platformScreen: ConfigEditScreenDefinition = {
  id: PLATFORM_SCREEN_ID,
  type: "configEdit",
  scope: "system",
  description: t("platform.description"),
  configKeys: platformKeys,
  fields: {
    ...Object.fromEntries(
      PLATFORM_SLOTS.flatMap((slot) => [
        [
          slot.apiKeyConfig,
          createTextField({
            format: "password",
            sensitive: true,
            personal: false,
            reason: "provider_api_key_input",
          }),
        ],
        [
          slot.endpointConfig,
          createTextField({ format: "url", personal: false, reason: "provider_endpoint_url" }),
        ],
      ]),
    ),
    ...Object.fromEntries(PLATFORM_LIMIT_FIELDS.map((field) => [field, { type: "number" }])),
  },
  fieldLabels: {
    ...Object.fromEntries(
      PLATFORM_SLOTS.flatMap((slot) => [
        [slot.apiKeyConfig, t("platform.field.apiKey")],
        [slot.endpointConfig, t("platform.field.endpoint")],
      ]),
    ),
    ...Object.fromEntries(
      PLATFORM_LIMIT_FIELDS.map((field) => [field, t(`platform.field.${field}`)]),
    ),
  },
  layout: {
    sections: [
      ...PLATFORM_SLOTS.map((slot) => ({
        title: t(`platform.slot.${slot.id.replace("platform:", "")}`),
        columns: 2,
        fields: [slot.apiKeyConfig, slot.endpointConfig],
      })),
      {
        title: t("platform.limits"),
        description: t("platform.limits.description"),
        columns: 2,
        fields: [...PLATFORM_LIMIT_FIELDS],
      },
    ],
  },
  access: SYSTEM_ACCESS,
};

export const connectionScreens = [
  connectionList,
  connectionEdit,
  standardModels,
  platformStandardModels,
  platformScreen,
] as const;

export const connectionNavs = [
  {
    id: CONNECTIONS_NAV_ID,
    label: t("nav.connections"),
    icon: "server",
    screen: `${FEATURE}:screen:${CONNECTIONS_SCREEN_ID}`,
    order: 31,
    access: ADMIN_ACCESS,
  },
  {
    id: STANDARD_MODELS_NAV_ID,
    label: t("nav.standardModels"),
    icon: "settings",
    screen: `${FEATURE}:screen:${STANDARD_MODELS_SCREEN_ID}`,
    order: 32,
    access: ADMIN_ACCESS,
  },
  {
    id: PLATFORM_STANDARD_MODELS_NAV_ID,
    label: t("nav.platformStandardModels"),
    icon: "settings",
    screen: `${FEATURE}:screen:${PLATFORM_STANDARD_MODELS_SCREEN_ID}`,
    order: 32.5,
    access: SYSTEM_ACCESS,
  },
  {
    id: PLATFORM_NAV_ID,
    label: t("nav.platform"),
    icon: "lock",
    screen: `${FEATURE}:screen:${PLATFORM_SCREEN_ID}`,
    order: 33,
    access: SYSTEM_ACCESS,
  },
] as const;

const both = (en: string, de: string, es: string) => ({ en, de, es });

const capabilityCopy: Readonly<
  Record<
    AiCapability,
    { en: string; de: string; es: string; descEn: string; descDe: string; descEs: string }
  >
> = {
  text: {
    en: "Text",
    de: "Text",
    descEn: "Assistant, prompts, drafts",
    descDe: "Assistent, Prompts, Entwürfe",
    es: "Texto",
    descEs: "Asistente, prompts, borradores",
  },
  image: {
    en: "Images",
    de: "Bilder",
    descEn: "Read text and details from photos",
    descDe: "Text und Details aus Fotos lesen",
    es: "Imágenes",
    descEs: "Leer texto y detalles de fotos",
  },
  transcription: {
    en: "Dictation",
    de: "Diktat",
    descEn: "Microphone in the assistant",
    descDe: "Mikrofon im Assistenten",
    es: "Dictado",
    descEs: "Micrófono en el asistente",
  },
  speech: {
    en: "Read aloud",
    de: "Vorlesen",
    descEn: "Read the assistant's answers aloud",
    descDe: "Antworten des Assistenten vorlesen",
    es: "Leer en voz alta",
    descEs: "Leer en voz alta las respuestas del asistente",
  },
};

const statusCopy = {
  connected: both("Connected", "Verbunden", "Conectado"),
  error: both("Error", "Fehler", "Error"),
  unchecked: both("Unchecked", "Ungeprüft", "Sin comprobar"),
} satisfies Record<(typeof CONNECTION_STATUSES)[number], { en: string; de: string; es: string }>;

const platformStandardModelsTitle = both(
  "Platform standard models",
  "Plattform-Standardmodelle",
  "Modelos estándar de la plataforma",
);

const errorReasonCopy = {
  euZdrEndpointNotAllowed: both(
    "EU/ZDR is required, but the address is not an EU endpoint. In AI platform, clear the OpenRouter address or set it to https://eu.openrouter.ai/api/v1",
    "EU/ZDR ist Pflicht, die Adresse ist kein EU-Endpunkt. In KI-Plattform die OpenRouter-Adresse leeren oder auf https://eu.openrouter.ai/api/v1 setzen",
    "Se exige UE/ZDR, pero la dirección no es un endpoint de la UE. En Plataforma de IA, vacía la dirección de OpenRouter o ponla en https://eu.openrouter.ai/api/v1",
  ),
  keyMissing: both("No API key stored", "Kein API-Schlüssel hinterlegt", "No hay clave de API"),
  keyRejected: both(
    "The provider rejects the key",
    "Der Anbieter lehnt den Schlüssel ab",
    "El proveedor rechaza la clave",
  ),
  endpointInvalid: both(
    "The address is invalid",
    "Die Adresse ist ungültig",
    "La dirección no es válida",
  ),
  unreachable: both(
    "Provider not reachable",
    "Anbieter nicht erreichbar",
    "Proveedor no accesible",
  ),
  listingFailed: both(
    "The model list could not be loaded",
    "Die Modellliste konnte nicht geladen werden",
    "No se pudo cargar la lista de modelos",
  ),
} satisfies Record<
  (typeof CONNECTION_ERROR_REASONS)[number],
  { en: string; de: string; es: string }
>;

const errorReasonByOperatorCopy = {
  euZdrEndpointNotAllowedByOperator: both(
    "EU/ZDR is required, but the platform address is not an EU endpoint. The operator has to fix this",
    "EU/ZDR ist Pflicht, die Plattform-Adresse ist kein EU-Endpunkt. Das muss der Betreiber beheben",
    "Se exige UE/ZDR, pero la dirección de la plataforma no es un endpoint de la UE. Debe corregirlo el operador",
  ),
  keyMissingByOperator: both(
    "No API key is stored for this platform connection. The operator has to fix this",
    "Für diese Plattform-Verbindung ist kein API-Schlüssel hinterlegt. Das muss der Betreiber beheben",
    "No hay clave de API para esta conexión de la plataforma. Debe corregirlo el operador",
  ),
  keyRejectedByOperator: both(
    "The provider rejects the platform key. The operator has to fix this",
    "Der Anbieter lehnt den Plattform-Schlüssel ab. Das muss der Betreiber beheben",
    "El proveedor rechaza la clave de la plataforma. Debe corregirlo el operador",
  ),
  endpointInvalidByOperator: both(
    "The platform address is invalid. The operator has to fix this",
    "Die Plattform-Adresse ist ungültig. Das muss der Betreiber beheben",
    "La dirección de la plataforma no es válida. Debe corregirlo el operador",
  ),
  unreachableByOperator: both(
    "The provider is not reachable. The operator has to fix this",
    "Der Anbieter ist nicht erreichbar. Das muss der Betreiber beheben",
    "El proveedor no es accesible. Debe corregirlo el operador",
  ),
  listingFailedByOperator: both(
    "The model list could not be loaded. The operator has to fix this",
    "Die Modellliste konnte nicht geladen werden. Das muss der Betreiber beheben",
    "No se pudo cargar la lista de modelos. Debe corregirlo el operador",
  ),
} satisfies Record<
  Exclude<ConnectionErrorDisplay, ConnectionErrorReason>,
  { en: string; de: string; es: string }
>;

export const connectionTranslations = {
  [`screen:${CONNECTIONS_SCREEN_ID}.title`]: both(
    "AI providers",
    "KI-Anbieter",
    "Proveedores de IA",
  ),
  [`screen:${CONNECTION_EDIT_SCREEN_ID}.title`]: both("Provider", "Anbieter", "Proveedor"),
  [`screen:${CONNECTION_EDIT_SCREEN_ID}.create.title`]: both(
    "New provider",
    "Neuer Anbieter",
    "Nuevo proveedor",
  ),
  [`screen:${CONNECTION_EDIT_SCREEN_ID}.edit.title`]: both(
    "Edit provider",
    "Anbieter bearbeiten",
    "Editar proveedor",
  ),
  [`screen:${STANDARD_MODELS_SCREEN_ID}.title`]: both(
    "Standard models",
    "Standard-Modelle",
    "Modelos estándar",
  ),
  [`screen:${PLATFORM_SCREEN_ID}.title`]: both("AI platform", "KI-Plattform", "Plataforma de IA"),
  [t("nav.connections")]: both("AI providers", "KI-Anbieter", "Proveedores de IA"),
  [t("nav.standardModels")]: both("Standard models", "Standard-Modelle", "Modelos estándar"),
  [t("nav.platform")]: both("AI platform", "KI-Plattform", "Plataforma de IA"),
  [t("nav.platformStandardModels")]: both(
    "Platform models",
    "Plattform-Modelle",
    "Modelos de plataforma",
  ),
  [`screen:${PLATFORM_STANDARD_MODELS_SCREEN_ID}.title`]: platformStandardModelsTitle,
  [t("platformStandard.description")]: both(
    "Applies to every tenant that has chosen nothing itself. A tenant with its own choice overrides it; environment variables only apply when nothing is set here.",
    "Gilt für jeden Mandanten, der selbst nichts gewählt hat. Ein Mandant mit eigener Auswahl überschreibt das, Umgebungsvariablen gelten nur, wenn hier nichts steht.",
    "Se aplica a cada organización que no ha elegido nada. Una organización con elección propia lo sobrescribe; las variables de entorno solo valen si aquí no hay nada.",
  ),
  [t("connection.col.name")]: both("Name", "Name", "Nombre"),
  [t("connection.col.kind")]: both("Type", "Typ", "Tipo"),
  [t("connection.col.endpoint")]: both("Address", "Adresse", "Dirección"),
  [t("connection.col.status")]: both("Status", "Status", "Estado"),
  [t("connection.col.errorReason")]: both("Problem", "Problem", "Problema"),
  [t("connection.action.openPlatform")]: both(
    "Open AI platform",
    "KI-Plattform öffnen",
    "Abrir plataforma de IA",
  ),
  ...Object.fromEntries(
    Object.entries({ ...errorReasonCopy, ...errorReasonByOperatorCopy }).map(([reason, copy]) => [
      `${errorReasonPrefix}${reason}`,
      copy,
    ]),
  ),
  [t("connection.col.modelCount")]: both("Models", "Modelle", "Modelos"),
  [t("connection.col.modelsRefreshedAt")]: both(
    "Models refreshed",
    "Modelle aktualisiert",
    "Modelos actualizados",
  ),
  [t("connection.action.add")]: both("Add provider", "Anbieter hinzufügen", "Añadir proveedor"),
  [t("connection.action.edit")]: both("Edit", "Bearbeiten", "Editar"),
  [t("connection.action.refresh")]: both("Refresh now", "Jetzt aktualisieren", "Actualizar ahora"),
  [t("connection.action.delete")]: both("Delete", "Löschen", "Eliminar"),
  [t("connection.action.delete.confirm")]: both(
    "Delete this provider and its API key? Functions that use it stop working until another provider is chosen.",
    "Diesen Anbieter samt API-Schlüssel löschen? Funktionen, die ihn nutzen, laufen erst wieder, wenn ein anderer Anbieter gewählt ist.",
    "¿Eliminar este proveedor y su clave de API? Las funciones que lo usan dejan de funcionar hasta que se elija otro proveedor.",
  ),
  [t("connection.section.kind")]: both("Provider type", "Art des Anbieters", "Tipo de proveedor"),
  [t("connection.section.kind.description")]: both(
    "OpenAI-compatible fits OpenRouter and any service with the same interface.",
    "OpenAI-kompatibel passt für OpenRouter und jeden Dienst mit derselben Schnittstelle.",
    "Compatible con OpenAI sirve para OpenRouter y cualquier servicio con la misma interfaz.",
  ),
  [t("connection.section.settings")]: both("Settings", "Einstellungen", "Ajustes"),
  [t("connection.section.settings.description")]: both(
    "The key is stored encrypted and never shown again. Leave it empty to keep the stored key.",
    "Der Schlüssel wird verschlüsselt gespeichert und nicht wieder angezeigt. Leer lassen, um den gespeicherten Schlüssel zu behalten.",
    "La clave se almacena cifrada y no se vuelve a mostrar. Déjala vacía para conservar la clave almacenada.",
  ),
  [t("connection.field.name")]: both("Name", "Name", "Nombre"),
  [t("connection.field.kind")]: both("Type", "Typ", "Tipo"),
  [t("connection.field.endpoint")]: both("Address", "Adresse", "Dirección"),
  [t("connection.field.endpoint.placeholder")]: both(
    OPENROUTER_BASE_URL,
    OPENROUTER_BASE_URL,
    OPENROUTER_BASE_URL,
  ),
  [t("connection.field.apiKey")]: both("API key", "API-Schlüssel", "Clave de API"),
  [t("connection.field.requireEuZdr")]: both(
    "EU only, zero data retention",
    "Nur EU, keine Datenspeicherung",
    "Solo UE, sin retención de datos",
  ),
  [`${optionKeyPrefix("kind")}anthropic`]: both("Anthropic", "Anthropic", "Anthropic"),
  [`${optionKeyPrefix("kind")}openai`]: both("OpenAI", "OpenAI", "OpenAI"),
  [`${optionKeyPrefix("kind")}openai-compatible`]: both(
    "OpenAI-compatible",
    "OpenAI-kompatibel",
    "Compatible con OpenAI",
  ),
  ...Object.fromEntries(
    Object.entries(statusCopy).map(([status, copy]) => [
      `${optionKeyPrefix("status")}${status}`,
      copy,
    ]),
  ),
  [`${entityKindOption}anthropic`]: both("Anthropic", "Anthropic", "Anthropic"),
  [`${entityKindOption}openai`]: both("OpenAI", "OpenAI", "OpenAI"),
  [`${entityKindOption}openai-compatible`]: both(
    "OpenAI-compatible",
    "OpenAI-kompatibel",
    "Compatible con OpenAI",
  ),
  [AiFoundationI18nKeys.apiKeyRequiredOnAddressChange]: both(
    "Enter the key again when the address or type changes.",
    "Bei geänderter Adresse oder geändertem Typ den Schlüssel neu eingeben.",
    "Vuelve a introducir la clave cuando cambie la dirección o el tipo.",
  ),
  [AiFoundationI18nKeys.standardModelLockedOnPlatform]: both(
    "On a platform connection the operator sets model and effort. Choose your own connection to change them.",
    "Modell und Denkaufwand legt bei einer Plattform-Verbindung der Betreiber fest. Wähle eine eigene Verbindung, um sie zu ändern.",
    "Con una conexión de la plataforma, el operador define el modelo y el esfuerzo. Elige una conexión propia para cambiarlos.",
  ),
  [AiFoundationI18nKeys.systemDefaultNotPlatformConnection]: both(
    "The platform default can only be a platform connection or a connection without a key, not a tenant's own connection.",
    "Der Plattform-Standard kann nur eine Plattform-Verbindung oder eine Verbindung ohne Schlüssel sein, keine eigene Verbindung eines Mandanten.",
    "El valor predeterminado de la plataforma solo puede ser una conexión de la plataforma o una conexión sin clave, no la conexión propia de un inquilino.",
  ),
  [t("standard.description")]: both(
    "Applies to all functions, e.g. the AI assistant. Individual prompts can differ. With a platform connection the operator sets model and effort.",
    "Gilt für alle Funktionen, z. B. den KI-Assistenten. Einzelne Prompts können abweichen. Bei einer Plattform-Verbindung legt der Betreiber Modell und Aufwand fest.",
    "Se aplica a todas las funciones, p. ej. el asistente de IA. Cada prompt puede diferir. Con una conexión de la plataforma, el operador define el modelo y el esfuerzo.",
  ),
  [t("standard.field.connection")]: both("Connection", "Verbindung", "Conexión"),
  [t("standard.field.model")]: both("Model", "Modell", "Modelo"),
  [t("standard.field.speechVoice")]: both("Voice", "Stimme", "Voz"),
  [t("standard.section.advanced")]: both("Advanced", "Erweitert", "Avanzado"),
  ...Object.fromEntries(
    AI_CAPABILITIES.flatMap((capability) => {
      const copy = capabilityCopy[capability];
      return [
        [t(`standard.capability.${capability}`), both(copy.en, copy.de, copy.es)],
        [
          t(`standard.capability.${capability}.description`),
          both(copy.descEn, copy.descDe, copy.descEs),
        ],
      ];
    }),
  ),
  [t("platform.description")]: both(
    "Keys the platform provides to every tenant. A provider appears for tenants only once its key is set.",
    "Schlüssel, die die Plattform allen Mandanten bereitstellt. Ein Anbieter erscheint für Mandanten erst, wenn sein Schlüssel gesetzt ist.",
    "Claves que la plataforma ofrece a todas las organizaciones. Un proveedor solo aparece para las organizaciones cuando su clave está establecida.",
  ),
  [t("platform.field.apiKey")]: both("API key", "API-Schlüssel", "Clave de API"),
  [t("platform.field.endpoint")]: both(
    "Address (optional)",
    "Adresse (optional)",
    "Dirección (opcional)",
  ),
  [t("platform.limits")]: both(
    "Monthly limit per tenant (platform key)",
    "Monatslimit pro Mandant (Plattform-Schlüssel)",
    "Límite mensual por organización (clave de la plataforma)",
  ),
  [t("platform.limits.description")]: both(
    "Applies to tenants without their own key. A tenant can only lower its limit.",
    "Gilt für Mandanten ohne eigenen Schlüssel. Ein Mandant kann sein Limit nur senken.",
    "Se aplica a las organizaciones sin clave propia. Una organización solo puede reducir su límite.",
  ),
  [t("platform.field.platformMonthlyTokens")]: both(
    "Text and images (tokens/month)",
    "Text und Bilder (Tokens/Monat)",
    "Texto e imágenes (tokens/mes)",
  ),
  [t("platform.field.platformMonthlyTranscriptionSeconds")]: both(
    "Dictation (seconds/month)",
    "Diktat (Sekunden/Monat)",
    "Dictado (segundos/mes)",
  ),
  [t("platform.field.platformMonthlySpeechCharacters")]: both(
    "Read aloud (characters/month)",
    "Vorlesen (Zeichen/Monat)",
    "Lectura en voz alta (caracteres/mes)",
  ),
  [t("platform.slot.anthropic")]: both("Anthropic", "Anthropic", "Anthropic"),
  [t("platform.slot.openai-compat")]: both("OpenAI", "OpenAI", "OpenAI"),
  [t("platform.slot.openrouter")]: both("OpenRouter", "OpenRouter", "OpenRouter"),
} satisfies Record<string, { en: string; de: string; es: string }>;
