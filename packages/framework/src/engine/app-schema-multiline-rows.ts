import type { ScreenDefinition } from "../ui-types/index.ts";
import type { FieldDefinition } from "./types/fields.ts";

// A textarea height that is not a positive integer cannot render anywhere; fail
// at boot with the field name instead of letting each renderer guess a fallback.
export function assertValidMultilineRows(
  owner: string,
  fieldName: string,
  fieldDef: FieldDefinition,
): void {
  const multiline =
    fieldDef.type === "text" || fieldDef.type === "longText" ? fieldDef.multiline : undefined;
  const rows: unknown = typeof multiline === "object" ? multiline.rows : undefined;
  // Non-number values are not JSON-safe and get dropped by the schema projection.
  if (typeof rows === "number" && (!Number.isInteger(rows) || rows < 1)) {
    throw new Error(
      `${owner} field "${fieldName}": multiline.rows must be a positive integer, got ${rows}`,
    );
  }
}

// Screen forms carry their own inline field maps into the client schema.
export function assertValidScreenMultilineRows(
  featureName: string,
  shortId: string,
  screen: ScreenDefinition,
): void {
  const owner = `Screen "${featureName}:${shortId}"`;
  const check = (fields: Readonly<Record<string, FieldDefinition>>): void => {
    for (const [fieldName, fieldDef] of Object.entries(fields)) {
      assertValidMultilineRows(owner, fieldName, fieldDef);
    }
  };
  if (screen.type === "configEdit" || screen.type === "actionForm") check(screen.fields);
  if (screen.type === "secretMint") {
    check(screen.fields);
    if (screen.confirm !== undefined) check(screen.confirm.fields);
  }
}
