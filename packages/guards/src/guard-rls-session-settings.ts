#!/usr/bin/env bun
/**
 * Guard: row-level-security settings are transaction-local and written in one place.
 *
 * The scope lives in the `kumiko.*` settings that `packages/framework/src/db/queries/rls-scope.ts`
 * sets per statement transaction. A session-level setting survives on a pooled connection and leaks
 * one request's scope into the next, so in every source and test string:
 *
 * 1. `SET kumiko.…` / `SET SESSION kumiko.…` is flagged (use `SET LOCAL`).
 * 2. Every `set_config` passes the literal `true` as is_local.
 * 3. Outside rls-scope.ts, non-test code writes no `kumiko.*` setting at all, and a `set_config`
 *    with a dynamic setting name is flagged because it cannot be proven to leave `kumiko.*` alone.
 *
 * `.sql` files (consumer migrations) are checked statement by statement under the same rules.
 * Files under a `migrations/` directory also fail on a write to an event-store table
 * (`kumiko_events`, `kumiko_snapshots`, `kumiko_archived_streams`) and on RLS-weakening DDL
 * (`DISABLE` / `NO FORCE ROW LEVEL SECURITY`, `DROP POLICY`) that the same file does not undo:
 * migrations run as the table owner, so neither the runtime lock nor RLS stops them. DML on
 * `read_*` / `kumiko_*` tables has its own guard (guard-migration-dml.ts).
 *
 * Usage:
 *   bun guards/guard-rls-session-settings.ts
 *
 * Exit 1 on violations, 0 when clean.
 */

import { existsSync, readFileSync } from "node:fs";
import { Glob } from "bun";
import { Node, type SourceFile, SyntaxKind } from "ts-morph";
import { decodedLiteralText, mayContainEscapedLiteral } from "./_lib/escaped-literal";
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

const SCOPE_WRITER = [/^packages\/framework\/src\/db\/queries\/rls-scope\.ts$/];
const ES_MAINTENANCE_WRITER = [/^packages\/framework\/src\/db\/queries\/es-maintenance\.ts$/];

