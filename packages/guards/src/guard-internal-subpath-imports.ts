#!/usr/bin/env bun
/**
 * Guard: keeps the row-level-security escape hatches out of consumer code.
 *
 * 1. Outside the framework repo nothing may import `@cosmicdrift/kumiko-framework/internal/*`.
 * 2. `runInRowLevelSecurityScope`, `runInSystemRowLevelSecurityScope` and
 *    `tenantRowLevelSecurityScope` from `@cosmicdrift/kumiko-testing/helpers` are test-only.
 * 3. `runInSystemRowLevelSecurityScope` and `systemScopedRunner` take a non-empty string literal
 *    reason, so every system-scope entry stays greppable. An object literal passed to
 *    `createTenantDb` with `mode: "system"` carries the same kind of `reason`.
 *
 * Usage:
 *   bun guards/guard-internal-subpath-imports.ts
 *
 * Exit 1 on violations, 0 when clean.
 */

import {
  type CallExpression,
  type ExportDeclaration,
  type ImportDeclaration,
  Node,
  type SourceFile,
  SyntaxKind,
} from "ts-morph";
import { findRepoRootFor } from "./_lib/baseline-compare";
import { callExpressionsOf } from "./_lib/descendants-of-kind";
import { mayContainEscapedLiteral } from "./_lib/escaped-literal";
import {
  ALL_REPO_KINDS,
  type AstGuard,
  isAllowlisted,
  relFromRepoRoot,
  runStandalone,
  type ScanSpec,
} from "./_lib/guard-kit";
import { resolveRepoRoots } from "./_lib/roots";
import { isTestFilePath } from "./_lib/test-file";

const SCAN: ScanSpec = {
  kinds: ALL_REPO_KINDS,
  scope: "source+tests",
  extensions: ["ts", "tsx"],
  frameworkWithin: ["packages/*/src/**", "samples/**"],
};

const INTERNAL_PREFIX = "@cosmicdrift/kumiko-framework/internal/";
const TESTING_HELPERS = "@cosmicdrift/kumiko-testing/helpers";

const TEST_ONLY_SCOPE_SYMBOLS = new Set([
  "createTenantDb",
  "runInRowLevelSecurityScope",
  "runInSystemRowLevelSecurityScope",
  "tenantRowLevelSecurityScope",
]);

// Position of the reason argument per call.
const REASON_ARG_INDEX: Record<string, number> = {
  runInSystemRowLevelSecurityScope: 0,
  systemScopedRunner: 1,
};

// Exercises the empty-reason rejection, so it passes empty literals on purpose.
const REASON_RULE_EXEMPT = [
  /^packages\/framework\/src\/db\/__tests__\/row-level-security-scope\.test\.ts$/,
];

// These forward a reason their own caller already supplied as a literal.
const FORWARDED_TENANT_DB_REASON_ALLOWLIST = [
  /^packages\/framework\/src\/db\/tenant-db\.ts$/,
  /^packages\/framework\/src\/db\/cross-tenant-reads\.ts$/,
];

type Finding = { line: number; message: string };

// Skips a full-tree walk when no name it looks for appears in the file. A unicode
// escape could spell a name without its plain text, so any `\u` keeps the walk.
function mayMention(sf: SourceFile, names: readonly string[]): boolean {
  const text = sf.getFullText();
  return mayContainEscapedLiteral(text) || names.some((name) => text.includes(name));
}

// Literal text of a string argument; for a template with substitutions only its static head.
function staticSpecifierHead(arg: Node): string | undefined {
  const kind = arg.getKind();
  if (kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral) {
    return arg.getText().slice(1, -1);
  }
  if (kind === SyntaxKind.TemplateExpression) {
    return arg.asKindOrThrow(SyntaxKind.TemplateExpression).getHead().getLiteralText();
  }
  return undefined;
}

// `import m = require("x")`
function requireSpecifierOf(reference: Node): string | undefined {
  if (!Node.isExternalModuleReference(reference)) return undefined;
  const expression = reference.getExpression();
  return expression === undefined ? undefined : staticSpecifierHead(expression);
}

