import type {
  AccessRule,
  AgentHandlerHints,
  AgentRisk,
  EscapeHatchDeclaration,
  QueryHandlerDef,
  StreamHandlerDef,
  WriteHandlerDef,
} from "@cosmicdrift/kumiko-framework/engine";
import type {
  PayloadRateLimitOption,
  RateLimitDeclaration,
} from "@cosmicdrift/kumiko-types/handlers";
import {
  ENTITY_CONVENTION_CROSS_TENANT_BRAND,
  ENTITY_CONVENTION_QUERY_BRAND,
  ENTITY_CONVENTION_WRITE_BRAND,
} from "@cosmicdrift/kumiko-types/handlers";
import { isOneOf, ownPropertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import type {
  CallExpression,
  Node,
  ObjectLiteralElementLike,
  ObjectLiteralExpression,
  SourceFile,
} from "ts-morph";
import { SyntaxKind } from "ts-morph";
import type {
  QueryHandlerPattern,
  StreamHandlerPattern,
  WriteHandlerPattern,
} from "../patterns.ts";
import type { SourceLocation } from "../source-location.ts";
import { sourceLocationFromNode } from "../source-location.ts";
import {
  readHeaderValueOrRaw,
  readOptionalAccessRule,
  readOptionalAdditionalRateLimits,
  readOptionalEscapeHatch,
  readOptionalRateLimit,
} from "./hooks.ts";
import {
  type ExtractOutput,
  failFor,
  findFunctionLiteral,
  isPlainObject,
  isRawRefSentinel,
  ok,
  type RawRefSentinel,
  readAssignedInitializer,
  readBooleanProperty,
  readDataLiteralNode,
  readNameLiteral,
  readObjectPropertyInitializer,
  readPropertyKey,
  unwrapTypeWrappers,
} from "./shared.ts";

export type ParsedHandlerCall = {
  readonly source: SourceLocation;
  readonly handlerName?: string;
  readonly schemaSource?: SourceLocation;
  readonly handlerBody?: SourceLocation;
  readonly access?: AccessRule | RawRefSentinel;
  readonly description?: string;
  readonly agent?: AgentHandlerHints | RawRefSentinel;
  readonly rateLimit?: RateLimitDeclaration | RawRefSentinel;
  readonly additionalRateLimits?: readonly PayloadRateLimitOption[] | RawRefSentinel;
  readonly unsafeSkipTransitionGuard?: boolean;
  readonly escapeHatch?: EscapeHatchDeclaration | RawRefSentinel;
};

export const AGENT_RISK_VALUES: readonly AgentRisk[] = ["low", "mid", "high"];

export function readOptionalAgentHints(value: unknown): AgentHandlerHints | undefined {
  if (!isPlainObject(value)) return undefined;
  const expose = typeof value["expose"] === "boolean" ? value["expose"] : undefined;
  const risk = isOneOf(AGENT_RISK_VALUES, value["risk"]) ? value["risk"] : undefined;
  if (expose === undefined && risk === undefined) return undefined;
  return {
    ...(expose !== undefined && { expose }),
    ...(risk !== undefined && { risk }),
  };
}

type KeyClassification = "modeled" | "opaque";

type HandlerMethod = keyof typeof HANDLER_KEY_KINDS;

// Record<keyof Def, ...> instead of a looser map: adding a field to
// WriteHandlerDef/QueryHandlerDef/StreamHandlerDef without classifying it
// here is a compile error, not a silent drop on render.
const WRITE_HANDLER_KEY_KINDS: Record<keyof WriteHandlerDef, KeyClassification> = {
  name: "modeled",
  schema: "modeled",
  handler: "modeled",
  [ENTITY_CONVENTION_WRITE_BRAND]: "opaque",
  [ENTITY_CONVENTION_CROSS_TENANT_BRAND]: "opaque",
  access: "modeled",
  description: "modeled",
  agent: "modeled",
  excludedFields: "opaque",
  unsafeSkipTransitionGuard: "modeled",
  rateLimit: "modeled",
  additionalRateLimits: "modeled",
  rateLimitCost: "opaque",
  escapeHatch: "modeled",
  dispatchOnly: "opaque",
  returnsSecret: "opaque",
  runsWhenFeatureOff: "opaque",
  tenantlessAnonymous: "opaque",
  reserveBeforeTransaction: "opaque",
  beforeTransaction: "opaque",
  beforeTransactionWhenNested: "opaque",
  transaction: "opaque",
  perform: "opaque",
  systemScope: "opaque",
};

const QUERY_HANDLER_KEY_KINDS: Record<keyof QueryHandlerDef, KeyClassification> = {
  name: "modeled",
  schema: "modeled",
  handler: "modeled",
  [ENTITY_CONVENTION_QUERY_BRAND]: "opaque",
  [ENTITY_CONVENTION_CROSS_TENANT_BRAND]: "opaque",
  access: "modeled",
  description: "modeled",
  agent: "modeled",
  rateLimit: "modeled",
  additionalRateLimits: "modeled",
  outputSchema: "opaque",
  liveEntities: "opaque",
  liveSources: "opaque",
  liveIfMounted: "opaque",
  sharedAnswer: "opaque",
  resultEntity: "opaque",
  unfilteredResult: "opaque",
  escapeHatch: "modeled",
  systemScope: "opaque",
  dispatchOnly: "opaque",
  tenantlessAnonymous: "opaque",
};

const STREAM_HANDLER_KEY_KINDS: Record<keyof StreamHandlerDef, KeyClassification> = {
  name: "modeled",
  schema: "modeled",
  handler: "modeled",
  access: "modeled",
  rateLimit: "modeled",
  escapeHatch: "modeled",
};

const HANDLER_KEY_KINDS = {
  writeHandler: WRITE_HANDLER_KEY_KINDS,
  queryHandler: QUERY_HANDLER_KEY_KINDS,
  streamHandler: STREAM_HANDLER_KEY_KINDS,
} as const;

function isStaticStringNode(node: Node): boolean {
  const kind = node.getKind();
  return kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral;
}

function isBooleanLiteralNode(node: Node): boolean {
  const kind = node.getKind();
  return kind === SyntaxKind.TrueKeyword || kind === SyntaxKind.FalseKeyword;
}

// The literal readers below only understand a static string `description` and
// a true/false `unsafeSkipTransitionGuard`; any other value shape is lossy.
function hasUnreadableLiteralValue(key: string, initializer: Node | undefined): boolean {
  if (key === "description") return !(initializer && isStaticStringNode(initializer));
  if (key === "unsafeSkipTransitionGuard")
    return !(initializer && isBooleanLiteralNode(initializer));
  return false;
}

function readStaticStringProperty(obj: ObjectLiteralExpression, key: string): string | undefined {
  const initializer = readAssignedInitializer(obj, key);
  return (
    initializer?.asKind(SyntaxKind.StringLiteral) ??
    initializer?.asKind(SyntaxKind.NoSubstitutionTemplateLiteral)
  )?.getLiteralValue();
}

function isUnmodeledProperty(
  prop: ObjectLiteralElementLike,
  keyKinds: Readonly<Record<string, KeyClassification>>,
): boolean {
  const propAssign = prop.asKind(SyntaxKind.PropertyAssignment);
  if (propAssign) {
    if (propAssign.getNameNode().getKind() === SyntaxKind.ComputedPropertyName) return true;
    const key = readPropertyKey(propAssign);
    if (ownPropertyOf(keyKinds, key) !== "modeled") return true;
    return hasUnreadableLiteralValue(key, propAssign.getInitializer());
  }
  const shorthand = prop.asKind(SyntaxKind.ShorthandPropertyAssignment);
  if (!shorthand) return true;
  const key = shorthand.getName();
  if (ownPropertyOf(keyKinds, key) !== "modeled") return true;
  // A shorthand's value is invisible to the literal readers below.
  return key === "description" || key === "unsafeSkipTransitionGuard";
}

// True when the call's object body/options carry a shape the extractor
// cannot losslessly model property-by-property (a spread, a method/accessor
// shorthand, a computed key, or a key outside the classification map above).
// Callers fall back to the opaque whole-call pattern instead of dropping
// whatever they can't read.
function hasUnmodeledShape(obj: ObjectLiteralExpression, methodName: HandlerMethod): boolean {
  const keyKinds = HANDLER_KEY_KINDS[methodName];
  return obj.getProperties().some((prop) => isUnmodeledProperty(prop, keyKinds));
}

/**
 * Resolves an argument standing in for a handler-call's object-form body:
 * either it's already an object literal, or a bare identifier declared
 * locally (same file only) with one as its initializer. Anything else
 * (imported binding, factory call, ...) is not resolvable here.
 */
function resolveObjectLiteralArg(node: Node) {
  const direct = node.asKind(SyntaxKind.ObjectLiteralExpression);
  if (direct) return direct;
  const identifier = node.asKind(SyntaxKind.Identifier);
  if (!identifier) return undefined;
  const varDecl = node.getSourceFile().getVariableDeclaration(identifier.getText());
  return varDecl?.getInitializer()?.asKind(SyntaxKind.ObjectLiteralExpression);
}

// The whole call as one block: the renderers re-emit `source.raw` verbatim
// when handlerName is undefined.
function opaqueCall(
  call: CallExpression,
  sourceFile: SourceFile,
): ExtractOutput<ParsedHandlerCall> {
  return ok({
    source: sourceLocationFromNode(call, sourceFile),
    handlerName: undefined,
    schemaSource: undefined,
    handlerBody: undefined,
  });
}

type HandlerOptions = Pick<
  ParsedHandlerCall,
  | "access"
  | "rateLimit"
  | "additionalRateLimits"
  | "escapeHatch"
  | "agent"
  | "description"
  | "unsafeSkipTransitionGuard"
>;

// Shared by the object-form call body and the positional options object,
// which carry the same header shape.
function readHandlerOptions(
  obj: ObjectLiteralExpression,
  methodName: HandlerMethod,
  sourceFile: SourceFile,
): ExtractOutput<HandlerOptions> {
  function read<T>(
    key: string,
    recognize: (value: unknown) => T | undefined,
    unrecognizedReason: string,
  ): ExtractOutput<T | RawRefSentinel | undefined> {
    const init = readObjectPropertyInitializer(obj, key);
    if (!init) return ok(undefined);
    const result = readHeaderValueOrRaw(init, recognize);
    if (result.kind === "value") return ok<T | RawRefSentinel | undefined>(result.value);
    if (result.kind === "raw") return ok<T | RawRefSentinel | undefined>(result.sentinel);
    return failFor(methodName, init, sourceFile)(unrecognizedReason);
  }

  const access = read(
    "access",
    readOptionalAccessRule,
    "access must be a recognized AccessRule ({ roles: [...] } or { openToAll: { reason } }), or a reference to one",
  );
  if (access.kind === "error") return access;
  const rateLimit = read(
    "rateLimit",
    readOptionalRateLimit,
    "rateLimit must be { per, limit, windowSeconds }, a non-empty list of those, or { disabled: true, reason }, or a reference to one",
  );
  if (rateLimit.kind === "error") return rateLimit;
  const additionalRateLimits = read(
    "additionalRateLimits",
    readOptionalAdditionalRateLimits,
    'additionalRateLimits must be an array of { per: { payloadField }, scope?: "ip", limit, windowSeconds }, or a reference to one',
  );
  if (additionalRateLimits.kind === "error") return additionalRateLimits;
  const escapeHatch = read(
    "escapeHatch",
    readOptionalEscapeHatch,
    "escapeHatch must be { reason: string }, or a reference to one",
  );
  if (escapeHatch.kind === "error") return escapeHatch;
  const agent = read(
    "agent",
    readOptionalAgentHints,
    'agent must be { expose?: boolean, risk?: "low" | "mid" | "high" }, or a reference to one',
  );
  if (agent.kind === "error") return agent;
  const description = readStaticStringProperty(obj, "description");

  return ok({
    ...(access.pattern !== undefined && { access: access.pattern }),
    ...(description !== undefined && { description }),
    ...(agent.pattern !== undefined && { agent: agent.pattern }),
    ...(rateLimit.pattern !== undefined && { rateLimit: rateLimit.pattern }),
    ...(additionalRateLimits.pattern !== undefined && {
      additionalRateLimits: additionalRateLimits.pattern,
    }),
    ...(readBooleanProperty(obj, "unsafeSkipTransitionGuard") === true && {
      unsafeSkipTransitionGuard: true,
    }),
    ...(escapeHatch.pattern !== undefined && { escapeHatch: escapeHatch.pattern }),
  });
}

function parseObjectForm(
  obj: ObjectLiteralExpression,
  call: CallExpression,
  sourceFile: SourceFile,
  methodName: HandlerMethod,
): ExtractOutput<ParsedHandlerCall> {
  if (hasUnmodeledShape(obj, methodName)) return opaqueCall(call, sourceFile);
  const failCall = failFor(methodName, call, sourceFile);
  const nameLiteral = readAssignedInitializer(obj, "name")?.asKind(SyntaxKind.StringLiteral);
  if (!nameLiteral) return failCall("object form requires a string-literal `name` property");
  const schemaInit = readAssignedInitializer(obj, "schema");
  if (!schemaInit) return failCall("object form requires a `schema` property");
  const handlerInit = readAssignedInitializer(obj, "handler");
  if (!handlerInit) return failCall("object form requires a `handler` property");
  const fn = findFunctionLiteral(handlerInit);
  if (!fn) return failCall("handler must be an inline arrow function or function expression");
  const options = readHandlerOptions(obj, methodName, sourceFile);
  if (options.kind === "error") return options;
  return ok({
    source: sourceLocationFromNode(call, sourceFile),
    handlerName: nameLiteral.getLiteralValue(),
    schemaSource: sourceLocationFromNode(schemaInit, sourceFile),
    handlerBody: sourceLocationFromNode(fn, sourceFile),
    ...options.pattern,
  });
}

function parsePositionalForm(
  call: CallExpression,
  sourceFile: SourceFile,
  methodName: HandlerMethod,
): ExtractOutput<ParsedHandlerCall> {
  const [nameArg, schemaArg, handlerArg, optionsArg] = call.getArguments();
  const failCall = failFor(methodName, call, sourceFile);
  const handlerName = nameArg && readNameLiteral(nameArg);
  if (handlerName === undefined) {
    return failCall(
      "first argument must be a string literal handler name, or an identifier resolving to one (or use the object form)",
    );
  }
  if (!schemaArg) return failCall("expected a Zod schema as second argument");
  if (!handlerArg) return failCall("expected a handler function as third argument");
  const fn = findFunctionLiteral(handlerArg);
  if (!fn)
    return failCall("third argument must be an inline arrow function or function expression");

  let options: HandlerOptions = {};
  if (optionsArg) {
    // Deliberately does NOT resolve identifiers (unlike resolveObjectLiteralArg):
    // an options argument authored as a bare reference has no per-property
    // nodes to read, so this falls back to the opaque whole-call pattern.
    const optionsObj = unwrapTypeWrappers(optionsArg).asKind(SyntaxKind.ObjectLiteralExpression);
    if (!optionsObj || hasUnmodeledShape(optionsObj, methodName)) {
      return opaqueCall(call, sourceFile);
    }
    const result = readHandlerOptions(optionsObj, methodName, sourceFile);
    if (result.kind === "error") return result;
    options = result.pattern;
  }
  return ok({
    source: sourceLocationFromNode(call, sourceFile),
    handlerName,
    schemaSource: sourceLocationFromNode(schemaArg, sourceFile),
    handlerBody: sourceLocationFromNode(fn, sourceFile),
    ...options,
  });
}

export function parseHandlerCall(
  call: CallExpression,
  sourceFile: SourceFile,
  methodName: HandlerMethod,
): ExtractOutput<ParsedHandlerCall> {
  const args = call.getArguments();
  const first = args[0];
  if (!first) return failFor(methodName, call, sourceFile)("expected at least one argument");

  if (args.length === 1) {
    const obj = resolveObjectLiteralArg(first);
    if (obj) return parseObjectForm(obj, call, sourceFile, methodName);
    // A single reference standing in for the whole handler argument set
    // (`r.writeHandler(eventCreateHandler)`, `r.queryHandler(someQuery())`)
    // that resolveObjectLiteralArg couldn't turn into an object literal
    // (imported binding, factory call, ...). Keep it recognised as this kind
    // instead of ParseErroring.
    if (isRawRefSentinel(readDataLiteralNode(first))) return opaqueCall(call, sourceFile);
  }
  return parsePositionalForm(call, sourceFile, methodName);
}

// The three extractors forward the parsed call as a whole: hasUnmodeledShape
// lets only the keys through that are "modeled" for that handler kind. Their
// key order ends up in the serialized few-shot corpus, so it has to stay stable.
export function extractWriteHandler(
  call: CallExpression,
  sourceFile: SourceFile,
): ExtractOutput<WriteHandlerPattern> {
  const parsed = parseHandlerCall(call, sourceFile, "writeHandler");
  if (parsed.kind === "error") return parsed;
  return ok({ kind: "writeHandler", ...parsed.pattern });
}

export function extractQueryHandler(
  call: CallExpression,
  sourceFile: SourceFile,
): ExtractOutput<QueryHandlerPattern> {
  const parsed = parseHandlerCall(call, sourceFile, "queryHandler");
  if (parsed.kind === "error") return parsed;
  const { additionalRateLimits, description, agent, ...common } = parsed.pattern;
  return ok({
    kind: "queryHandler",
    ...common,
    ...(additionalRateLimits !== undefined && { additionalRateLimits }),
    ...(description !== undefined && { description }),
    ...(agent !== undefined && { agent }),
  });
}

export function extractStreamHandler(
  call: CallExpression,
  sourceFile: SourceFile,
): ExtractOutput<StreamHandlerPattern> {
  const parsed = parseHandlerCall(call, sourceFile, "streamHandler");
  if (parsed.kind === "error") return parsed;
  return ok({ kind: "streamHandler", ...parsed.pattern });
}