// The assignment tail separates SQL from prose such as "Set kumiko.deploy.infraRef to an infra tag".
const ASSIGNMENT = String.raw`"?kumiko\.[\w.]+"?\s*(?:=|TO\s+['"$\d])`;
const SESSION_SET_RE = new RegExp(String.raw`\bSET\s+(?:SESSION\s+)?${ASSIGNMENT}`, "i");
const LOCAL_SET_RE = new RegExp(String.raw`\bSET\s+LOCAL\s+${ASSIGNMENT}`, "i");
const SET_CONFIG_CALL_RE = /\bset_config\s*\(/gi;

const QUOTES = "'\"`";
const OPENERS = "([{";
const CLOSERS = ")]}";

// Top-level comma-separated arguments of the call whose "(" ends right before `from`.
function callArguments(text: string, from: number): string[] {
  const args: string[] = [];
  let depth = 0;
  let quote: string | undefined;
  let current = "";
  for (let i = from; i < text.length; i++) {
    const c = text.charAt(i);
    if (quote !== undefined) {
      current += c;
      if (c === quote) quote = undefined;
      continue;
    }
    if (QUOTES.includes(c)) quote = c;
    else if (OPENERS.includes(c)) depth++;
    else if (CLOSERS.includes(c)) {
      if (depth === 0) break;
      depth--;
    } else if (c === "," && depth === 0) {
      args.push(current.trim());
      current = "";
      continue;
    }
    current += c;
  }
  args.push(current.trim());
  return args;
}

function setConfigCalls(text: string): string[][] {
  return [...text.matchAll(SET_CONFIG_CALL_RE)].map((m) =>
    callArguments(text, m.index + m[0].length).map((arg) => arg.toLowerCase()),
  );
}

function isKumikoLiteral(arg: string | undefined): boolean {
  return arg !== undefined && /^['"`]kumiko\./.test(arg);
}

function isStringLiteralArgument(arg: string | undefined): boolean {
  return arg !== undefined && /^['"`]/.test(arg);
}

function setConfigMessages(text: string, isScopeWriter: boolean, isTest: boolean): string[] {
  const calls = setConfigCalls(text);
  const messages: string[] = [];
  if (calls.some((args) => args[2] !== "true")) {
    messages.push(
      "set_config must pass the literal true as is_local, anything else can be session-level",
    );
  }
  if (isScopeWriter || isTest) return messages;
  if (calls.some((args) => isKumikoLiteral(args[0]))) {
    messages.push("only rls-scope.ts may write a kumiko.* setting");
  }
  if (calls.some((args) => !isStringLiteralArgument(args[0]))) {
    messages.push(
      "set_config with a dynamic setting name cannot be proven to leave kumiko.* alone",
    );
  }
  return messages;
}

const ES_MAINTENANCE_SETTING_RE = /^['"`]kumiko\.es_maintenance['"`]$/;
const ES_MAINTENANCE_LOCAL_SET_RE = /\bSET\s+(?:LOCAL\s+)?"?kumiko\.es_maintenance"?\s*(?:=|TO\s)/i;

// The database lets the event-store tables change only while this setting is on, so who may switch
// it on is part of the lock: tests and migrations included.
function writesEsMaintenance(text: string): boolean {
  return (
    ES_MAINTENANCE_LOCAL_SET_RE.test(text) ||
    setConfigCalls(text).some((args) => ES_MAINTENANCE_SETTING_RE.test(args[0] ?? ""))
  );
}

function violationsInText(text: string, rel: string): string[] {
  const isEsMaintenanceWriter = isAllowlisted(rel, ES_MAINTENANCE_WRITER);
  const isScopeWriter = isAllowlisted(rel, SCOPE_WRITER) || isEsMaintenanceWriter;
  const isTest = isTestFilePath(rel);
  const messages: string[] = [];
  if (!isEsMaintenanceWriter && writesEsMaintenance(text)) {
    messages.push(
      "only es-maintenance.ts may write kumiko.es_maintenance; wrap the write in withEsMaintenance",
    );
  }
  if (SESSION_SET_RE.test(text)) {
    messages.push("SET / SET SESSION on a kumiko.* setting is session-level; use SET LOCAL");
  }
  if (!isScopeWriter && !isTest && LOCAL_SET_RE.test(text)) {
    messages.push("only rls-scope.ts may write a kumiko.* setting");
  }
  return [...messages, ...setConfigMessages(text, isScopeWriter, isTest)];
}

function isStringLike(node: Node): boolean {
  return (
    Node.isStringLiteral(node) ||
    Node.isNoSubstitutionTemplateLiteral(node) ||
    Node.isTemplateExpression(node)
  );
}

// Every rule needs "kumiko." or "set_config" in a literal, and a literal's text is part of the file's.
const MENTIONS_RLS_SETTING_RE = /kumiko\.|set_config/i;

function findSessionSettings(sf: SourceFile, rel: string) {
  const text = sf.getFullText();
  if (!MENTIONS_RLS_SETTING_RE.test(text) && !mayContainEscapedLiteral(text)) return [];
  return (
    sf
      .getDescendants()
      .filter(isStringLike)
      // A template's own spans are visited as separate nodes; its full text is checked once here.
      .filter((node) => node.getParent()?.getKind() !== SyntaxKind.TemplateSpan)
      .flatMap((node) =>
        violationsInText(decodedLiteralText(node), rel).map((message) => ({
          line: node.getStartLineNumber(),
          message: `[rls-session-setting] ${message}`,
        })),
      )
  );
}

const SQL_IGNORED_DIRS = /(^|\/)(node_modules|\.wt|\.git|\.turbo|dist|build|coverage)(\/|$)/;
const DOLLAR_QUOTE_OPEN_RE = /^\$(?:[A-Za-z_]\w*)?\$/;

function closingIndex(sql: string, token: string, from: number): number {
  const index = sql.indexOf(token, from);
  return index === -1 ? sql.length : index + token.length;
}

// Splits on top-level ";" only. Comments are dropped (their newlines kept for line counting);
// quoted strings, quoted identifiers and dollar-quoted bodies stay intact and never split.
function sqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = "";
  let i = 0;
  while (i < sql.length) {
    if (sql.startsWith("--", i)) {
      const eol = sql.indexOf("\n", i);
      i = eol === -1 ? sql.length : eol;
    } else if (sql.startsWith("/*", i)) {
      const close = closingIndex(sql, "*/", i + 2);
      current += sql.slice(i, close).replace(/[^\n]/g, "");
      i = close;
    } else if (sql.charAt(i) === ";") {
      statements.push(current);
      current = "";
      i++;
    } else {
      const end = quotedSpanEnd(sql, i) ?? i + 1;
      current += sql.slice(i, end);
      i = end;
    }
  }
  statements.push(current);
  return statements;
}

function quotedSpanEnd(sql: string, from: number): number | undefined {
  const c = sql.charAt(from);
  if (c === "'" || c === '"') return closingIndex(sql, c, from + 1);
  if (c !== "$" || /\w/.test(sql.charAt(from - 1))) return undefined;
  const tag = DOLLAR_QUOTE_OPEN_RE.exec(sql.slice(from, from + 64))?.[0];
  return tag === undefined ? undefined : closingIndex(sql, tag, from + tag.length);
}

type SqlStatement = { readonly text: string; readonly line: number };

export function numberedStatements(sql: string): SqlStatement[] {
  let line = 1;
  return sqlStatements(sql).map((text) => {
    const startLine = line + countNewlines(text.slice(0, text.length - text.trimStart().length));
    line += countNewlines(text);
    return { text, line: startLine };
  });
}

export function findSqlSessionSettings(sql: string, rel: string) {
  return numberedStatements(sql).flatMap(({ text, line }) =>
    violationsInText(text, rel).map((message) => ({
      line,
      message: `[rls-session-setting] ${message}`,
    })),
  );
}

export const MIGRATION_PATH_RE = /(^|\/)migrations\//;
// Optional schema prefix and identifier quotes around a table or policy name.
const NAME = String.raw`(?:"?\w+"?\.)?"?(\w+)"?`;
const STORE_TABLE = String.raw`(?:"?\w+"?\.)?"?(?:kumiko_events|kumiko_snapshots|kumiko_archived_streams)"?(?![\w$])`;
export const STORE_WRITE_RES = [
  new RegExp(String.raw`\bINSERT\s+INTO\s+(?:ONLY\s+)?${STORE_TABLE}`, "i"),
  new RegExp(String.raw`\bMERGE\s+INTO\s+(?:ONLY\s+)?${STORE_TABLE}`, "i"),
  new RegExp(String.raw`\bUPDATE\s+(?:ONLY\s+)?${STORE_TABLE}`, "i"),
  new RegExp(String.raw`\bDELETE\s+FROM\s+(?:ONLY\s+)?${STORE_TABLE}`, "i"),
  new RegExp(
    String.raw`\bTRUNCATE\s+(?:TABLE\s+)?(?:ONLY\s+)?(?:${NAME}\s*,\s*)*${STORE_TABLE}`,
    "i",
  ),
  new RegExp(
    String.raw`\bDROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:${NAME}\s*,\s*)*${STORE_TABLE}`,
    "i",
  ),
  new RegExp(String.raw`\bCOPY\s+${STORE_TABLE}[^;]*?\bFROM\b`, "i"),
  new RegExp(
    String.raw`\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?${STORE_TABLE}[^;]*?\b(?:DISABLE\s+TRIGGER|DROP\s+CONSTRAINT)\b`,
    "i",
  ),
];
// Extra read grant of the framework (render-rls-ddl.ts SYSTEM_TENANT_READ_POLICY); dropping it only
// narrows access, and generated migrations drop it for good when a table stops using it.
const NARROWING_POLICY = "kumiko_system_tenant_read";
const DROP_POLICY_RE = new RegExp(
  String.raw`\bDROP\s+POLICY\s+(?:IF\s+EXISTS\s+)?${NAME}\s+ON\s+(?:ONLY\s+)?${NAME}`,
  "gi",
);
const CREATE_POLICY_RE = new RegExp(
  String.raw`\bCREATE\s+POLICY\s+${NAME}\s+ON\s+(?:ONLY\s+)?${NAME}`,
  "gi",
);
const RLS_ALTER_RE = new RegExp(
  String.raw`\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?${NAME}\s+(DISABLE|NO\s+FORCE|ENABLE|FORCE)\s+ROW\s+LEVEL\s+SECURITY`,
  "gi",
);

function pairsOf(re: RegExp, statements: readonly SqlStatement[]) {
  return statements.flatMap(({ text, line }) =>
    [...text.matchAll(re)].map((m) => ({
      first: (m[1] ?? "").toLowerCase(),
      second: (m[2] ?? "").toLowerCase(),
      line,
    })),
  );
}

function storeWriteHazards(statements: readonly SqlStatement[]) {
  return statements
    .filter(({ text }) => STORE_WRITE_RES.some((re) => re.test(text)))
    .map(({ line }) => ({
      line,
      message:
        "[migration-store-write] a migration must not write kumiko_events, kumiko_snapshots or kumiko_archived_streams; the event store changes only through the framework",
    }));
}

function unrestoredPolicyDrops(statements: readonly SqlStatement[]) {
  const creates = pairsOf(CREATE_POLICY_RE, statements);
  return pairsOf(DROP_POLICY_RE, statements)
    .filter((drop) => {
      // The create must come after the drop; a create before it is dropped again.
      const recreated = creates.some(
        (create) =>
          create.first === drop.first && create.second === drop.second && create.line > drop.line,
      );
      return drop.first !== NARROWING_POLICY && !recreated;
    })
    .map((drop) => ({
      line: drop.line,
      message: `[migration-rls-weakening] DROP POLICY ${drop.first} ON ${drop.second} without a CREATE POLICY of the same name in this migration`,
    }));
}

function unrestoredRlsAlters(statements: readonly SqlStatement[]) {
  const alters = pairsOf(RLS_ALTER_RE, statements);
  return alters.flatMap((alter) => {
    const verb = alter.second.replace(/\s+/g, " ");
    if (verb !== "disable" && verb !== "no force") return [];
    const restoring = verb === "disable" ? "enable" : "force";
    const restored = alters.some(
      (other) =>
        other.first === alter.first && other.second === restoring && other.line > alter.line,
    );
    if (restored) return [];
    const message = `[migration-rls-weakening] ALTER TABLE ${alter.first} ${verb.toUpperCase()} ROW LEVEL SECURITY without ${restoring.toUpperCase()} again in this migration`;
    return [{ line: alter.line, message }];
  });
}

// Weakening DDL is fine inside the regenerate pattern (drop the policy, create it again; turn RLS
// off, turn it back on), so it fails only when the same file does not restore it.
export function findMigrationHazards(sql: string, rel: string) {
  if (!MIGRATION_PATH_RE.test(rel)) return [];
  const statements = numberedStatements(sql);
  return [
    ...storeWriteHazards(statements),
    ...unrestoredPolicyDrops(statements),
    ...unrestoredRlsAlters(statements),
  ].sort((a, b) => a.line - b.line);
}

function countNewlines(text: string): number {
  return text.split("\n").length - 1;
}

export function sqlFilesOf(rootDir: string): string[] {
  // skip: in-memory roots of guard tests have no directory
  if (!existsSync(rootDir)) return [];
  return [...new Glob("**/*.sql").scanSync({ cwd: rootDir })].filter(
    (file) => !SQL_IGNORED_DIRS.test(file),
  );
}

export const guard: AstGuard = {
  name: "RLS-Session-Settings Guard",
  scan: SCAN,
  hint: "Row-level-security settings must be transaction-local: use SET LOCAL or pass true as the third set_config argument. Only packages/framework/src/db/queries/rls-scope.ts writes the kumiko.* scope and only es-maintenance.ts writes kumiko.es_maintenance (use withEsMaintenance); tests may use SET LOCAL. SQL migrations must not write kumiko_events/kumiko_snapshots/kumiko_archived_streams or drop RLS protection (DISABLE / NO FORCE ROW LEVEL SECURITY, DROP POLICY) without restoring it in the same file.",
  run(files, roots = resolveRepoRoots()) {
    const sourceViolations = files.flatMap((sf) => {
      const rel = relFromRepoRoot(sf.getFilePath(), roots);
      return findSessionSettings(sf, rel).map((f) => ({ file: rel, ...f }));
    });
    const sqlViolations = roots.flatMap((root) =>
      sqlFilesOf(root.absPath).flatMap((file) => {
        const sql = readFileSync(`${root.absPath}/${file}`, "utf8");
        const findings = [...findSqlSessionSettings(sql, file), ...findMigrationHazards(sql, file)];
        return findings.map((f) => ({ file, ...f }));
      }),
    );
    return { violations: [...sourceViolations, ...sqlViolations] };
  },
};

if (import.meta.main) runStandalone(guard);
