// The path of docs.kumiko.rocks/en/walkthrough/ in this process: what the scaffolding writes and
// which features the app then has must match what the page claims.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { createPersonalAccessTokensFeature } from "@cosmicdrift/kumiko-bundled-features/personal-access-tokens";
import { createSecretsFeature } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createSessionsFeature } from "@cosmicdrift/kumiko-bundled-features/sessions";
import { createRegistry, defineFeature, validateBoot } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { setupTestStack } from "@cosmicdrift/kumiko-testing/stack";
import { scaffoldApp } from "../scaffold-app.ts";
import { scaffoldAppFeature } from "../scaffold-app-feature.ts";
import { devServers } from "./dev-server-stage.ts";

describe("walkthrough", () => {
  const { folder } = devServers(afterAll);
  let appRoot: string;
  let appFiles: readonly string[];

  beforeAll(async () => {
    appRoot = join(folder(), "my-notes");
    appFiles = (await scaffoldApp({ name: "my-notes", destination: appRoot })).files;
  });

  const source = (file: string) => readFileSync(join(appRoot, file), "utf-8");

  test("`kumiko new app` writes the files that the page lists", () => {
    expect(appFiles).toEqual(
      expect.arrayContaining([
        "package.json",
        "kumiko/schema.ts",
        "bin/kumiko.ts",
        "deploy/Dockerfile",
        "kumiko/migrations/0001_init.sql",
      ]),
    );
  });

  test("`kumiko add feature` mounts it next to secrets and sessions", () => {
    expect(scaffoldAppFeature({ name: "notes", appRoot }).autoMounted).toBe(true);
    const runConfig = source("src/run-config.ts");
    const importLine = `import { notesFeature } from "./features/notes";`;
    expect(runConfig).toContain(importLine);
    // Besides the import the list of features names it too.
    expect(runConfig.replace(importLine, "")).toContain("notesFeature");
    expect(runConfig).toContain("createSecretsFeature()");
    expect(runConfig).toContain("createSessionsFeature()");
  });

  test("the list of the added feature opens for the admin and for nobody else", async () => {
    const root = folder({}, { inRepo: true });
    scaffoldAppFeature({ name: "notes", appRoot: root });
    const { notesFeature } = await import(join(root, "src/features/notes/feature.ts"));
    const stack = await setupTestStack({ features: [notesFeature], systemHooks: [] });
    try {
      const admin = createTestUser({ roles: ["TenantAdmin"] });
      await stack.http.writeOk("notes:write:notes-item:create", { title: "Milk" }, admin);
      const list = await stack.http.queryOk<{ rows: { title: string }[] }>(
        "notes:query:notes-item:list",
        {},
        admin,
      );
      expect(list.rows.map((row) => row.title)).toEqual(["Milk"]);
      const user = createTestUser({ id: 2, roles: ["User"] });
      expect((await stack.http.query("notes:query:notes-item:list", {}, user)).status).toBe(403);
    } finally {
      await stack.cleanup();
    }
  });

  // The scaffolded run-config cannot be imported: a temporary folder does not resolve the workspace
  // packages. The same list is built here. sessions needs auth-foundation, which needs a token
  // verifier; both come on top of the features that the page counts.
  test("the app boots with its own, the bundled and the auth mail features", () => {
    const composed = composeFeatures(
      [
        createSecretsFeature(),
        createAuthFoundationFeature(),
        createPersonalAccessTokensFeature({ scopes: {} }),
        createSessionsFeature(),
        defineFeature("notes", () => {}),
      ],
      { includeBundled: true },
    );
    const names = [
      "auth-email-password",
      "auth-foundation",
      "config",
      "notes",
      "personal-access-tokens",
      "renderer-foundation",
      "renderer-mail-html",
      "secrets",
      "sessions",
      "template-resolver",
      "tenant",
      "user",
    ];
    expect(composed.map(({ name }) => name).sort()).toEqual(names);
    expect(() => validateBoot(composed)).not.toThrow();
    expect([...createRegistry(composed).features.keys()].sort()).toEqual(names);
  });

  // `auth: { admin }` is what mounts the bundled features. The boot seed marks the admin of the
  // operator verified, so no app writes emailVerified.
  test.each([
    ["bin/main.ts", ["auth: {", "admin: {", "memberships:", "runProdApp"]],
    ["bin/server.ts", ["admin: {"]],
  ])("%s names the admin and leaves emailVerified to the boot seed", (file, parts) => {
    for (const part of parts) expect(source(file)).toContain(part);
    expect(source(file)).not.toContain("emailVerified");
  });
});
