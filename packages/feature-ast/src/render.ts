// Pattern → TS-Source renderer. Produces canonical Object-Form for every
// FeaturePattern kind: a single object-literal argument per r.* call.
// Output is biome-format-stable so consumers can write the file directly
// without an extra format pass.
//
// **Source-of-Truth Contract:**
//   - Static patterns (entity, nav, config, etc.) round-trip cleanly:
//     parse → render → parse yields the same patterns.
//   - Mixed patterns (writeHandler, hook, screen) embed the original
//     source-text of opaque bodies (handler/fn/closure) verbatim via
//     SourceLocation.raw — the renderer doesn't re-print closure code.
//   - Patterns carrying a RawRefSentinel value (e.g. entity/metric/secret
//     `definition`/`options`) or a `*NameRaw` identifier reference
//     (useExtension/defineEvent/extendsRegistrar) fall back to positional-arg
//     form instead of Object-Form, since the raw source text can't be spread
//     into a merged object literal without losing its verbatim-ness.
//   - Comments inside an existing pattern are NOT preserved (Designer
//     edits via forms; for AI generation the output is fresh anyway).
//
// **Schema-Version-Header:** every renderFeatureFile output starts with
// `// kumiko-feature-version: 1`. Future format bumps run a dedicated
// migrator over the version comment.

import { isRawRefSentinel } from "./extractors/shared.ts";
import type {
  AuthClaimsPattern,
  ClaimKeyPattern,
  ConfigPattern,
  DefineEventPattern,
  DescribePattern,
  EntityPattern,
  EnvSchemaPattern,
  ExposesApiPattern,
  ExtendsRegistrarPattern,
  FeaturePattern,
  FeaturePatternKind,
  FeaturePatternOfKind,
  HookPattern,
  HttpRoutePattern,
  JobPattern,
  MetricPattern,
  MultiStreamProjectionPattern,
  NavPattern,
  NotificationPattern,
  OptionalRequiresPattern,
  ProjectionPattern,
  QueryHandlerPattern,
  ReadsConfigPattern,
  ReferenceDataPattern,
  RelationPattern,
  RequiresPattern,
  ScreenPattern,
  SecretNamespacePattern,
  SecretPattern,
  StreamHandlerPattern,
  SystemScopePattern,
  ToggleablePattern,
  TranslationsPattern,
  TreeActionsPattern,
  UiHintsPattern,
  UnknownPattern,
  UseExtensionPattern,
  UsesApiPattern,
  WorkspacePattern,
  WriteHandlerPattern,
} from "./patterns.ts";
import { SCREEN_OPAQUE_MARKER } from "./patterns.ts";

export const FEATURE_FILE_VERSION = 1 as const;
export const VERSION_HEADER = `// kumiko-feature-version: ${FEATURE_FILE_VERSION}`;

/**
 * Render a single FeaturePattern back to TypeScript source — a `r.<kind>(...)`
 * call in canonical Object-Form. The result is a single statement WITHOUT a
 * trailing newline; callers compose statements with their own joiner.
 */
export function renderPattern(pattern: FeaturePattern): string {
  return renderPatternOfKind(pattern.kind, pattern);
}

type PatternRenderers = {
  readonly [K in FeaturePatternKind]: (pattern: FeaturePatternOfKind[K]) => string;
};

const PATTERN_RENDERERS: PatternRenderers = {
  requires: renderRequires,
  optionalRequires: renderOptionalRequires,
  readsConfig: renderReadsConfig,
  systemScope: renderSystemScope,
  toggleable: renderToggleable,
  describe: renderDescribe,
  uiHints: renderUiHints,
  entity: renderEntity,
  relation: renderRelation,
  nav: renderNav,
  workspace: renderWorkspace,
  config: renderConfig,
  translations: renderTranslations,
  metric: renderMetric,
  secret: renderSecret,
  secretNamespace: renderSecretNamespace,
  claimKey: renderClaimKey,
  referenceData: renderReferenceData,
  useExtension: renderUseExtension,
  screen: renderScreen,
  writeHandler: renderWriteHandler,
  queryHandler: renderQueryHandler,
  streamHandler: renderStreamHandler,
  hook: renderHook,
  job: renderJob,
  notification: renderNotification,
  authClaims: renderAuthClaims,
  httpRoute: renderHttpRoute,
  projection: renderProjection,
  multiStreamProjection: renderMultiStreamProjection,
  defineEvent: renderDefineEvent,
  extendsRegistrar: renderExtendsRegistrar,
  usesApi: renderUsesApi,
  exposesApi: renderExposesApi,
  treeActions: renderTreeActions,
  envSchema: renderEnvSchema,
  unknown: renderUnknown,
};

