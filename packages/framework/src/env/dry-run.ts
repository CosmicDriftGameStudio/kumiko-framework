// Renderers for `KUMIKO_DRY_RUN_ENV=<mode>`. Operators run this against
// a built app to discover the required env-vars without booting:
//   - `human` — tabular, grouped by required/optional/withDefault
//   - `json`  — machine-readable for CI / tooling
//   - `pulumi`— `pulumi config set …`-lines for bootstrap
//   - `k8s`   — Secret YAML stub
//
// The same schema introspection (`classifyField`, `readKumikoMeta`) used
// by parseEnv drives the output here — single source of truth.

import { collapseLineBreaks } from "@cosmicdrift/kumiko-types/collapse-line-breaks";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import type * as z from "zod";
import { zodShape } from "./_zod-introspect.ts";
import type { DryRunOptions } from "./dry-run-internals.ts";
import { classifyField, readKumikoMeta } from "./field-meta.ts";
import type { ComposedEnvSchema, EnvFieldInspection } from "./index.ts";
import type { EnvFieldClass } from "./internals.ts";
import { getDefaultValue, getFieldDescription, pulumiConfigKey } from "./internals.ts";

export type DryRunMode = "human" | "json" | "pulumi" | "k8s";

/** `boot` runs the boot validators without connecting anywhere; the other
 *  modes only render the env inventory. */
export type DryRunEnvMode = DryRunMode | "boot";

export const DRY_RUN_ENV_VAR = "KUMIKO_DRY_RUN_ENV";

const NAMED_MODES = ["human", "json", "pulumi", "k8s", "boot"] as const;

/** Reads `KUMIKO_DRY_RUN_ENV`. `1` and `true` mean `human`; an unknown value
 *  returns undefined, so the caller decides whether to warn or boot. */
export function parseDryRunEnvMode(raw: string | undefined): DryRunEnvMode | undefined {
  const value = raw?.toLowerCase();
  if (value === "1" || value === "true") return "human";
  return isOneOf(NAMED_MODES, value) ? value : undefined;
}

/** True while any dry-run mode is requested, for code that runs at module
 *  load (key providers, secret derivation) and must not throw on missing env. */
export function isDryRunEnvActive(env: Readonly<Record<string, string | undefined>>): boolean {
  return parseDryRunEnvMode(env[DRY_RUN_ENV_VAR]) !== undefined;
}

type EnvField = {
  readonly name: string;
  readonly field: z.ZodType;
  readonly klass: EnvFieldClass;
  readonly description?: string;
  readonly defaultValue?: unknown;
  readonly source: string; // feature name or "app" or "unknown"
};

const FIELD_CLASSES: readonly EnvFieldClass[] = ["required", "optional", "withDefault"];

const SECTION_TITLES: Record<EnvFieldClass, string> = {
  required: "Required env-vars:",
  optional: "Optional env-vars:",
  withDefault: "Defaulted env-vars:",
};

// Stable ordering matters for snapshot-tests + grep-ability.
function byClassSourceName(
  a: Pick<EnvField, "klass" | "source" | "name">,
  b: Pick<EnvField, "klass" | "source" | "name">,
): number {
  return (
    FIELD_CLASSES.indexOf(a.klass) - FIELD_CLASSES.indexOf(b.klass) ||
    a.source.localeCompare(b.source) ||
    a.name.localeCompare(b.name)
  );
}

function collectFields(
  schema: z.ZodObject<z.ZodRawShape>,
  sources: Readonly<Record<string, string>>,
): readonly EnvField[] {
  return Object.entries(zodShape(schema))
    .map(([name, field]): EnvField => {
      const klass = classifyField(field);
      return {
        name,
        field,
        klass,
        description: getFieldDescription(field),
        ...(klass === "withDefault" ? { defaultValue: getDefaultValue(field) } : {}),
        source: sources[name] ?? "unknown",
      };
    })
    .sort(byClassSourceName);
}

export function renderDryRun(
  composed: ComposedEnvSchema,
  mode: DryRunMode,
  options: DryRunOptions = {},
): string {
  const sources = options.sources ?? composed.sources;
  const fields = collectFields(composed.schema, sources);
  switch (mode) {
    case "human":
      return renderHuman(fields);
    case "json":
      return renderJson(fields, options);
    case "pulumi":
      return renderPulumi(fields, options);
    case "k8s":
      return renderK8s(fields, options);
  }
}

function ofClass(fields: readonly EnvField[], klass: EnvFieldClass): readonly EnvField[] {
  return fields.filter((f) => f.klass === klass);
}

function renderHuman(fields: readonly EnvField[]): string {
  const longest = fields.reduce((m, f) => Math.max(m, f.name.length), 0);
  const row = (f: EnvField): string => {
    const dflt =
      f.defaultValue === undefined ? "" : ` [default: ${JSON.stringify(f.defaultValue)}]`;
    const desc = f.description ? ` — ${f.description}` : "";
    return `  ${f.name.padEnd(longest, " ")}  (${f.source})${dflt}${desc}`;
  };
  const sections = FIELD_CLASSES.flatMap((klass) => {
    const items = ofClass(fields, klass);
    return items.length === 0 ? [] : [[SECTION_TITLES[klass], ...items.map(row)].join("\n")];
  });
  return `${sections.join("\n\n")}\n`;
}

