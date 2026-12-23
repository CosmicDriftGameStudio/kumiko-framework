#!/usr/bin/env bun
/**
 * Guard: forbids direct DB writes on tables registered as ES-entity
 * projections. Every write to such a table MUST go through the
 * event-store-executor or an inline projection — otherwise the projection
 * row drifts away from the events stream.
 *
 * Detection in two phases:
 *
 *   1. **Collect ES tables.** Four sources:
 *      a) All `createEventStoreExecutor(<tableExpr>, <entity>, ...)` calls;
 *         `<tableExpr>` is the projection table (identifier).
 *      b) All `r.entity({ name, ...<entityDef> })` registrations: every
 *         `r.entity` is a rebuildable implicit projection. The corresponding
 *         Drizzle table is linked via the SHARED entity-def identifier, NOT via
 *         a name string — `r.entity({ name: "user-session", ...ent })` and
 *         `buildEntityTable(ent)` share the `ent` symbol (the entity def is
 *         the first argument of `buildEntityTable`). Plus an explicit
 *         `backingTable` override. `r.entity(entityDef)` and `r.crud(entityDef, options)` are
 *         linked the same way through their entityDef symbol. Tables that are NOT
 *         statically resolvable are skipped (a miss is preferable to a false block).
 *      c) Tables of external packages (node_modules, workspace links), read from the
 *         `kumiko-es-tables.json` catalog each published package ships; a package whose
 *         sources live in the checked repo must keep that catalog current (checked here,
 *         rewritten with `--write-baseline --guard=<name>`).
 *      d) `r.projection({ table })` tables: event-fed read models, only the apply may write.
 *
 *   2. **Find direct writes.** Two forms:
 *      - Method form `<receiver>.insert(<tableIdent>)` / `.update` / `.delete`.
 *      - Function form `insertOne|updateMany|deleteMany|...(<db>, <tableIdent>,
 *        ...)` from `@cosmicdrift/kumiko-framework/db` (table = arg[1]) —
 *        exactly the path that created the sessions-instance bug
 *        (`updateMany(ctx.db.raw, userSessionTable, ...)` without a
 *        lifecycle event).
 *      Once `<tableIdent>` is in the ES set, check whether the call is allowed:
 *
 *      - Receiver `tx` / `trx` → inline projection apply (OK, tx is the
 *        tx argument from `r.projection({ apply: (event, tx) => ... })`).
 *      - Test or testing-helper file → OK (fixture setup like
 *        seedTenantMembership deliberately goes through the executor, or
 *        tests reset state directly with `.delete()`).
 *      - Framework-internal file (event-store-executor.ts itself) → OK.
 *      - Everything else → BLOCK.
 *
 * This guard complements pre-ES patterns: that one catches "old APIs coming
 * back", this one catches "a new feature writes past the ES".
 *
 * Usage:
 *   bun guards/guard-direct-entity-writes.ts
 */

import * as path from "node:path";
import {
  type CallExpression,
  type Identifier,
  Node,
  type PropertyAccessExpression,
  type SourceFile,
  SyntaxKind,
} from "ts-morph";
import { callExpressionsOf } from "./_lib/descendants-of-kind";
import {
  catalogViolations,
  createExternalEsTables,
  type DirectWriteViolation,
  type ExternalEsTables,
  writeCatalogs,
} from "./_lib/es-table-catalog";
import {
  collectScopeEsTables,
  declIdOf,
  EXCLUDE,
  isExcludedFromDirectWriteScan,
  isExpressionWrapper,
  type TableId,
  tableIdFilePath,
  tableIdName,
  unwrapTableExpression,
} from "./_lib/es-tables";
import {
  ALL_REPO_KINDS,
  type AstGuard,
  isExternalSourcePath,
  runStandalone,
  type ScanSpec,
} from "./_lib/guard-kit";
import { type RepoKind, type RepoRoot, resolveRepoRoots } from "./_lib/roots";

const ROOT = process.cwd();