function renderPatternOfKind<K extends FeaturePatternKind>(
  kind: K,
  pattern: FeaturePatternOfKind[K],
): string {
  return PATTERN_RENDERERS[kind](pattern);
}

// =============================================================================
// JSON-Like Value Renderer — emits TypeScript-source-compatible literals.
// Used for declarative pattern bodies (entity definitions, config keys, etc.).
// =============================================================================

/**
 * Threshold above which a single-line array/object renders multi-line.
 * Biome's default print-width is 100 columns; we leave a margin so a
 * pattern at indent=4 still fits before wrapping. Short arrays/objects
 * stay on one line, long ones go multi-line — biome-stable in both.
 */
const SINGLE_LINE_WIDTH = 80;

/**
 * Render a JSON-compatible value as TypeScript source. Matches what
 * `readDataLiteralNode` accepts on the parser side: strings, numbers,
 * booleans, null, arrays, plain objects. Unsupported values (functions,
 * undefined) throw — they should never reach here for a static pattern.
 *
 * Keys are quoted only when they are not valid JS identifiers. The
 * renderer prefers single-line output for short arrays/objects (≤80
 * chars including indent and no nested newlines) and falls back to
 * multi-line otherwise — biome-stable in both branches.
 */
export function renderValue(value: unknown, indent = 0): string {
  if (isRawRefSentinel(value)) return value.__raw;
  if (value === null) return "null";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    const items = value.map((v) => renderValue(v, indent + 2));
    const singleLine = `[${items.join(", ")}]`;
    return fitsOneLine(singleLine, indent) ? singleLine : renderMultiLine("[", items, "]", indent);
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return "{}";
    const items = entries.map(([k, v]) => `${renderKey(k)}: ${renderValue(v, indent + 2)}`);
    const singleLine = `{ ${items.join(", ")} }`;
    return fitsOneLine(singleLine, indent) ? singleLine : renderMultiLine("{", items, "}", indent);
  }
  throw new Error(`renderValue: unsupported type for value ${String(value)}`);
}

function fitsOneLine(text: string, indent: number): boolean {
  return text.length + indent <= SINGLE_LINE_WIDTH && !text.includes("\n");
}

function renderMultiLine(
  open: string,
  items: readonly string[],
  close: string,
  indent: number,
): string {
  const inner = items.map((item) => `${spaces(indent + 2)}${item}`).join(",\n");
  return `${open}\n${inner},\n${spaces(indent)}${close}`;
}

const VALID_IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function renderKey(key: string): string {
  return VALID_IDENT.test(key) ? key : JSON.stringify(key);
}

function spaces(n: number): string {
  return " ".repeat(n);
}

// =============================================================================
// Static patterns
// =============================================================================

function renderRequires(p: RequiresPattern): string {
  return `r.requires({ features: ${renderValue([...p.featureNames])} });`;
}

function renderOptionalRequires(p: OptionalRequiresPattern): string {
  return `r.optionalRequires({ features: ${renderValue([...p.featureNames])} });`;
}

function renderReadsConfig(p: ReadsConfigPattern): string {
  return `r.readsConfig({ keys: ${renderValue([...p.qualifiedKeys])} });`;
}

function renderSystemScope(_p: SystemScopePattern): string {
  return "r.systemScope();";
}

function renderToggleable(p: ToggleablePattern): string {
  return `r.toggleable({ default: ${p.default} });`;
}

function renderDescribe(p: DescribePattern): string {
  return `r.describe(${JSON.stringify(p.text)});`;
}

