import type { CallExpression, Node, ObjectLiteralExpression, SourceFile } from "ts-morph";
import { SyntaxKind } from "ts-morph";
import type { DefineEventPattern, NotificationPattern } from "../patterns.ts";
import type { SourceLocation } from "../source-location.ts";
import { sourceLocationFromNode } from "../source-location.ts";
import {
  type ExtractOutput,
  failFor,
  findFunctionLiteral,
  findPropertyByKey,
  type NameLiteralRef,
  ok,
  readAssignedEntries,
  readAssignedInitializer,
  readDataLiteralNode,
  readNameLiteral,
  readNameLiteralRef,
  readNameOrRef,
} from "./shared.ts";

function readFunctionProperty(obj: ObjectLiteralExpression, key: string): Node | undefined {
  const initializer = readAssignedInitializer(obj, key);
  return initializer && findFunctionLiteral(initializer);
}

function readNumberProperty(obj: ObjectLiteralExpression, key: string): number | undefined {
  const initializer = readAssignedInitializer(obj, key);
  const value = initializer && readDataLiteralNode(initializer);
  return typeof value === "number" ? value : undefined;
}

// Properties whose value is not an inline function are skipped.
function readFunctionLocations(
  obj: ObjectLiteralExpression,
  sourceFile: SourceFile,
): Record<string, SourceLocation> {
  const result: Record<string, SourceLocation> = {};
  for (const [key, initializer] of readAssignedEntries(obj)) {
    const fn = findFunctionLiteral(initializer);
    if (fn) result[key] = sourceLocationFromNode(fn, sourceFile);
  }
  return result;
}

function extractEventMigrationsFromArray(
  elements: readonly Node[],
  sourceFile: SourceFile,
): Record<string, SourceLocation> {
  const result: Record<string, SourceLocation> = {};
  for (const el of elements) {
    const obj = el.asKind(SyntaxKind.ObjectLiteralExpression);
    if (!obj) continue;
    const fromVersion = readNumberProperty(obj, "fromVersion");
    const fn = readFunctionProperty(obj, "transform");
    if (fromVersion === undefined || !fn) continue;
    result[String(fromVersion)] = sourceLocationFromNode(fn, sourceFile);
  }
  return result;
}

// Reads defineEvent's `migrations` option — either the array-of-steps shape
// used by hand-authored calls (`[{ fromVersion, toVersion, transform }]`,
// toVersion is redundant on-disk since it is always fromVersion + 1) or the
// keyed-object canonical shape the Designer renders (`{ "1": transform }`).
// Keyed by fromVersion (as a string) → the transform closure's location.
// Skips malformed entries rather than failing the whole defineEvent extract
// — same "best-effort, degrade gracefully" posture as readDataLiteralNode.
function extractEventMigrationsField(
  node: Node,
  sourceFile: SourceFile,
): Readonly<Record<string, SourceLocation>> | undefined {
  const steps = node.asKind(SyntaxKind.ArrayLiteralExpression);
  const keyed = node.asKind(SyntaxKind.ObjectLiteralExpression);
  const result = steps
    ? extractEventMigrationsFromArray(steps.getElements(), sourceFile)
    : keyed && readFunctionLocations(keyed, sourceFile);
  return result && Object.keys(result).length > 0 ? result : undefined;
}

// `{ piiFields }` shorthand is a valid stance; its name node doubles as the location.
function readPiiFieldsNode(obj: ObjectLiteralExpression | undefined): Node | undefined {
  const prop = findPropertyByKey(obj, "piiFields");
  return (
    prop?.asKind(SyntaxKind.PropertyAssignment)?.getInitializer() ??
    prop?.asKind(SyntaxKind.ShorthandPropertyAssignment)?.getNameNode()
  );
}