// `import("x")` and `require("x")`
function loadedSpecifierOf(call: CallExpression): string | undefined {
  const callee = call.getExpression();
  const isDynamicImport = callee.getKind() === SyntaxKind.ImportKeyword;
  const isRequire = callee.getKind() === SyntaxKind.Identifier && callee.getText() === "require";
  if (!isDynamicImport && !isRequire) return undefined;
  const arg = call.getArguments()[0];
  return arg === undefined ? undefined : staticSpecifierHead(arg);
}

function findInternalImports(sf: SourceFile): Finding[] {
  const references = [
    ...[...sf.getImportDeclarations(), ...sf.getExportDeclarations()].map((decl) => ({
      node: decl,
      specifier: decl.getModuleSpecifierValue(),
    })),
    ...sf.getDescendantsOfKind(SyntaxKind.ImportEqualsDeclaration).map((decl) => ({
      node: decl,
      specifier: requireSpecifierOf(decl.getModuleReference()),
    })),
    ...callExpressionsOf(sf).map((call) => ({ node: call, specifier: loadedSpecifierOf(call) })),
  ];
  return references.flatMap(({ node, specifier }) => {
    if (!specifier?.startsWith(INTERNAL_PREFIX)) return [];
    const message = `[internal-import] "${specifier}" is framework-internal; consumer code must not import it`;
    return [{ line: node.getStartLineNumber(), message }];
  });
}

// `export * from` / `export * as ns from`: no named exports to inspect.
function isStarReexport(decl: ImportDeclaration | ExportDeclaration): boolean {
  return !("getNamedImports" in decl) && decl.getNamedExports().length === 0;
}

function testOnlySymbolFinding(node: Node, name: string): Finding {
  return {
    line: node.getStartLineNumber(),
    message: `[test-only-scope] ${name} from ${TESTING_HELPERS} is allowed in test files only`,
  };
}

function findTestOnlyScopeImports(sf: SourceFile): Finding[] {
  const declared = [...sf.getImportDeclarations(), ...sf.getExportDeclarations()]
    .filter((decl) => decl.getModuleSpecifierValue() === TESTING_HELPERS)
    .flatMap((decl) => {
      const named =
        "getNamedImports" in decl
          ? decl.getNamedImports().map((n) => n.getName())
          : decl.getNamedExports().map((n) => n.getName());
      const found = named
        .filter((name) => TEST_ONLY_SCOPE_SYMBOLS.has(name))
        .map((name) => testOnlySymbolFinding(decl, name));
      if (!isStarReexport(decl)) return found;
      const message = `[test-only-scope] export * from ${TESTING_HELPERS} re-exports the test-only scope helpers; allowed in test files only`;
      return [{ line: decl.getStartLineNumber(), message }, ...found];
    });
  const namespaces = new Set(
    sf
      .getImportDeclarations()
      .filter((decl) => decl.getModuleSpecifierValue() === TESTING_HELPERS)
      .flatMap((decl) => decl.getNamespaceImport()?.getText() ?? []),
  );
  if (namespaces.size === 0) return declared;
  const accessed = sf
    .getDescendantsOfKind(SyntaxKind.PropertyAccessExpression)
    .filter((access) => TEST_ONLY_SCOPE_SYMBOLS.has(access.getName()))
    .filter((access) => namespaces.has(access.getExpression().getText()))
    .map((access) => testOnlySymbolFinding(access, access.getName()));
  return [...declared, ...accessed];
}

// Maps local binding names (aliases included) to the symbol they import.
function localNamesOf(sf: SourceFile, symbols: ReadonlySet<string>): Map<string, string> {
  const names = new Map<string, string>();
  for (const decl of sf.getImportDeclarations()) {
    for (const named of decl.getNamedImports()) {
      const original = named.getName();
      if (symbols.has(original)) names.set(named.getAliasNode()?.getText() ?? original, original);
    }
  }
  for (const symbol of symbols) {
    if (!names.has(symbol)) names.set(symbol, symbol);
  }
  return names;
}

function isNonEmptyStringLiteral(node: { getKind(): SyntaxKind; getText(): string }): boolean {
  const kind = node.getKind();
  if (kind !== SyntaxKind.StringLiteral && kind !== SyntaxKind.NoSubstitutionTemplateLiteral) {
    return false;
  }
  return node.getText().slice(1, -1).trim() !== "";
}