function renderEntity(p: EntityPattern): string {
  // A whole-value raw-ref (`eventEntity`) is an entity that already carries its name.
  if (isRawRefSentinel(p.definition)) {
    const backingTable = p.backingTable ? `, backingTable: ${p.backingTable.__raw}` : "";
    if (p.overridesName) {
      return `r.entity({ ...${p.definition.__raw}, name: ${JSON.stringify(p.entityName)}${backingTable} });`;
    }
    if (!p.backingTable) return `r.entity(${p.definition.__raw});`;
    return `r.entity({ ...${p.definition.__raw}${backingTable} });`;
  }
  const merged = { name: p.entityName, ...p.definition };
  return `r.entity(${renderValue(merged)});`;
}

function renderRelation(p: RelationPattern): string {
  if (isRawRefSentinel(p.definition)) {
    return `r.relation({ entity: ${JSON.stringify(p.entityName)}, name: ${JSON.stringify(p.relationName)}, ...${p.definition.__raw} });`;
  }
  const merged = { entity: p.entityName, name: p.relationName, ...p.definition };
  return `r.relation(${renderValue(merged)});`;
}

function renderNav(p: NavPattern): string {
  return `r.nav(${renderValue(p.definition)});`;
}

function renderWorkspace(p: WorkspacePattern): string {
  return `r.workspace(${renderValue(p.definition)});`;
}

function renderConfig(p: ConfigPattern): string {
  return `r.config(${renderValue({ keys: p.keys })});`;
}

function renderTranslations(p: TranslationsPattern): string {
  return `r.translations(${renderValue({ keys: p.keys })});`;
}

function renderNamedOptions(method: string, shortName: string, options: object): string {
  if (isRawRefSentinel(options)) {
    return `r.${method}({ name: ${JSON.stringify(shortName)}, ...${options.__raw} });`;
  }
  return `r.${method}(${renderValue({ name: shortName, ...options })});`;
}

function renderMetric(p: MetricPattern): string {
  return renderNamedOptions("metric", p.shortName, p.options);
}

// r.secret / r.secretNamespace throw on an empty writeRoles list; the designer's
// string-list input emits [] when cleared, which means "rely on handler access alone".
function dropEmptyWriteRoles<T extends { readonly writeRoles?: readonly string[] }>(
  options: T,
): T | Omit<T, "writeRoles"> {
  if (options.writeRoles?.length !== 0) return options;
  const { writeRoles: _emptyWriteRoles, ...rest } = options;
  return rest;
}

function renderSecret(p: SecretPattern): string {
  return renderNamedOptions("secret", p.shortName, dropEmptyWriteRoles(p.options));
}

function renderSecretNamespace(p: SecretNamespacePattern): string {
  return renderNamedOptions("secretNamespace", p.shortName, dropEmptyWriteRoles(p.options));
}

function renderClaimKey(p: ClaimKeyPattern): string {
  return `r.claimKey(${renderValue({ name: p.shortName, type: p.claimType })});`;
}

function renderReferenceData(p: ReferenceDataPattern): string {
  const merged: Record<string, unknown> = {
    entity: p.entityName,
    data: [...p.data],
    ...(p.upsertKey !== undefined && { upsertKey: p.upsertKey }),
  };
  return `r.referenceData(${renderValue(merged)});`;
}

function renderUseExtension(p: UseExtensionPattern): string {
  const nameLiteral = p.extensionNameRaw ?? JSON.stringify(p.extensionName);
  const head = `name: ${nameLiteral}, entity: ${JSON.stringify(p.entityName)}`;
  if (isRawRefSentinel(p.options)) return `r.applyExtension({ ${head}, ...${p.options.__raw} });`;
  if (p.options === undefined || Object.keys(p.options).length === 0) {
    return `r.applyExtension({ ${head} });`;
  }
  // renderValue serializes a raw-ref name as a plain string, so the head is spliced in as text.
  const optionsBody = renderValue(p.options)
    .trim()
    .replace(/^\{\s*/, "")
    .replace(/(?<!\s)\s*\}$/, "");
  return `r.applyExtension({ ${head}, ${optionsBody} });`;
}

// =============================================================================
// Mixed patterns — header is data, body is opaque source-span (raw TS).
//
// We embed `SourceLocation.raw` verbatim. The static parts get rendered
// as JSON-like values; the closure / schema / template body slots in as
// the original text. Indentation matters for biome-stability — opaque
// bodies are placed at the property's indent level.
// =============================================================================

