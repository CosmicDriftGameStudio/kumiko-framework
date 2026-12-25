function isBlank(value: unknown): boolean {
  return (
    value === undefined || value === null || (typeof value === "string" && value.trim() === "")
  );
}

/** Top-level `required` fields of an action's input schema that the call leaves out, null or blank. Independent of what the model says about its own confidence. */
export function missingRequiredFields(
  inputSchema: Readonly<Record<string, unknown>> | undefined,
  input: Readonly<Record<string, unknown>>,
): readonly string[] {
  const required = inputSchema?.["required"];
  if (!Array.isArray(required)) return [];
  return required.filter(
    (field): field is string => typeof field === "string" && isBlank(input[field]),
  );
}
