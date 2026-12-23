// A plain `;` split breaks on `;` inside comments, string literals and dollar-quoted bodies.

// A doubled quote ('' or "") reads as two adjacent literals, which copies the same text.
const QUOTED_RE = /'[^']*'|"[^"]*"/y;
const LINE_COMMENT_RE = /--[^\n]*/y;
const DOLLAR_TAG_RE = /\$([A-Za-z_]\w*)?\$/y;

function matchAt(pattern: RegExp, text: string, start: number): string | undefined {
  pattern.lastIndex = start;
  return pattern.exec(text)?.[0];
}

function unterminated(what: string): Error {
  return new Error(
    `splitSqlStatements: unterminated ${what} — migration SQL is malformed, refusing to split`,
  );
}

// Postgres nests block comments, so the first `*/` does not necessarily close the comment.
function blockCommentEnd(sqlText: string, start: number): number {
  const delimiter = /\/\*|\*\//g;
  delimiter.lastIndex = start;
  let depth = 0;
  for (let match = delimiter.exec(sqlText); match !== null; match = delimiter.exec(sqlText)) {
    depth += match[0] === "/*" ? 1 : -1;
    if (depth === 0) return delimiter.lastIndex;
  }
  throw unterminated("blockComment");
}

// The next piece at `start`: what it contributes to the statement and where it ends.
function readSqlPiece(sqlText: string, start: number): { text: string; end: number } {
  const lineComment = matchAt(LINE_COMMENT_RE, sqlText, start);
  if (lineComment !== undefined) return { text: "", end: start + lineComment.length };
  // Keep a space so `a/*x*/AS` does not become `aAS`.
  if (sqlText.startsWith("/*", start)) return { text: " ", end: blockCommentEnd(sqlText, start) };

  const quoted = matchAt(QUOTED_RE, sqlText, start);
  if (quoted !== undefined) return { text: quoted, end: start + quoted.length };
  const char = sqlText.charAt(start);
  if (char === "'") throw unterminated("singleQuote");
  if (char === '"') throw unterminated("doubleQuote");

  // Dollar-quoted body is copied verbatim: `;` and quotes inside a DO/function body belong to it.
  const tag = matchAt(DOLLAR_TAG_RE, sqlText, start);
  if (tag === undefined) return { text: char, end: start + 1 };
  const closeAt = sqlText.indexOf(tag, start + tag.length);
  if (closeAt === -1) throw unterminated(`dollar-quoted body ${tag}`);
  const end = closeAt + tag.length;
  return { text: sqlText.slice(start, end), end };
}

export function splitSqlStatements(sqlText: string): readonly string[] {
  const statements: string[] = [];
  let current = "";
  let position = 0;
  while (position < sqlText.length) {
    if (sqlText.charAt(position) === ";") {
      statements.push(current);
      current = "";
      position++;
    } else {
      const piece = readSqlPiece(sqlText, position);
      current += piece.text;
      position = piece.end;
    }
  }
  statements.push(current);
  return statements
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((s) => `${s};`);
}