export function extractDefineEvent(
  call: CallExpression,
  sourceFile: SourceFile,
): ExtractOutput<DefineEventPattern> {
  const failCall = failFor("defineEvent", call, sourceFile);
  const args = call.getArguments();
  const first = args[0];
  if (!first) return failCall("expected at least one argument");

  const objectForm =
    args.length === 1 ? first.asKind(SyntaxKind.ObjectLiteralExpression) : undefined;
  let eventName: NameLiteralRef | undefined;
  let schema: Node | undefined;
  if (objectForm) {
    const name = readAssignedInitializer(objectForm, "name")?.asKind(SyntaxKind.StringLiteral);
    if (!name) return failCall("object form requires a string-literal `name` property");
    eventName = { value: name.getLiteralValue() };
    schema = readAssignedInitializer(objectForm, "schema");
    if (!schema) return failCall("object form requires a `schema` property");
  } else {
    eventName = readNameLiteralRef(first);
    if (eventName === undefined) {
      return failCall(
        "first argument must be a string literal event name, or an identifier resolving to one (or use the object form)",
      );
    }
    schema = args[1];
    if (!schema) return failCall("expected a Zod schema as second argument");
  }

  const optionsArg = objectForm ?? args[2];
  const options = optionsArg?.asKind(SyntaxKind.ObjectLiteralExpression);
  const piiFields = readPiiFieldsNode(options);
  if (!piiFields) {
    return failCall(
      optionsArg && !options
        ? "options must be an object literal"
        : 'requires an explicit `piiFields` stance (an object literal or "none")',
    );
  }
  const version = options && readNumberProperty(options, "version");
  const migrationsInit = options && readAssignedInitializer(options, "migrations");
  const migrations = migrationsInit && extractEventMigrationsField(migrationsInit, sourceFile);
  return ok({
    kind: "defineEvent",
    source: sourceLocationFromNode(call, sourceFile),
    eventName: eventName.value,
    ...(eventName.raw !== undefined && { eventNameRaw: eventName.raw }),
    schemaSource: sourceLocationFromNode(schema, sourceFile),
    piiFields: sourceLocationFromNode(piiFields, sourceFile),
    ...(version !== undefined && { version }),
    ...(migrations !== undefined && { migrations }),
  });
}

type NotificationTrigger = Pick<NotificationPattern, "trigger" | "recipientBody" | "dataBody">;

function readNotificationTrigger(
  definition: ObjectLiteralExpression,
  call: CallExpression,
  sourceFile: SourceFile,
): ExtractOutput<NotificationTrigger> {
  const failCall = failFor("notification", call, sourceFile);
  const triggerProp = findPropertyByKey(definition, "trigger");
  if (!triggerProp) {
    if (findPropertyByKey(definition, "recipient") || findPropertyByKey(definition, "data")) {
      return failCall("recipient and data require a `trigger`");
    }
    return ok({});
  }
  const triggerObj = triggerProp
    .asKind(SyntaxKind.PropertyAssignment)
    ?.getInitializer()
    ?.asKind(SyntaxKind.ObjectLiteralExpression);
  if (!triggerObj) return failCall("non-object `trigger` property");
  const onInit = readAssignedInitializer(triggerObj, "on");
  const on = onInit && readNameOrRef(onInit);
  if (!on) return failCall("trigger.on must be a string literal or inline { name } object");
  const recipient = readFunctionProperty(definition, "recipient");
  if (!recipient) {
    return failCall("recipient must be an inline arrow function or function expression");
  }
  const data = readFunctionProperty(definition, "data");
  if (!data) return failCall("data must be an inline arrow function or function expression");
  return ok({
    trigger: { on },
    recipientBody: sourceLocationFromNode(recipient, sourceFile),
    dataBody: sourceLocationFromNode(data, sourceFile),
  });
}

export function extractNotification(
  call: CallExpression,
  sourceFile: SourceFile,
): ExtractOutput<NotificationPattern> {
  const failCall = failFor("notification", call, sourceFile);
  const args = call.getArguments();
  const first = args[0];
  if (!first) return failCall("expected at least one argument");

  const objectForm =
    args.length === 1 ? first.asKind(SyntaxKind.ObjectLiteralExpression) : undefined;
  let notificationName: string | undefined;
  if (objectForm) {
    const name = readAssignedInitializer(objectForm, "name")?.asKind(SyntaxKind.StringLiteral);
    if (!name) return failCall("object form requires a string-literal `name` property");
    notificationName = name.getLiteralValue();
  } else {
    notificationName = readNameLiteral(first);
    if (notificationName === undefined) {
      return failCall(
        "first argument must be a string literal notification name, or an identifier resolving to one (or use the object form)",
      );
    }
  }
  const definition = objectForm ?? args[1]?.asKind(SyntaxKind.ObjectLiteralExpression);
  if (!definition) return failCall("second argument must be an inline definition object");

  const trigger = readNotificationTrigger(definition, call, sourceFile);
  if (trigger.kind === "error") return trigger;
  const templatesObj = readAssignedInitializer(definition, "templates")?.asKind(
    SyntaxKind.ObjectLiteralExpression,
  );
  return ok({
    kind: "notification",
    source: sourceLocationFromNode(call, sourceFile),
    notificationName,
    ...trigger.pattern,
    ...(templatesObj && { templates: readFunctionLocations(templatesObj, sourceFile) }),
  });
}
