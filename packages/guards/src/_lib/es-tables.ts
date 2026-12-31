// Which tables of the scanned sources are event-sourced projections, and which files count.
import {
  type AsExpression,
  type CallExpression,
  type Identifier,
  Node,
  type NonNullExpression,
  type ObjectLiteralExpression,
  type ParenthesizedExpression,
  type SatisfiesExpression,
  type SourceFile,
  SyntaxKind,
  type TypeAssertion,
} from "ts-morph";
import { callExpressionsOf } from "./descendants-of-kind";
import type { RepoKind } from "./roots";

// Files that are NOT checked. Tests + the event-store executor itself + dist, in every repo; in the
// framework repo also the testing helpers of its packages (`packages/testing`,
// `packages/<pkg>/src/**/testing(.ts|/)`, only imported by tests). A `testing/` folder in app code
// is scanned, also when the app has a `packages/` layout.
const EXCLUDE_IN_EVERY_REPO =
  /(^|\/)(dist|node_modules)\/|__tests__\/|\.test\.tsx?$|\.integration\.tsx?$|\/event-store-executor\.ts$|scripts\/guard-direct-entity-writes\.ts$/;
const FRAMEWORK_TESTING_HELPERS = /\/packages\/(testing\/|[^/]+\/src\/(.*\/)?testing(\.ts|\/))/;
// For callers without a repo kind (catalog and canary scans), which only need the framework superset.
export const EXCLUDE = new RegExp(
  `${EXCLUDE_IN_EVERY_REPO.source}|${FRAMEWORK_TESTING_HELPERS.source}`,
);

export function isExcludedFromDirectWriteScan(filePath: string, repoKind: RepoKind): boolean {
  if (EXCLUDE_IN_EVERY_REPO.test(filePath)) return true;
  return repoKind === "framework" && FRAMEWORK_TESTING_HELPERS.test(filePath);
}

// `table as EntityTableMeta`, `(table)`, `table!`, `<T>table`, `table satisfies T` all name the same table.
export function isExpressionWrapper(
  node: Node,
): node is
  | AsExpression
  | SatisfiesExpression
  | ParenthesizedExpression
  | NonNullExpression
  | TypeAssertion {
  return (
    Node.isAsExpression(node) ||
    Node.isSatisfiesExpression(node) ||
    Node.isParenthesizedExpression(node) ||
    Node.isNonNullExpression(node) ||
    Node.isTypeAssertion(node)
  );
}

export function unwrapTableExpression(node: Node): Node {
  let current = node;
  while (isExpressionWrapper(current)) {
    current = current.getExpression();
  }
  return current;
}

// Identity of a table declaration: absolute file path + identifier name.
// Text-only names collide across samples (currencies-global.invoiceTable vs.
// beammycar.invoiceTable would look the same); resolving to the underlying
// declaration disambiguates them.
export type TableId = string; // "${filePath}::${name}"

export function declIdOf(id: Identifier): TableId | undefined {
  const symbol = id.getSymbol();
  if (!symbol) return undefined;
  // An imported identifier's own declaration is the ImportSpecifier; follow the alias
  // chain (barrels, renames) so the ID matches the one built at the definition.
  const resolved = symbol.isAlias() ? (symbol.getAliasedSymbol() ?? symbol) : symbol;
  const decls = resolved.getDeclarations();
  if (decls.length === 0) return undefined;
  // Param-only symbols are factory pass-throughs — skip.
  if (decls.every((d) => d.getKind() === SyntaxKind.Parameter)) return undefined;
  const first = decls[0];
  if (!first) return undefined;
  const name = Node.hasName(first) ? first.getName() : id.getText();
  return `${first.getSourceFile().getFilePath()}::${name}`;
}

// The `table` binding of `const { executor, table: fooTable } = createEntityExecutor(entity)`.
function entityExecutorTableBinding(call: CallExpression): Identifier | undefined {
  const declaration = call.getParentIfKind(SyntaxKind.VariableDeclaration);
  const pattern = declaration?.getNameNode();
  if (!pattern || !Node.isObjectBindingPattern(pattern)) return undefined;
  const element = pattern
    .getElements()
    .find((el) => (el.getPropertyNameNode() ?? el.getNameNode()).getText() === "table");
  const nameNode = element?.getNameNode();
  return nameNode && Node.isIdentifier(nameNode) ? nameNode : undefined;
}