// `fn(...)` through a local binding (aliases included) or `<namespace>.fn(...)` by property name.
function reasonSymbolOf(callee: Node, locals: ReadonlyMap<string, string>): string | undefined {
  if (callee.getKind() === SyntaxKind.Identifier) return locals.get(callee.getText());
  if (callee.getKind() === SyntaxKind.PropertyAccessExpression) {
    const name = callee.asKindOrThrow(SyntaxKind.PropertyAccessExpression).getName();
    return Object.hasOwn(REASON_ARG_INDEX, name) ? name : undefined;
  }
  return undefined;
}

function findReasonViolations(sf: SourceFile): Finding[] {
  if (!mayMention(sf, Object.keys(REASON_ARG_INDEX))) return [];
  const locals = localNamesOf(sf, new Set(Object.keys(REASON_ARG_INDEX)));
  return callExpressionsOf(sf).flatMap((call) => {
    const symbol = reasonSymbolOf(call.getExpression(), locals);
    if (symbol === undefined) return [];
    const position = REASON_ARG_INDEX[symbol] ?? 0;
    const reasonArg = call.getArguments()[position];
    if (reasonArg !== undefined && isNonEmptyStringLiteral(reasonArg)) return [];
    const message = `[system-scope-reason] ${symbol} needs a non-empty string literal reason as argument ${position + 1}`;
    return [{ line: call.getStartLineNumber(), message }];
  });
}

function isSystemModeProperty(prop: Node): boolean {
  if (prop.getKind() !== SyntaxKind.PropertyAssignment) return false;
  const assignment = prop.asKindOrThrow(SyntaxKind.PropertyAssignment);
  return assignment.getName() === "mode" && assignment.getInitializer()?.getText() === '"system"';
}

function isSystemTenantDbWithoutReason(call: CallExpression): boolean {
  const callee = call.getExpression();
  const calleeName =
    callee.asKind(SyntaxKind.PropertyAccessExpression)?.getName() ?? callee.getText();
  if (calleeName !== "createTenantDb") return false;
  const options = call.getArguments()[0]?.asKind(SyntaxKind.ObjectLiteralExpression);
  if (options === undefined || !options.getProperties().some(isSystemModeProperty)) return false;
  const reason = options.getProperty("reason")?.asKind(SyntaxKind.PropertyAssignment);
  const initializer = reason?.getInitializer();
  return initializer === undefined || !isNonEmptyStringLiteral(initializer);
}

function findTenantDbReasonViolations(sf: SourceFile): Finding[] {
  if (!mayMention(sf, ["createTenantDb"])) return [];
  return callExpressionsOf(sf)
    .filter(isSystemTenantDbWithoutReason)
    .map((call) => ({
      line: call.getStartLineNumber(),
      message:
        '[tenant-db-system-reason] createTenantDb({ mode: "system" }) needs a non-empty string literal `reason`',
    }));
}

export const guard: AstGuard = {
  name: "Internal-Subpath-Imports Guard",
  scan: SCAN,
  hint: "Consumer repos use the public subpaths only; `@cosmicdrift/kumiko-framework/internal/*` is for framework packages. Scope helpers from kumiko-testing/helpers belong in tests. The full createTenantDb (system mode, grants) from kumiko-testing/helpers is test-only; production code uses the tenant-only createTenantDb from the db subpath. Every system-scope entry, including createTenantDb with mode system, passes a specific string-literal reason (why it needs cross-tenant access).",
  run(files, roots = resolveRepoRoots()) {
    const violations = files.flatMap((sf) => {
      const file = sf.getFilePath();
      const rel = relFromRepoRoot(file, roots);
      const isFrameworkRepo = findRepoRootFor(file, roots)?.kind === "framework";
      const findings = [
        ...(isFrameworkRepo ? [] : findInternalImports(sf)),
        ...(isTestFilePath(rel) ? [] : findTestOnlyScopeImports(sf)),
        ...(isAllowlisted(rel, REASON_RULE_EXEMPT) ? [] : findReasonViolations(sf)),
        ...(isAllowlisted(rel, FORWARDED_TENANT_DB_REASON_ALLOWLIST)
          ? []
          : findTenantDbReasonViolations(sf)),
      ];
      return findings.map((finding) => ({ file: rel, ...finding }));
    });

    return { violations };
  },
};

if (import.meta.main) runStandalone(guard);