function renderScreen(p: ScreenPattern): string {
  // ScreenDefinition may carry $opaque markers where closures lived.
  // We swap each marker for the raw source span from opaqueProps. Walking
  // the definition by JSON-path matches how the parser keys the spans.
  const woven = weaveOpaque(p.definition, p.opaqueProps, "");
  return `r.screen(${renderValueWithRawSlots(woven, 0)});`;
}

/**
 * Re-indent a multi-line opaque source span so its continuation lines
 * align with the new context. The body's first line is left as-is (it's
 * inserted right after `: ` in the property assignment); follow-up
 * lines have their *minimum leading whitespace* stripped, then the new
 * indent prepended. Single-line bodies pass through.
 *
 * Why: bodies are captured verbatim from the original file at whatever
 * indent they sat at. When embedded into a different surrounding
 * structure (e.g. positional → object form), the relative indent
 * shifts. Without this normalisation the rendered output looks ragged
 * and the roundtrip equality test sees `raw` strings that differ in
 * whitespace, even though the code is identical.
 */
function reindentBody(raw: string, newIndent: string): string {
  const [firstLine = "", ...continuation] = raw.split("\n");
  const indents = continuation
    .filter((line) => line.trim() !== "")
    .map((line) => line.match(/^[ \t]*/)?.[0].length ?? 0);
  if (indents.length === 0) return raw;
  const minIndent = Math.min(...indents);
  const reindented = continuation.map((line) =>
    line.trim() === "" ? "" : newIndent + line.slice(minIndent),
  );
  return [firstLine, ...reindented].join("\n");
}

function renderCall(method: string, lines: readonly string[]): string {
  return [`r.${method}({`, ...lines, "});"].join("\n");
}

function optionLines(options: Readonly<Record<string, unknown>>): string[] {
  return Object.entries(options)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `  ${key}: ${renderValue(value)},`);
}

function rawBlockLines(
  key: string,
  bodies: Readonly<Record<string, { readonly raw: string }>>,
): string[] {
  const entries = Object.entries(bodies).map(([k, loc]) => `    ${renderKey(k)}: ${loc.raw},`);
  return [`  ${key}: {`, ...entries, "  },"];
}

function renderHandlerCall(
  method: string,
  p: WriteHandlerPattern | QueryHandlerPattern | StreamHandlerPattern,
  options: Readonly<Record<string, unknown>>,
): string {
  if (p.handlerName === undefined) return p.source.raw;
  return renderCall(method, [
    `  name: ${JSON.stringify(p.handlerName)},`,
    `  schema: ${reindentBody(p.schemaSource?.raw ?? "", PATTERN_INDENT)},`,
    `  handler: ${reindentBody(p.handlerBody?.raw ?? "", PATTERN_INDENT)},`,
    ...optionLines(options),
  ]);
}

function renderWriteHandler(p: WriteHandlerPattern): string {
  return renderHandlerCall("writeHandler", p, {
    access: p.access,
    description: p.description,
    agent: p.agent,
    rateLimit: p.rateLimit,
    additionalRateLimits: p.additionalRateLimits,
    unsafeSkipTransitionGuard: p.unsafeSkipTransitionGuard === true ? true : undefined,
    escapeHatch: p.escapeHatch,
  });
}

function renderQueryHandler(p: QueryHandlerPattern): string {
  return renderHandlerCall("queryHandler", p, {
    access: p.access,
    description: p.description,
    agent: p.agent,
    rateLimit: p.rateLimit,
    additionalRateLimits: p.additionalRateLimits,
    escapeHatch: p.escapeHatch,
  });
}

function renderStreamHandler(p: StreamHandlerPattern): string {
  const { access, rateLimit, escapeHatch } = p;
  return renderHandlerCall("streamHandler", p, { access, rateLimit, escapeHatch });
}

function renderHookTarget(target: HookPattern["target"]): string {
  if (typeof target === "string") return renderValue(target);
  if ("allOf" in target) return `{ allOf: ${JSON.stringify(target.allOf)} }`;
  return renderValue([...target]);
}

