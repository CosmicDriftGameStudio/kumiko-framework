import type { MspErrorMode, ScreenDefinition } from "@cosmicdrift/kumiko-framework/engine";
import {
  IRREVERSIBLE_WITHOUT_ENTRY_HANDLER_CASES,
  type RunIn,
} from "@cosmicdrift/kumiko-types/config";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { CallExpression, Node, ObjectLiteralExpression, SourceFile } from "ts-morph";
import { SyntaxKind } from "ts-morph";
import type {
  MultiStreamProjectionPattern,
  OpaquePropMap,
  ProjectionPattern,
  ScreenPattern,
} from "../patterns.ts";
import { SCREEN_OPAQUE_MARKER } from "../patterns.ts";
import type { SourceLocation } from "../source-location.ts";
import { sourceLocationFromNode } from "../source-location.ts";
import {
  type ExtractOutput,
  failFor,
  findFunctionLiteral,
  findPropertyByKey,
  isPlainObject,
  isRawRefSentinel,
  ok,
  readAssignedEntries,
  readAssignedInitializer,
  readDataLiteralNode,
  readNameOrRefOrList,
  readPropertyKey,
} from "./shared.ts";

function readStringProperty(obj: ObjectLiteralExpression, key: string): string | undefined {
  return readAssignedInitializer(obj, key)?.asKind(SyntaxKind.StringLiteral)?.getLiteralValue();
}

export function readApplyBodies(
  defObj: ReturnType<Node["asKind"]>,
  sourceFile: SourceFile,
): Record<string, SourceLocation> | undefined {
  const obj = defObj?.asKind?.(SyntaxKind.ObjectLiteralExpression);
  if (!obj) return undefined;
  const applyObj = readAssignedInitializer(obj, "apply")?.asKind(
    SyntaxKind.ObjectLiteralExpression,
  );
  if (!applyObj) return undefined;
  const out: Record<string, SourceLocation> = {};
  for (const prop of applyObj.getProperties()) {
    const propAssign = prop.asKind(SyntaxKind.PropertyAssignment);
    const init = propAssign?.getInitializer();
    const fn = init && findFunctionLiteral(init);
    if (!propAssign || !fn) return undefined;
    out[readPropertyKey(propAssign)] = sourceLocationFromNode(fn, sourceFile);
  }
  return out;
}

export function extractProjection(
  call: CallExpression,
  sourceFile: SourceFile,
): ExtractOutput<ProjectionPattern> {
  const failCall = failFor("projection", call, sourceFile);
  const arg = call.getArguments()[0]?.asKind(SyntaxKind.ObjectLiteralExpression);
  if (!arg) return failCall("argument must be an inline ProjectionDefinition object");
  const name = readStringProperty(arg, "name");
  if (name === undefined) return failCall("name must be a string literal");
  const sourceInit = readAssignedInitializer(arg, "source");
  if (!sourceInit) return failCall("missing `source` property");
  const sourceEntity = readNameOrRefOrList(sourceInit);
  if (!sourceEntity) {
    return failCall("source must be a string literal or array of string literals");
  }
  const applyBodies = readApplyBodies(arg, sourceFile);
  if (!applyBodies) return failCall("apply must be an inline object map of event-type → function");
  return ok({
    kind: "projection",
    source: sourceLocationFromNode(call, sourceFile),
    name,
    sourceEntity,
    applyBodies,
  });
}

