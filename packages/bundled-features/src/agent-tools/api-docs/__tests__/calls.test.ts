import { describe, expect, test } from "bun:test";
import { createRegistry, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { createAuthFoundationFeature } from "../../../auth-foundation/index.ts";
import { createConfigFeature } from "../../../config/index.ts";
import {
  createPersonalAccessTokensFeature,
  patScopeLabelKey,
} from "../../../personal-access-tokens/index.ts";
import { createTenantFeature } from "../../../tenant/index.ts";
import { createUserFeature } from "../../../user/feature.ts";
import { generateApiDocs } from "../generate.ts";
import { fixtureConfig, fixtureInput } from "./fixtures.ts";

const desk = defineFeature("desk", (r) => {
  r.writeHandler({
    name: "note:save",
    schema: z.object({
      id: z.uuid(),
      internal: z.never().optional(),
      changes: z.object({ title: z.string(), internal: z.never().optional() }),
    }),
    excludedFields: ["internal"],
    handler: async () => ({ isSuccess: true as const, data: {} }),
    access: { openToAll: { reason: "fixture handler callable by any signed-in test user" } },
    description: "Saves a note.",
  });
});

const { files, problems } = generateApiDocs(
  fixtureInput({
    registry: createRegistry([
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuthFoundationFeature(),
      desk,
      createPersonalAccessTokensFeature({
        scopes: { desk: { label: "Desk", read: [], write: ["desk:write:note:save"] } },
      }),
    ]),
    config: {
      ...fixtureConfig,
      translations: { [patScopeLabelKey("desk")]: { de: "Schreibtisch" } },
      entry: {
        title: { en: "Save notes" },
        steps: [
          { handler: "desk:write:note:save", text: { en: "Keep the id." } },
          { handler: "desk:write:note:gone" },
        ],
      },
    },
  }),
);
const file = (path: string): string => files.get(path) ?? "";

describe("api docs calls", () => {
  test("locked fields appear in no page and not in openapi", () => {
    for (const [path, content] of files) {
      expect(content, path).not.toContain("`internal`");
      expect(content, path).not.toContain("changes.internal");
      expect(content, path).not.toContain('"internal":');
    }
  });

  test("a translated scope label titles the reference page", () => {
    expect(file("de/reference/desk.md")).toContain('title: "Schreibtisch"');
  });

  test("a write call carries a requestId and lists its own errors", () => {
    const page = file("en/reference/desk.md");
    expect(page).toContain('"requestId": "note-save-1"');
    expect(page).toContain("**Possible errors**");
    expect(page).toContain("`not_found`");
    expect(page).not.toContain("`version_conflict`");
  });

  test("the entry page shows the configured steps and reports an unknown one", () => {
    const page = file("en/overview.md");
    expect(page).toContain("Save notes");
    expect(page).toContain("## 1. ");
    expect(page).toContain("Keep the id.");
    expect(page).toContain('"type": "desk:write:note:save"');
    expect(page).not.toContain("## 2. ");
    expect(problems).toContainEqual({ kind: "unknownEntryStep", handler: "desk:write:note:gone" });
  });
});
