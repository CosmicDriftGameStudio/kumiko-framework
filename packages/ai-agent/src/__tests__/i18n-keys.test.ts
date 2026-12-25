// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  buildConfigFeatureSchema,
  CONFIG_EDIT_ENTITY,
  createRegistry,
  SETTINGS_HUB_FEATURE,
} from "@cosmicdrift/kumiko-framework/engine";
import { promptStoreFeature } from "@cosmicdrift/kumiko-prompt-store";
import { fieldOptionLabelKey } from "@cosmicdrift/kumiko-renderer/headless";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { createAiAgentFeature } from "../feature.ts";
import { AI_AGENT_I18N, MODE_FIELD_ID, SETTINGS_HUB_FEATURE_NAME } from "../i18n/index.ts";
import { MY_PERMISSIONS_SCREEN_ID, PERMISSIONS_SCREEN_ID } from "../screens.ts";
import { AGENT_MODES, AGENT_REASONS } from "../types.ts";

const LANGUAGES = ["de", "en", "es"] as const;
const feature = createAiAgentFeature();

// The mode setting's field id comes from the real settings hub schema, not from
// an assumed name: the config-edit field whose options are exactly AGENT_MODES.
function modeFieldId(): string | undefined {
  const features = composeFeatures(
    [
      aiFoundationFeature,
      promptStoreFeature,
      createCapCounterFeature(),
      createAiAgentFeature({ editEnabled: true }),
    ],
    { includeBundled: true },
  );
  const { screens } = buildConfigFeatureSchema(createRegistry(features));
  for (const screen of screens) {
    if (screen.type !== "configEdit") continue;
    for (const [fieldId, field] of Object.entries(screen.fields)) {
      const options = "options" in field ? field.options : undefined;
      if (JSON.stringify(options) === JSON.stringify(AGENT_MODES)) return fieldId;
    }
  }
  return undefined;
}

describe("ai-agent i18n", () => {
  test("every entry has a non-empty text in de, en and es and nothing else", () => {
    for (const [key, texts] of Object.entries(AI_AGENT_I18N)) {
      expect(Object.keys(texts).sort(), key).toEqual([...LANGUAGES]);
      for (const language of LANGUAGES) {
        expect(texts[language]?.trim().length, `${key} ${language}`).toBeGreaterThan(0);
      }
    }
  });

  test("the client-safe settings hub feature name matches the engine constant", () => {
    expect(SETTINGS_HUB_FEATURE_NAME).toBe(SETTINGS_HUB_FEATURE);
  });

  test("every option of the agent mode setting has a label in every language under the renderer's key", () => {
    const fieldId = modeFieldId();
    expect(fieldId).toBe(MODE_FIELD_ID);
    if (fieldId === undefined) return;
    const englishLabels = AGENT_MODES.map(
      (option) =>
        AI_AGENT_I18N[
          fieldOptionLabelKey(SETTINGS_HUB_FEATURE_NAME, CONFIG_EDIT_ENTITY, fieldId, option)
        ],
    );
    expect(englishLabels.map((texts) => texts?.en)).toEqual([
      "Read only",
      "Ask before changes",
      "Edit directly",
    ]);
    for (const texts of englishLabels) {
      expect(Object.keys(texts ?? {}).sort()).toEqual([...LANGUAGES]);
    }
  });

  test("the two new-rule toolbar actions read differently in every language", () => {
    const labelKeyOf = (screenId: string): string | undefined => {
      const screen = feature.screens[screenId];
      const action =
        screen?.type === "entityList"
          ? screen.toolbarActions?.find((candidate) => candidate.id === "new")
          : undefined;
      return action?.label;
    };
    const personalKey = labelKeyOf(MY_PERMISSIONS_SCREEN_ID);
    const tenantKey = labelKeyOf(PERMISSIONS_SCREEN_ID);
    expect(personalKey).toBeDefined();
    expect(tenantKey).toBeDefined();
    const personal = AI_AGENT_I18N[personalKey ?? ""];
    const tenantWide = AI_AGENT_I18N[tenantKey ?? ""];
    for (const language of LANGUAGES) {
      expect(personal?.[language], language).not.toBe(tenantWide?.[language]);
    }
    expect([personal?.en, tenantWide?.en]).toEqual(["New personal rule", "New rule for everyone"]);
  });

  test("every agent reason has a translation key", () => {
    for (const reason of Object.values(AGENT_REASONS)) {
      expect(AI_AGENT_I18N[reason], reason).toMatchObject({ de: expect.any(String) });
    }
  });
});

const SOURCE_ROOT = join(import.meta.dir, "..");
const SKIPPED_DIRECTORIES = new Set(["__tests__", "i18n"]);
const ERROR_KEY_LITERAL = /"(ai-agent:errors\.[^"]+)"/g;
const I18N_KEY_PROPERTY = /i18nKey:\s*"([^"]+)"/g;

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) {
      return SKIPPED_DIRECTORIES.has(entry.name) ? [] : sourceFiles(join(directory, entry.name));
    }
    return /\.tsx?$/.test(entry.name) ? [join(directory, entry.name)] : [];
  });
}

function thrownI18nKeys(): string[] {
  const found = new Set<string>();
  for (const file of sourceFiles(SOURCE_ROOT)) {
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(ERROR_KEY_LITERAL)) found.add(match[1] ?? "");
    for (const match of source.matchAll(I18N_KEY_PROPERTY)) found.add(match[1] ?? "");
  }
  return [...found].filter((key) => key !== "");
}

describe("ai-agent thrown i18n keys", () => {
  test("every i18n key used in the sources is translated", () => {
    const found = thrownI18nKeys();
    expect(found).toContain("ai-agent:errors.cap-exceeded");
    for (const key of found) {
      expect(AI_AGENT_I18N[key], key).toMatchObject({ de: expect.any(String) });
    }
  });
});