export function extractMultiStreamProjection(
  call: CallExpression,
  sourceFile: SourceFile,
): ExtractOutput<MultiStreamProjectionPattern> {
  const failCall = failFor("multiStreamProjection", call, sourceFile);
  const arg = call.getArguments()[0]?.asKind(SyntaxKind.ObjectLiteralExpression);
  if (!arg) return failCall("argument must be an inline MultiStreamProjectionDefinition object");
  const name = readStringProperty(arg, "name");
  if (name === undefined) return failCall("name must be a string literal");
  const applyBodies = readApplyBodies(arg, sourceFile);
  if (!applyBodies) return failCall("apply must be an inline object map of event-type → function");
  const errorModeInit = readAssignedInitializer(arg, "errorMode");
  const errorMode = errorModeInit && readDataLiteralNode(errorModeInit);
  const runIn = readStringProperty(arg, "runIn") as RunIn | undefined;
  const delivery = readStringProperty(arg, "delivery") as "shared" | "per-instance" | undefined;
  const irreversible = readStringProperty(arg, "irreversibleWithoutEntryHandler");
  const isKnownCase = isOneOf(IRREVERSIBLE_WITHOUT_ENTRY_HANDLER_CASES, irreversible);
  // A present but unreadable or unknown value fails instead of being dropped.
  if (findPropertyByKey(arg, "irreversibleWithoutEntryHandler") !== undefined && !isKnownCase) {
    return failCall(
      `irreversibleWithoutEntryHandler must be one of ${IRREVERSIBLE_WITHOUT_ENTRY_HANDLER_CASES.join(", ")}`,
    );
  }
  return ok({
    kind: "multiStreamProjection",
    source: sourceLocationFromNode(call, sourceFile),
    name,
    applyBodies,
    ...(isPlainObject(errorMode) && { errorMode: errorMode as MspErrorMode }),
    ...(runIn !== undefined && { runIn }),
    ...(delivery !== undefined && { delivery }),
    ...(isKnownCase && { irreversibleWithoutEntryHandler: irreversible }),
  });
}

export function collectScreenOpaqueProps(
  node: Node,
  path: string,
  sourceFile: SourceFile,
  out: Record<string, SourceLocation>,
): void {
  const fn = findFunctionLiteral(node);
  if (fn) {
    out[path] = sourceLocationFromNode(fn, sourceFile);
  } else if (node.isKind(SyntaxKind.ObjectLiteralExpression)) {
    for (const [key, init] of readAssignedEntries(node)) {
      collectScreenOpaqueProps(init, path ? `${path}.${key}` : key, sourceFile, out);
    }
  } else if (node.isKind(SyntaxKind.ArrayLiteralExpression)) {
    node.getElements().forEach((el, idx) => {
      collectScreenOpaqueProps(el, `${path}.${idx}`, sourceFile, out);
    });
  }
}

export function readScreenStatic(node: Node): unknown {
  if (findFunctionLiteral(node)) return SCREEN_OPAQUE_MARKER;
  const obj = node.asKind(SyntaxKind.ObjectLiteralExpression);
  if (obj) {
    const out: Record<string, unknown> = {};
    for (const [key, init] of readAssignedEntries(obj)) out[key] = readScreenStatic(init);
    return out;
  }
  const arr = node.asKind(SyntaxKind.ArrayLiteralExpression);
  if (arr) return arr.getElements().map(readScreenStatic);
  const value = readDataLiteralNode(node);
  return value === undefined ? SCREEN_OPAQUE_MARKER : value;
}

export function extractScreen(
  call: CallExpression,
  sourceFile: SourceFile,
): ExtractOutput<ScreenPattern> {
  const failCall = failFor("screen", call, sourceFile);
  const arg = call.getArguments()[0];
  if (!arg) return failCall("expected a ScreenDefinition object as first argument");
  const obj = arg.asKind(SyntaxKind.ObjectLiteralExpression);
  if (!obj) {
    const raw = readDataLiteralNode(arg);
    if (!isRawRefSentinel(raw)) return failCall("argument must be an inline object literal");
    return ok({
      kind: "screen",
      source: sourceLocationFromNode(call, sourceFile),
      definition: raw as unknown as ScreenDefinition,
      opaqueProps: {} as OpaquePropMap,
    });
  }
  const opaqueProps: Record<string, SourceLocation> = {};
  collectScreenOpaqueProps(obj, "", sourceFile, opaqueProps);
  const definition = readScreenStatic(obj);
  if (!isPlainObject(definition)) return failCall("definition could not be read structurally");
  return ok({
    kind: "screen",
    source: sourceLocationFromNode(call, sourceFile),
    definition: definition as ScreenDefinition,
    opaqueProps: opaqueProps as OpaquePropMap,
  });
}