// The table identifier a `createEventStoreExecutor` / `createEntityExecutor` call names.
function executorTableIdentifier(call: CallExpression): Identifier | undefined {
  const callee = call.getExpression().getText();
  if (callee === "createEntityExecutor") return entityExecutorTableBinding(call);
  if (callee !== "createEventStoreExecutor") return undefined;
  const firstArg = call.getArguments()[0];
  return firstArg && unwrapTableExpression(firstArg).asKind(SyntaxKind.Identifier);
}

export function collectEsTables(files: readonly SourceFile[]): Set<TableId> {
  const tables = new Set<TableId>();
  for (const sf of files) {
    const text = sf.getFullText();
    if (!text.includes("createEventStoreExecutor") && !text.includes("createEntityExecutor")) {
      continue;
    }
    for (const call of callExpressionsOf(sf)) {
      const id = executorTableIdentifier(call);
      // Repo convention: projection-tables follow `<name>Table`. Secondary
      // filter that catches factory-of-factory pass-throughs even if
      // symbol resolution somehow succeeds on a `table` parameter.
      if (!id || !/^[a-z]\w*Table$/.test(id.getText())) continue;

      const did = declIdOf(id);
      if (did) tables.add(did);
    }
  }
  return tables;
}

function unwrappedIdentifierDeclId(node: Node | undefined): TableId | undefined {
  const identifier = node && unwrapTableExpression(node).asKind(SyntaxKind.Identifier);
  return identifier ? declIdOf(identifier) : undefined;
}

// The `backingTable` override of `r.entity({ name, ...def, backingTable })`.
function entityTableOverrideId(definition: ObjectLiteralExpression): TableId | undefined {
  const tableProp = definition.getProperty("backingTable");
  if (tableProp?.getKind() !== SyntaxKind.PropertyAssignment) return undefined;
  return unwrappedIdentifierDeclId(
    tableProp.asKindOrThrow(SyntaxKind.PropertyAssignment).getInitializer(),
  );
}

// The entity definition spread into `r.entity({ name, ...def })`.
function spreadEntityDefinitionId(definition: ObjectLiteralExpression): TableId | undefined {
  for (const property of definition.getProperties()) {
    if (property.getKind() !== SyntaxKind.SpreadAssignment) continue;
    const spreadId = unwrappedIdentifierDeclId(
      property.asKindOrThrow(SyntaxKind.SpreadAssignment).getExpression(),
    );
    if (spreadId) return spreadId;
  }
  return undefined;
}

type EntityRegistration = {
  readonly entityDid: TableId | undefined;
  readonly overrideTableDid: TableId | undefined;
};

const ENTITY_REGISTRATION_METHOD = "entity";
const CRUD_REGISTRATION_METHOD = "crud";

function entityRegistrationOf(call: CallExpression): EntityRegistration | undefined {
  const expr = call.getExpression();
  if (expr.getKind() !== SyntaxKind.PropertyAccessExpression) return undefined;
  const method = expr.asKindOrThrow(SyntaxKind.PropertyAccessExpression).getName();
  const isCrud = method === CRUD_REGISTRATION_METHOD;
  if (!isCrud && method !== ENTITY_REGISTRATION_METHOD) return undefined;
  const argument = call.getArguments()[0];
  const entityDid = unwrappedIdentifierDeclId(argument);
  if (isCrud || entityDid) return { entityDid, overrideTableDid: undefined };
  const definition = argument?.asKind(SyntaxKind.ObjectLiteralExpression);
  if (!definition) return undefined;
  return {
    entityDid: spreadEntityDefinitionId(definition),
    overrideTableDid: entityTableOverrideId(definition),
  };
}

function isParameterBound(identifier: Identifier): boolean {
  const declarations = identifier.getSymbol()?.getDeclarations() ?? [];
  return declarations.some(
    (d) => Node.isParameterDeclaration(d) || d.getFirstAncestorByKind(SyntaxKind.Parameter),
  );
}