const SCAN: ScanSpec = {
  kinds: ALL_REPO_KINDS,
  scope: "source",
  extensions: ["ts", "tsx"],
  frameworkWithin: ["packages/*/src/**", "samples/**", "scripts/**", "bin/**", "packages/*/bin/**"],
  // Prod-boot seeds run in the system scope, whatever the manifest lists as sourceRoots; scripts and bin are operational code.
  extraGlobs: [
    "seeds/**/*.{ts,tsx}",
    "scripts/**/*.{ts,tsx}",
    "bin/**/*.{ts,tsx}",
    "packages/*/bin/**/*.{ts,tsx}",
  ],
};

function repoKindOf(filePath: string, roots: readonly RepoRoot[]): RepoKind | undefined {
  let best: RepoRoot | undefined;
  for (const root of roots) {
    if (!filePath.startsWith(`${root.absPath}/`)) continue;
    if (best === undefined || root.absPath.length > best.absPath.length) best = root;
  }
  return best?.kind;
}

// Receivers that are *context-dependent* allowed for direct writes.
// `tx` / `trx` / `handle` are the tx parameters from
// `r.projection({ apply: (event, tx) => ... })` OR `defineApply((event,
// tx) => ...)` — both are the inline-projection path, which is legitimate.
//
// **Context-dependent** because the same receiver name can also appear in
// `db.transaction(async (tx) => {...})` — that is an ordinary sub-tx in
// production code and MUST be blocked, otherwise it bypasses the ES
// requirement (precedent: run-forget-cleanup.ts did exactly that). The
// guard checks per hit whether the enclosing function is actually a
// projection apply.
const TX_RECEIVER_NAMES = new Set(["tx", "trx", "handle"]);

// db/query function helpers with signature `(db, table, ...)` — table is
// always arg[1]. A direct write on an ES table goes through these just as
// often as through the Drizzle method form. Maps to the coarse op bucket
// for the violation message.
const FN_WRITE_HELPERS = new Map<string, "insert" | "update" | "delete">([
  ["insertOne", "insert"],
  ["insertMany", "insert"],
  ["upsertOnConflict", "insert"],
  ["upsertByPk", "insert"],
  ["updateMany", "update"],
  ["deleteMany", "delete"],
  ["deleteManyBatched", "delete"],
]);

type Violation = {
  file: string;
  line: number;
  receiver: string;
  op: "insert" | "update" | "delete";
  table: string;
  snippet: string;
  /**
   * Which check fired:
   *   - "non-tx-receiver"  → receiver not in TX_RECEIVER_NAMES.
   *   - "tx-outside-apply" → tx receiver, but the enclosing fn is not a
   *                          projection apply (e.g. a db.transaction sub-tx
   *                          in production code).
   */
  kind: "non-tx-receiver" | "tx-outside-apply";
};

// Registrar verbs whose definition object carries an apply that writes with the event's tx.
const PROJECTION_REGISTRATION_CALLS: ReadonlySet<string> = new Set([
  "projection",
  "multiStreamProjection",
  "extendEntityProjection",
]);

// `r.projection(…)` and `projection(…)` are both called "projection".
function calleeNameOf(call: CallExpression): string {
  const callee = call.getExpression();
  return Node.isPropertyAccessExpression(callee) ? callee.getName() : callee.getText();
}

function isProjectionRegistrationArgument(call: Node | undefined, argument: Node): boolean {
  if (!call || !Node.isCallExpression(call)) return false;
  return (
    PROJECTION_REGISTRATION_CALLS.has(calleeNameOf(call)) && call.getArguments().includes(argument)
  );
}

// `const def = { table, apply }; r.projection(def)`: the definition object is hoisted into a variable.
function isHoistedProjectionDefinition(declaration: Node | undefined): boolean {
  if (!declaration || !Node.isVariableDeclaration(declaration)) return false;
  const name = declaration.getNameNode();
  if (!Node.isIdentifier(name)) return false;
  return name
    .findReferencesAsNodes()
    .some((reference) => isProjectionRegistrationArgument(reference.getParent(), reference));
}

// An `apply` is a projection apply only when its object is the definition passed to a projection verb.
function isProjectionDefinition(definition: Node | undefined): boolean {
  if (!definition) return false;
  const wrapped = wrappedExpressionRoot(definition);
  const parent = wrapped.getParent();
  return isProjectionRegistrationArgument(parent, wrapped) || isHoistedProjectionDefinition(parent);
}