function renderJson(fields: readonly EnvField[], options: DryRunOptions): string {
  const toEntry = (f: EnvField) => ({
    name: f.name,
    feature: f.source,
    ...(f.description ? { description: f.description } : {}),
    ...(f.defaultValue !== undefined ? { default: f.defaultValue } : {}),
    pulumiName: pulumiConfigKey(f.name, f.field, options.pulumiPrefix),
  });
  const entries = (klass: EnvFieldClass) => ofClass(fields, klass).map(toEntry);

  return `${JSON.stringify(
    {
      required: entries("required"),
      optional: entries("optional"),
      withDefault: entries("withDefault"),
    },
    null,
    2,
  )}\n`;
}

// A newline in a `.describe()` text would end the `#` comment, so the rest of
// the description would run as a shell command or break the YAML.
function descriptionSuffix(f: EnvField): string {
  const oneLine = collapseLineBreaks(f.description ?? "", " ");
  return oneLine ? `: ${oneLine}` : "";
}

function pulumiConfigSetLine(f: EnvField, options: DryRunOptions): string {
  const meta = readKumikoMeta(f.field);
  const key = pulumiConfigKey(f.name, f.field, options.pulumiPrefix);
  const secretFlag = meta.pulumi?.secret ? " --secret" : "";
  const value = meta.pulumi?.generator ? `"$(${meta.pulumi.generator})"` : `"<set-me>"`;
  const comment = ` # ${f.name} (${f.source})${descriptionSuffix(f)}`;
  return `pulumi config set${secretFlag} ${key} ${value}${comment}`;
}

function renderPulumi(fields: readonly EnvField[], options: DryRunOptions): string {
  // Defaulted vars are skipped — the framework provides them, ops doesn't.
  // Optional vars stay commented out: setting one turns its feature on.
  const lines = ofClass(fields, "required").map((f) => pulumiConfigSetLine(f, options));
  const optional = ofClass(fields, "optional");
  if (optional.length > 0) {
    if (lines.length > 0) lines.push("");
    lines.push("# Optional (uncomment and set to enable):");
    lines.push(...optional.map((f) => `# ${pulumiConfigSetLine(f, options)}`));
  }
  return `${lines.join("\n")}\n`;
}

function renderK8s(fields: readonly EnvField[], options: DryRunOptions): string {
  const name = options.k8sName ?? "kumiko-env";
  const namespace = options.k8sNamespace ?? "default";
  const lines: string[] = [
    "apiVersion: v1",
    "kind: Secret",
    "metadata:",
    `  name: ${name}`,
    `  namespace: ${namespace}`,
    "type: Opaque",
    "stringData:",
    ...ofClass(fields, "required").map((f) => `  ${f.name}: "<set-me>"`),
  ];
  const optional = ofClass(fields, "optional");
  if (optional.length > 0) {
    lines.push("  # Optional (uncomment and set to enable):");
    lines.push(
      ...optional.map((f) => `  # ${f.name}: "<set-me>" # (${f.source})${descriptionSuffix(f)}`),
    );
  }
  return `${lines.join("\n")}\n`;
}

function inspectionStatus(row: EnvFieldInspection): string {
  return row.status === "invalid" ? `invalid: ${row.message ?? "invalid value"}` : row.status;
}

/** Table for `KUMIKO_DRY_RUN_ENV=boot`: one row per variable with its source,
 *  whether it is required, and whether it is set. Values are never printed. */
export function renderEnvInspection(rows: readonly EnvFieldInspection[]): string {
  const header = { name: "VARIABLE", source: "SOURCE", klass: "KIND" };
  const widthOf = (column: keyof typeof header) =>
    Math.max(header[column].length, ...rows.map((r) => r[column].length));
  const nameWidth = widthOf("name");
  const sourceWidth = widthOf("source");
  const klassWidth = widthOf("klass");
  const line = (name: string, source: string, klass: string, status: string) =>
    `  ${name.padEnd(nameWidth)}  ${source.padEnd(sourceWidth)}  ${klass.padEnd(klassWidth)}  ${status}`;
  const sorted = [...rows].sort(byClassSourceName);
  const missing = rows.filter((r) => r.status === "missing").length;
  const invalid = rows.filter((r) => r.status === "invalid").length;
  const lines = [
    "Env check (values are not printed):",
    line(header.name, header.source, header.klass, "STATUS"),
    ...sorted.map((r) => line(r.name, r.source, r.klass, inspectionStatus(r))),
    "",
  ];
  if (invalid > 0) lines.push(`${invalid} variable(s) invalid.`);
  if (missing > 0) {
    lines.push(
      `${missing} required variable(s) missing. Feature wiring was NOT validated; set them and rerun to check it.`,
    );
  }
  if (invalid === 0 && missing === 0) lines.push("All variables present.");
  return `${lines.join("\n")}\n`;
}