function renderHook(p: HookPattern): string {
  return renderCall("hook", [
    `  type: ${JSON.stringify(p.hookType)},`,
    `  target: ${renderHookTarget(p.target)},`,
    `  handler: ${reindentBody(p.fnBody.raw, PATTERN_INDENT)},`,
    ...optionLines({ phase: p.phase, escapeHatch: p.escapeHatch }),
  ]);
}

function renderJob(p: JobPattern): string {
  const options = Object.entries(p.options).map(
    ([k, v]) => `  ${renderKey(k)}: ${renderValue(v)},`,
  );
  return renderCall("job", [
    `  name: ${JSON.stringify(p.jobName)},`,
    ...options,
    `  handler: ${p.handlerBody.raw},`,
  ]);
}

function renderNotification(p: NotificationPattern): string {
  const lines = [`  name: ${JSON.stringify(p.notificationName)},`];
  if (p.trigger) lines.push(`  trigger: { on: ${JSON.stringify(p.trigger.on)} },`);
  if (p.recipientBody) lines.push(`  recipient: ${p.recipientBody.raw},`);
  if (p.dataBody) lines.push(`  data: ${p.dataBody.raw},`);
  if (p.templates && Object.keys(p.templates).length > 0) {
    lines.push(...rawBlockLines("templates", p.templates));
  }
  return renderCall("notification", lines);
}

function renderAuthClaims(p: AuthClaimsPattern): string {
  return `r.authClaims(${p.fnBody.raw});`;
}

// treeActions is a static object-literal (mirrors renderWorkspace).
function renderTreeActions(p: TreeActionsPattern): string {
  return `r.treeActions(${renderValue(p.definitions)});`;
}

function renderHttpRoute(p: HttpRoutePattern): string {
  return renderCall("httpRoute", [
    `  method: ${JSON.stringify(p.method)},`,
    `  path: ${JSON.stringify(p.path)},`,
    `  anonymous: ${p.anonymous},`,
    `  handler: ${p.handlerBody.raw},`,
  ]);
}

function renderProjection(p: ProjectionPattern): string {
  // ProjectionPattern.sourceEntity is the typed field; the runtime
  // r.projection({...}) call uses `source` (matches ProjectionDefinition).
  const source = typeof p.sourceEntity === "string" ? p.sourceEntity : [...p.sourceEntity];
  return renderCall("projection", [
    `  name: ${JSON.stringify(p.name)},`,
    `  source: ${renderValue(source)},`,
    ...rawBlockLines("apply", p.applyBodies),
  ]);
}

function renderMultiStreamProjection(p: MultiStreamProjectionPattern): string {
  const { errorMode, runIn, delivery, irreversibleWithoutEntryHandler } = p;
  return renderCall("multiStreamProjection", [
    `  name: ${JSON.stringify(p.name)},`,
    ...rawBlockLines("apply", p.applyBodies),
    ...optionLines({ errorMode, runIn, delivery, irreversibleWithoutEntryHandler }),
  ]);
}

function renderDefineEvent(p: DefineEventPattern): string {
  const nameLiteral = p.eventNameRaw ?? JSON.stringify(p.eventName);
  const migrations = Object.entries(p.migrations ?? {}).map(([fromVersion, transformBody]) => {
    const from = Number(fromVersion);
    return `    { fromVersion: ${from}, toVersion: ${from + 1}, transform: ${transformBody.raw} },`;
  });
  // piiFields is a mandatory option, so the options object is always rendered.
  return [
    `r.defineEvent(${nameLiteral}, ${p.schemaSource.raw}, {`,
    `  piiFields: ${p.piiFields.raw},`,
    ...optionLines({ version: p.version }),
    ...(migrations.length > 0 ? ["  migrations: [", ...migrations, "  ],"] : []),
    "});",
  ].join("\n");
}

function renderExtendsRegistrar(p: ExtendsRegistrarPattern): string {
  const nameLiteral = p.extensionNameRaw ?? JSON.stringify(p.extensionName);
  return `r.extendsRegistrar(${nameLiteral}, ${p.defBody.raw});`;
}

function renderEnvSchema(p: EnvSchemaPattern): string {
  return `r.envSchema(${p.schemaBody.raw});`;
}

function renderUsesApi(p: UsesApiPattern): string {
  return `r.usesApi(${JSON.stringify(p.apiName)});`;
}

