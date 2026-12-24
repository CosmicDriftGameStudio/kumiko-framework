import { describe, expect, test } from "bun:test";
import { check, findSchemaCliFeatureProblems } from "../guard-schema-cli-features";
import { checkRunner, rootOf } from "./_rule-stage";
import { memoryProject, useTempDirs } from "./source-fixtures";

const CLI = "bin/kumiko.ts";
const DIRECT = `import { runSchemaCli } from "@cosmicdrift/kumiko-framework/schema-cli";\n`;
const NAMESPACE = `import * as cli from "@cosmicdrift/kumiko-framework/schema-cli";\n`;
const RUN = "await runSchemaCli(rest, cwd, out";
const RUN_NAMESPACE = "await cli.runSchemaCli(rest, cwd, out";

const problemsOf = (source: string) =>
  findSchemaCliFeatureProblems(memoryProject({ [CLI]: source }).getSourceFileOrThrow(CLI));

describe("findSchemaCliFeatureProblems", () => {
  test.each([
    `${DIRECT}import { FEATURES } from "../kumiko/schema";
${RUN}, { features: FEATURES, kmsSlots });`,
    `${DIRECT}import { FEATURES as features } from "../kumiko/schema";
${RUN}, { features, kmsSlots });`,
    `${DIRECT}import { FEATURES } from "../kumiko/schema.js";
${RUN}, { features: FEATURES });`,
    `${NAMESPACE}import * as schema from "../kumiko/schema";
${RUN_NAMESPACE}, { features: schema.FEATURES });`,
    // No runSchemaCli call at all.
    "const features = allAppFeatures(appConfig);",
  ])("accepts\n%s", (source) => {
    expect(problemsOf(source)).toEqual([]);
  });

  test.each([
    `${DIRECT}${RUN}, { features: [a, b], kmsSlots });`,
    `${DIRECT}const features = compose();
${RUN}, { features, kmsSlots });`,
    `${DIRECT}import { FEATURES } from "./other";
${RUN}, { features: FEATURES });`,
    `${DIRECT}import { ENTITY_METAS } from "../kumiko/schema";
${RUN}, { features: ENTITY_METAS });`,
    `${DIRECT}${RUN});`,
    `${DIRECT}${RUN}, { kmsSlots });`,
    `${NAMESPACE}${RUN_NAMESPACE}, { features: allAppFeatures(appConfig) });`,
    `${NAMESPACE}import * as schema from "../other/schema";
${RUN_NAMESPACE}, { features: schema.FEATURES });`,
  ])("flags\n%s", (source) => {
    expect(problemsOf(source)).toHaveLength(1);
  });

  test("flags allAppFeatures(...) and names the fix", () => {
    const problems = problemsOf(
      `${DIRECT}${RUN}, { features: allAppFeatures(appConfig), kmsSlots });`,
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]?.message).toContain("allAppFeatures(appConfig)");
    expect(problems[0]?.message).toContain('import { FEATURES } from "../kumiko/schema"');
  });
});

describe("Schema CLI Features check", () => {
  const tempDir = useTempDirs();
  const runCheck = checkRunner(check, "appWithBin");
  const BAD_CLI = { [CLI]: `${DIRECT}${RUN}, { features: allAppFeatures(appConfig) });\n` };
  const BAD_APP = { ...BAD_CLI, "kumiko/schema.ts": "export const FEATURES = [];\n" };

  test("reports a violation in an app that has kumiko/schema.ts", async () => {
    const outcome = await runCheck(BAD_APP);
    expect(outcome).toMatchObject({ notApplicable: false, violations: [{ line: 2 }] });
  });

  test("a manifest exclude cannot hide bin/kumiko.ts", async () => {
    const root = rootOf("app", tempDir("schema-cli-", BAD_APP));
    const manifest = { ...root.manifest, sourceRoots: ["bin"], excludes: [CLI] };
    expect((await check.run([{ ...root, manifest }])).violations).toHaveLength(1);
  });

  test("is not applicable without kumiko/schema.ts and in the framework repo", async () => {
    const notApplicable = { notApplicable: true, violations: [] };
    expect(await runCheck(BAD_CLI)).toMatchObject(notApplicable);
    expect(await runCheck(BAD_APP, "framework")).toMatchObject(notApplicable);
  });
});
