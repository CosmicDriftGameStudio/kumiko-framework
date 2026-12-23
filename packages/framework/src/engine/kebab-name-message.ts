import { toKebab } from "./qualified-name.ts";

export function kebabNameMessage(featureName: string, what: string, value: string): string {
  return (
    `[Feature ${featureName}] ${what} "${value}" must be kebab-case ` +
    `(lowercase letters, digits, dashes; start with a letter). ` +
    `Got "${value}" — try "${toKebab(value).replace(/_/g, "-")}".`
  );
}