function renderExposesApi(p: ExposesApiPattern): string {
  return `r.exposesApi(${JSON.stringify(p.apiName)});`;
}

function renderUiHints(p: UiHintsPattern): string {
  return p.source.raw;
}

function renderUnknown(p: UnknownPattern): string {
  // Round-trip preservation only: emit the raw call text from the
  // SourceLocation so the rendered file stays semantically identical
  // to the input.
  //
  // **Patch-Surprise warning:** an UnknownPattern cannot be added via
  // FeaturePatcher (no typed `addUnknown` exists, by design — typed
  // adds force the caller to commit to a known pattern-kind). It also
  // cannot be replaced/removed cleanly, because no PatternId variant
  // matches an UnknownPattern's free-form shape. Treat UnknownPattern
  // as read-only in the patcher pipeline; the only way to "edit" one
  // is to convert it to a known pattern-kind first (i.e. add a typed
  // extractor + pattern type).
  return p.source.raw;
}

// =============================================================================
// Screen-Pattern body weaving — replaces $opaque markers with raw spans.
// =============================================================================

type WovenValue = unknown | { readonly __raw: string };

function weaveOpaque(
  value: unknown,
  opaqueProps: Readonly<Record<string, { readonly raw: string }>>,
  path: string,
): WovenValue {
  if (value === SCREEN_OPAQUE_MARKER) {
    const span = opaqueProps[path];
    if (!span) throw new Error(`weaveOpaque: missing span for path "${path}"`);
    return { __raw: span.raw };
  }
  if (Array.isArray(value)) {
    return value.map((el, idx) => weaveOpaque(el, opaqueProps, `${path}.${idx}`));
  }
  if (value && typeof value === "object") {
    const out: Record<string, WovenValue> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = weaveOpaque(v, opaqueProps, path ? `${path}.${k}` : k);
    }
    return out;
  }
  return value;
}

function renderValueWithRawSlots(value: WovenValue, indent: number): string {
  if (isRawRefSentinel(value)) return value.__raw;
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    const items = value.map((v) => renderValueWithRawSlots(v, indent + 2));
    return renderMultiLine("[", items, "]", indent);
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, WovenValue>);
    if (entries.length === 0) return "{}";
    const items = entries.map(
      ([k, v]) => `${renderKey(k)}: ${renderValueWithRawSlots(v, indent + 2)}`,
    );
    return renderMultiLine("{", items, "}", indent);
  }
  return renderValue(value, indent);
}

// =============================================================================
// Feature-File rendering
// =============================================================================

export type RenderFeatureFileInput = {
  readonly featureName: string;
  readonly patterns: readonly FeaturePattern[];
  /** Extra import lines emitted between the version header and defineFeature.
   *  Defaults to the minimum: defineFeature + zod. */
  readonly imports?: readonly string[];
};

const DEFAULT_IMPORTS = [
  'import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";',
  'import * as z from "zod";',
] as const;

/**
 * Render a complete feature-file: schema-version header, imports, the
 * defineFeature call wrapping every pattern in source order. The output
 * is biome-format-stable so callers can persist it directly.
 */
export function renderFeatureFile(input: RenderFeatureFileInput): string {
  const imports = input.imports ?? DEFAULT_IMPORTS;
  const body = input.patterns.map((p) => indent(renderPattern(p), PATTERN_INDENT)).join("\n\n");
  return [
    VERSION_HEADER,
    "",
    ...imports,
    "",
    `defineFeature(${JSON.stringify(input.featureName)}, (r) => {`,
    body,
    "});",
    "",
  ].join("\n");
}

/**
 * Prefix every non-empty line of `text` with `prefix`. Re-used from the
 * patcher (patch.ts imports this) so indent helpers stay in one place
 * — when canonical-form indentation conventions ever change, only this
 * function needs to follow.
 */
export function indent(text: string, prefix: string): string {
  return text
    .split("\n")
    .map((line) => (line.length === 0 ? line : prefix + line))
    .join("\n");
}

/**
 * Indentation prefix used inside `defineFeature((r) => { ... })` for
 * every top-level r.* statement. Two-space convention matches biome's
 * default and the parse-happy-path test fixture.
 */
export const PATTERN_INDENT = "  ";
