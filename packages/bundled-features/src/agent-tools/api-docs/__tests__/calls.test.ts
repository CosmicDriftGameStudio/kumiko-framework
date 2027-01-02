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
import type { ApiDocsHandler } from "../model.ts";
import { errorsOfCall, exampleBlocks } from "../render-call.ts";
import { apiDocsTextsFor } from "../texts/index.ts";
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

describe("repeat window of a call", () => {
  const minting: ApiDocsHandler = {
    qn: "desk:write:key:mint",
    kind: "write",
    title: {},
    description: {},
    fieldLabels: {},
    example: undefined,
    inputSchema: undefined,
  };
  const page = (handler: ApiDocsHandler) =>
    exampleBlocks(handler, apiDocsTextsFor("en"), "https://api.example.test", false).join("\n");

  test("only a call returning a secret names its shorter window", () => {
    expect(page({ ...minting, returnsSecret: true })).toContain("only 60 seconds");
    expect(page(minting)).not.toContain("only 60 seconds");
  });
});

describe("errors of a call", () => {
  const callWith = (kind: "query" | "write", required: readonly string[]): ApiDocsHandler => ({
    qn: "desk:write:note:close",
    kind,
    title: {},
    description: {},
    fieldLabels: {},
    example: undefined,
    inputSchema: {
      type: "object",
      properties: { noteId: { type: "string" }, body: { type: "string" } },
      required,
    },
  });

  test("a write that needs the id of a record can miss it", () => {
    expect(errorsOfCall(callWith("write", ["noteId"]))).toContain("not_found");
  });

  test("an optional reference or a filter does not make the call fail with not_found", () => {
    expect(errorsOfCall(callWith("write", ["body"]))).not.toContain("not_found");
    expect(errorsOfCall(callWith("query", ["noteId"]))).not.toContain("not_found");
  });

  test("a call whose description names not_found lists it", () => {
    const described = {
      ...callWith("query", ["noteId"]),
      description: { en: "An unknown `noteId` fails with `not_found`." },
    };
    expect(errorsOfCall(described)).toContain("not_found");
  });
});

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