function wrappedExpressionRoot(node: Node): Node {
  let current = node;
  let parent = current.getParent();
  while (parent && isExpressionWrapper(parent)) {
    current = parent;
    parent = current.getParent();
  }
  return current;
}

// `apply: …` on an object that is passed to a projection verb.
function isApplyOfProjection(property: Node | undefined): boolean {
  if (!property || !Node.isPropertyAssignment(property)) return false;
  return property.getName() === "apply" && isProjectionDefinition(property.getParent());
}

// `defineApply(fn)`, `{ apply: fn }` or `{ apply: { [EVENT]: fn } }`.
function isProjectionApplyCallback(fn: Node): boolean {
  const parent = fn.getParent();
  if (!parent) return false;
  if (Node.isCallExpression(parent)) return parent.getExpression().getText() === "defineApply";
  if (!Node.isPropertyAssignment(parent)) return false;
  return isApplyOfProjection(parent) || isApplyOfProjection(parent.getParent().getParent());
}

/**
 * A tx receiver is legitimate only inside an inline projection apply —
 * `r.projection({ apply: (event, tx) => ... })` (incl. a nested per-event apply) or `defineApply((event, tx) => ...)` — never a bare `db.transaction(...)`.
 */
function isInsideProjectionApply(callNode: Node): boolean {
  return callNode
    .getAncestors()
    .some(
      (ancestor) =>
        (Node.isArrowFunction(ancestor) || Node.isFunctionExpression(ancestor)) &&
        isProjectionApplyCallback(ancestor),
    );
}

// Extracts (table identifier, db/receiver expression, op) from a write
// call — both forms: the Drizzle method `<recv>.insert(table)` and the
// db/query function `updateMany(db, table, ...)`. Casts around the table arg are
// unwrapped; plain or property-access identifiers (`tables.userTable`) resolve,
// computed tables are skipped, never a false block.
function tableIdentifierOf(node: Node | undefined): Identifier | undefined {
  if (!node) return undefined;
  const unwrapped = unwrapTableExpression(node);
  if (Node.isIdentifier(unwrapped)) return unwrapped;
  if (Node.isPropertyAccessExpression(unwrapped)) return unwrapped.getNameNode();
  return undefined;
}

type ResolvedWrite = {
  tableArg: Identifier;
  receiver: Node;
  op: "insert" | "update" | "delete";
};

// The db/query export a call name stands for: the bare name, or for `import { updateMany as um }`
// the imported (original) name. A local function that happens to share a helper name still counts,
// as before; the table-declaration check keeps unrelated calls out.
function helperOpOf(callee: Identifier): "insert" | "update" | "delete" | undefined {
  const direct = FN_WRITE_HELPERS.get(callee.getText());
  if (direct) return direct;
  for (const declaration of callee.getSymbol()?.getDeclarations() ?? []) {
    if (!Node.isImportSpecifier(declaration)) continue;
    const op = FN_WRITE_HELPERS.get(declaration.getName());
    if (op) return op;
  }
  return undefined;
}

// `queries.updateMany(db, table)` (namespace import) takes the table second, `db.updateMany(table)`
// / `ctx.db.insertOne(table, row)` first. The call alone does not say which one it is, so both
// readings are candidates and the table lookup decides.
function resolveHelperMethodWrites(
  pa: PropertyAccessExpression,
  op: "insert" | "update" | "delete",
  args: readonly Node[],
): ResolvedWrite[] {
  const out: ResolvedWrite[] = [];
  const namespaced = tableIdentifierOf(args[1]);
  if (args[0] && namespaced) out.push({ tableArg: namespaced, receiver: args[0], op });
  const method = tableIdentifierOf(args[0]);
  if (method) out.push({ tableArg: method, receiver: pa.getExpression(), op });
  return out;
}

