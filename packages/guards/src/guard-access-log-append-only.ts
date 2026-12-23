#!/usr/bin/env bun
/**
 * Guard: store_access_log is written only from audit/access-log.ts, and only by insert; rows leave it solely through pruneExpiredAccessLog and accessLogTenantDestroyHook.
 * Any write call that names accessLogTable (or its meta), and any raw INSERT/UPDATE/DELETE/TRUNCATE
 * SQL on store_access_log, in another source file is a violation; inside access-log.ts an update
 * is one too, as is a delete outside the two functions. The log is the evidence of who read what,
 * so it has no update path and no ad-hoc cleanup.
 *
 * Usage:
 *   bun packages/guards/src/guard-access-log-append-only.ts
 */

import type { SourceFile } from "ts-morph";
import { Node, SyntaxKind } from "ts-morph";
import { callExpressionsOf } from "./_lib/descendants-of-kind";
import {
  type AstGuard,
  type GuardViolation,
  relFromRepoRoot,
  runStandalone,
  type ScanSpec,
} from "./_lib/guard-kit";
import { type RepoRoot, resolveRepoRoots } from "./_lib/roots";

const SCAN: ScanSpec = { scope: "source", extensions: ["ts", "tsx"] };

const HOME = /^packages\/bundled-features\/src\/audit\/access-log\.ts$/;
const TABLE_NAMES: ReadonlySet<string> = new Set(["accessLogTable", "accessLogTableMeta"]);
const INSERT_VERBS: ReadonlySet<string> = new Set(["insertOne", "insertMany"]);
const UPDATE_VERBS: ReadonlySet<string> = new Set(["update", "updateOne", "updateMany", "upsert"]);
const DELETE_VERBS: ReadonlySet<string> = new Set(["delete", "deleteOne", "deleteMany"]);
const DELETERS: ReadonlySet<string> = new Set([
  "pruneExpiredAccessLog",
  "accessLogTenantDestroyHook",
]);
const RAW_WRITE_RE =
  /\b(insert\s+into|update|delete\s+from|truncate(\s+table)?)\s+"?store_access_log\b/i;
const MENTIONS_ACCESS_LOG_RE = /store_access_log|accessLogTable/i;

function calleeName(callee: Node): string | undefined {
  if (Node.isIdentifier(callee)) return callee.getText();
  if (Node.isPropertyAccessExpression(callee)) return callee.getName();
  return undefined;
}

function enclosingFunctionName(node: Node): string | undefined {
  const fn = node.getFirstAncestor(
    (a) =>
      Node.isFunctionDeclaration(a) ||
      Node.isArrowFunction(a) ||
      Node.isFunctionExpression(a) ||
      Node.isMethodDeclaration(a),
  );
  if (!fn) return undefined;
  if (Node.isFunctionDeclaration(fn) || Node.isMethodDeclaration(fn)) return fn.getName();
  const decl = fn.getFirstAncestorByKind(SyntaxKind.VariableDeclaration);
  return decl?.getName();
}

function collect(sourceFile: SourceFile, roots: readonly RepoRoot[]): GuardViolation[] {
  const file = relFromRepoRoot(sourceFile.getFilePath(), roots);
  // Tests seed rows through insertOne, and the guard's own fixtures spell the forbidden SQL.
  if (/(^|\/)__tests__\//.test(file)) return [];
  // Both checks below compare raw source text, so a finding needs one of these names in the file.
  if (!MENTIONS_ACCESS_LOG_RE.test(sourceFile.getFullText())) return [];
  const inHome = HOME.test(file);
  const out: GuardViolation[] = [];
  for (const call of callExpressionsOf(sourceFile)) {
    const name = calleeName(call.getExpression());
    if (name === undefined) continue;
    const touchesLog = call
      .getArguments()
      .some((arg) => Node.isIdentifier(arg) && TABLE_NAMES.has(arg.getText()));
    if (!touchesLog) continue;
    const line = call.getStartLineNumber();
    if (INSERT_VERBS.has(name) && !inHome) {
      out.push({
        file,
        line,
        message: `${name} on store_access_log outside audit/access-log.ts: use recordAccess or the token access functions of the audit feature`,
      });
    } else if (UPDATE_VERBS.has(name)) {
      out.push({
        file,
        line,
        message: `${name} on store_access_log: the access log has no update path`,
      });
    } else if (DELETE_VERBS.has(name)) {
      const owner = enclosingFunctionName(call);
      if (!inHome || owner === undefined || !DELETERS.has(owner)) {
        out.push({
          file,
          line,
          message: `${name} on store_access_log: only pruneExpiredAccessLog and accessLogTenantDestroyHook delete rows`,
        });
      }
    }
  }
  const literals = [
    ...sourceFile.getDescendantsOfKind(SyntaxKind.StringLiteral),
    ...sourceFile.getDescendantsOfKind(SyntaxKind.NoSubstitutionTemplateLiteral),
    ...sourceFile.getDescendantsOfKind(SyntaxKind.TemplateExpression),
  ];
  for (const lit of literals) {
    if (RAW_WRITE_RE.test(lit.getText())) {
      out.push({
        file,
        line: lit.getStartLineNumber(),
        message:
          "raw SQL write on store_access_log: the access log is append-only through audit/access-log.ts",
      });
    }
  }
  return out;
}

export const guard: AstGuard = {
  name: "Access-Log-Append-Only Guard",
  scan: SCAN,
  hint:
    "Write access records through recordAccess or recordTokenAccess/recordTokenRejection. Rows leave " +
    "the log only by retention (pruneExpiredAccessLog) or tenant destruction (accessLogTenantDestroyHook).",
  run(files, roots: readonly RepoRoot[] = resolveRepoRoots()) {
    return { violations: files.flatMap((sf) => collect(sf, roots)) };
  },
};

if (import.meta.main) runStandalone(guard);