// `const xTable = buildEntityTable(<entityDef>, options?)` with a rebuildable entityDef. A factory
// parameter cannot be traced to its registration, so it counts as rebuildable: fail closed.
function rebuildableEntityTableDeclId(
  call: CallExpression,
  rebuildableEntities: ReadonlySet<TableId>,
): TableId | undefined {
  if (call.getExpression().getText() !== "buildEntityTable") return undefined;
  const argument = call.getArguments()[0];
  const entity = argument && unwrapTableExpression(argument).asKind(SyntaxKind.Identifier);
  if (!entity) return undefined;
  const entityDid = declIdOf(entity);
  const registered = entityDid !== undefined && rebuildableEntities.has(entityDid);
  if (!registered && !(rebuildableEntities.size > 0 && isParameterBound(entity))) return undefined;
  const nameNode = call.getFirstAncestorByKind(SyntaxKind.VariableDeclaration)?.getNameNode();
  if (nameNode?.getKind() !== SyntaxKind.Identifier) return undefined;
  return declIdOf(nameNode.asKindOrThrow(SyntaxKind.Identifier));
}

const ENTITY_METHOD_ACCESS = /\.\s*(?:entity|crud)\b/;

// Tables registered via `r.entity({ name, ...entityDef })` as a rebuildable implicit
// projection, linked entity→table via the shared entity-def symbol, not by name string
// (see the header of guard-direct-entity-writes.ts).
export function collectEntityProjectionTables(files: readonly SourceFile[]): Set<TableId> {
  const rebuildableEntities = new Set<TableId>();
  const tables = new Set<TableId>();

  // Pass 1: entity-def decls that r.entity makes rebuildable (+ {table} override).
  for (const sf of files) {
    if (!ENTITY_METHOD_ACCESS.test(sf.getFullText())) continue;
    for (const call of callExpressionsOf(sf)) {
      const registration = entityRegistrationOf(call);
      if (!registration) continue;
      if (registration.entityDid) rebuildableEntities.add(registration.entityDid);
      if (registration.overrideTableDid) tables.add(registration.overrideTableDid);
    }
  }

  // Pass 2: `const xTable = buildEntityTable(<entityDef>)` where entityDef
  // is in the rebuildable set → xTable is a rebuildable entity table.
  for (const sf of files) {
    if (!sf.getFullText().includes("buildEntityTable")) continue;
    for (const call of callExpressionsOf(sf)) {
      const did = rebuildableEntityTableDeclId(call, rebuildableEntities);
      if (did) tables.add(did);
    }
  }

  return tables;
}

const PROJECTION_METHOD_ACCESS = /\.\s*projection\b/;

function projectionTableIdentifier(call: CallExpression): Identifier | undefined {
  const callee = call.getExpression().asKind(SyntaxKind.PropertyAccessExpression);
  if (callee?.getName() !== "projection") return undefined;
  const definition = call.getArguments()[0]?.asKind(SyntaxKind.ObjectLiteralExpression);
  const property = definition?.getProperty("table");
  if (Node.isShorthandPropertyAssignment(property)) return property.getNameNode();
  const initializer = property?.asKind(SyntaxKind.PropertyAssignment)?.getInitializer();
  return initializer && unwrapTableExpression(initializer).asKind(SyntaxKind.Identifier);
}

// The `table` of `r.projection({ table, apply })`: an event-fed read model, so only its apply
// (tx receiver) may write it. Shorthand `{ table }` is a name-only reference to the same symbol.
export function collectProjectionTables(files: readonly SourceFile[]): Set<TableId> {
  const tables = new Set<TableId>();
  for (const sf of files) {
    if (!PROJECTION_METHOD_ACCESS.test(sf.getFullText())) continue;
    for (const call of callExpressionsOf(sf)) {
      const identifier = projectionTableIdentifier(call);
      const did = identifier && declIdOf(identifier);
      if (did) tables.add(did);
    }
  }
  return tables;
}

export function collectScopeEsTables(files: readonly SourceFile[]): Set<TableId> {
  return new Set<TableId>([
    ...collectEsTables(files),
    ...collectEntityProjectionTables(files),
    ...collectProjectionTables(files),
  ]);
}

export function tableIdFilePath(tableId: TableId): string {
  return tableId.slice(0, tableId.lastIndexOf("::"));
}

export function tableIdName(tableId: TableId): string {
  return tableId.slice(tableId.lastIndexOf("::") + 2);
}