function resolveWrites(call: CallExpression): ResolvedWrite[] {
  const expr = call.getExpression();
  const args = call.getArguments();

  if (Node.isPropertyAccessExpression(expr)) {
    const m = expr.getName();
    if (m === "insert" || m === "update" || m === "delete") {
      const tableArg = tableIdentifierOf(args[0]);
      return tableArg ? [{ tableArg, receiver: expr.getExpression(), op: m }] : [];
    }
    const helperOp = FN_WRITE_HELPERS.get(m);
    return helperOp ? resolveHelperMethodWrites(expr, helperOp, args) : [];
  }

  if (Node.isIdentifier(expr)) {
    const op = helperOpOf(expr);
    const tableArg = tableIdentifierOf(args[1]);
    if (!op || !args[0] || !tableArg) return [];
    return [{ tableArg, receiver: args[0], op }];
  }

  return [];
}

// Callee names whose result is a table definition: `const xTable = <builder>(...)`.
const TABLE_BUILDER_NAMES: ReadonlySet<string> = new Set([
  "pgTable",
  "table",
  "buildEntityTable",
  "defineUnmanagedTable",
  "deriveEntityTableMeta",
]);

function isTableBuilderCall(call: CallExpression): boolean {
  return TABLE_BUILDER_NAMES.has(calleeNameOf(call));
}

function isTableDeclaration(identifier: Identifier): boolean {
  const symbol = identifier.getSymbol();
  const resolved = symbol?.getAliasedSymbol() ?? symbol;
  return (resolved?.getDeclarations() ?? []).some((decl) => {
    const init = decl.asKind(SyntaxKind.VariableDeclaration)?.getInitializer();
    const builderCall = init?.asKind(SyntaxKind.CallExpression);
    return builderCall !== undefined && isTableBuilderCall(builderCall);
  });
}

// A write whose table argument resolves to a real table declaration — keeps
// `map.delete(key)` / `set.delete(id)` from counting as table writes.
function isTableWriteCall(call: CallExpression): boolean {
  return resolveWrites(call).some(
    (write) => declIdOf(write.tableArg) !== undefined && isTableDeclaration(write.tableArg),
  );
}

// Table declarations count as evidence too: when write resolution breaks
// structurally (`tables.userTable`, re-exports) no write is recognised, but the
// declarations are still visible, so the empty-set canary must not go green.
function hasAnyTableWriteOrDeclaration(files: readonly SourceFile[]): boolean {
  for (const sf of files) {
    if (EXCLUDE.test(sf.getFilePath())) continue;
    for (const call of callExpressionsOf(sf)) {
      if (isTableWriteCall(call) || isTableBuilderCall(call)) return true;
    }
  }
  return false;
}

// A TableId ends in `::<identifier text>`, so a table argument whose text is no ES table name
// can never match; filtering on the name avoids a symbol lookup (TS program build) per call.
function tableNamesOf(tableIds: ReadonlySet<TableId>): Set<string> {
  return new Set([...tableIds].map(tableIdName));
}

// Local names an import can give a table in this file (`import { a as b }` -> b). Syntactic,
// so a rename or barrel re-export never hides an ES table from the name prefilter.
function importedBindingNames(sf: SourceFile): Set<string> {
  const names = new Set<string>();
  for (const declaration of sf.getImportDeclarations()) {
    const defaultName = declaration.getDefaultImport()?.getText();
    if (defaultName) names.add(defaultName);
    for (const specifier of declaration.getNamedImports()) {
      names.add(specifier.getAliasNode()?.getText() ?? specifier.getName());
    }
  }
  return names;
}

const MAX_RECEIVER_TEXT_LENGTH = 60;

// Function-form receivers are arbitrary expressions; keep the message on one greppable line.
function compactReceiverText(node: Node): string {
  return node.getText().replace(/\s+/g, "").slice(0, MAX_RECEIVER_TEXT_LENGTH);
}

// `ctx.db.raw` -> `ctx`: the name the TX-receiver set is checked against.
function leftmostName(expression: Node): string {
  let current = expression;
  while (Node.isPropertyAccessExpression(current)) current = current.getExpression();
  return current.getText();
}

function directWriteOf(
  call: CallExpression,
  write: ResolvedWrite,
  isEsTable: (tableId: TableId) => boolean,
): Omit<Violation, "file"> | undefined {
  const did = declIdOf(write.tableArg);
  if (!did || !isEsTable(did)) return undefined;

  const hit = {
    line: call.getStartLineNumber(),
    receiver: compactReceiverText(write.receiver),
    op: write.op,
    table: write.tableArg.getText(),
    snippet: call.getText().slice(0, 120),
  };
  if (!TX_RECEIVER_NAMES.has(leftmostName(write.receiver))) {
    return { ...hit, kind: "non-tx-receiver" };
  }
  // A tx receiver is only legitimate when the write actually sits
  // inside a projection-apply callback. A sub-tx pattern like
  // `db.transaction(async (tx) => { tx.update(esTable)...})` falls
  // through here because there's no apply-property/defineApply wrapper.
  if (isInsideProjectionApply(call)) return undefined;
  return { ...hit, kind: "tx-outside-apply" };
}

export function scanDirectWrites(
  sf: SourceFile,
  esTables: ReadonlySet<TableId>,
  externalEsTables: ExternalEsTables = createExternalEsTables(sf.getProject()),
): Omit<Violation, "file">[] {
  const out: Omit<Violation, "file">[] = [];
  // Superset of every name a write may use for an ES table: definition names plus import bindings.
  const candidateNames = new Set([...tableNamesOf(esTables), ...importedBindingNames(sf)]);
  const isEsTable = (did: TableId) =>
    esTables.has(did) || (isExternalSourcePath(tableIdFilePath(did)) && externalEsTables.has(did));
  for (const call of callExpressionsOf(sf)) {
    for (const write of resolveWrites(call)) {
      if (!candidateNames.has(write.tableArg.getText())) continue;
      const hit = directWriteOf(call, write, isEsTable);
      if (hit) out.push(hit);
    }
  }
  return out;
}

function directWriteViolations(
  files: readonly SourceFile[],
  roots: readonly RepoRoot[],
  esTables: ReadonlySet<TableId>,
): DirectWriteViolation[] {
  // Shared across files for its catalog cache; undefined only when there is nothing to scan.
  const externalEsTables = files[0] && createExternalEsTables(files[0].getProject());
  return files.flatMap((sf) => {
    const file = sf.getFilePath();
    if (isExcludedFromDirectWriteScan(file, repoKindOf(file, roots) ?? "app")) return [];
    return scanDirectWrites(sf, esTables, externalEsTables).map((hit) => ({
      file: path.relative(ROOT, file),
      line: hit.line,
      message: `[${hit.kind}] ${hit.receiver}.${hit.op}(${hit.table}) — ${hit.snippet}`,
    }));
  });
}

export const guard: AstGuard = {
  name: "Direct-Entity-Writes Guard",
  scan: SCAN,
  security: true,
  hint:
    "Write ES-entity tables through the entity write handlers / event-store executor or inside an r.projection apply (tx receiver); a direct insert/update/delete lets the projection row drift from the event stream. " +
    "For a BLOCKED scan, check that the scan still covers the files declaring r.entity / createEventStoreExecutor.",
  run(files, roots = resolveRepoRoots()) {
    // Merge all collections BEFORE the empty-set check — otherwise a repo that only uses r.entity
    // would skip every scan: the canary fires falsely and writes on entity tables go undetected.
    const esTables = collectScopeEsTables(files);
    const writeViolations = directWriteViolations(files, roots, esTables);
    if (esTables.size > 0) {
      return { violations: [...catalogViolations(files, esTables), ...writeViolations] };
    }

    // Writes on catalog tables of installed packages are real findings even without own ES tables.
    // An empty set means either the repo has no event store at all, or the
    // scan lost the ES definitions while table writes are still present.
    if (writeViolations.length > 0 || !hasAnyTableWriteOrDeclaration(files)) {
      return { violations: writeViolations };
    }
    return {
      violations: [
        {
          file: "<scan>",
          line: 0,
          message:
            "BLOCKED: guard found table writes or table declarations but no createEventStoreExecutor or r.entity projection tables — scan is probably misconfigured.",
        },
      ],
    };
  },
  writeBaseline(files) {
    writeCatalogs(files, collectScopeEsTables(files));
  },
};

// Run only when invoked as a script — tests import the helpers without
// triggering the scan + console output.
if (import.meta.main) runStandalone(guard);
