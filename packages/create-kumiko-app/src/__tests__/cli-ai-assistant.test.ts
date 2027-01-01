import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCreate } from "../index";

const SERVER_FEATURES = [
  "createAiAgentFeature()",
  "aiAgentUserDataFeature",
  "aiFoundationFeature",
  "promptStoreFeature",
  "promptStoreUserDataFeature",
  "aiProviderAnthropicFeature",
  "aiProviderOpenAICompatFeature",
  "createCapCounterFeature()",
];
const AI_PACKAGES = [
  "ai-agent",
  "ai-foundation",
  "prompt-store",
  "ai-provider-anthropic",
  "ai-provider-openai-compat",
];

describe("create-kumiko-app and the AI assistant", () => {
  let tmp: string;
  const scaffold = async (name: string, starter?: "blank") => {
    expect(await runCreate({ name, yes: true, starter, cwd: tmp, log: () => {} })).toBe(0);
    return (file: string) => readFileSync(join(tmp, name, file), "utf-8");
  };
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), "create-kumiko-app-ai-"));
  });
  afterEach(() => rmSync(tmp, { recursive: true, force: true }));

  test("--yes mounts the assistant features on the server, without a mock provider", async () => {
    const runConfig = (await scaffold("ai-app"))("src/run-config.ts");
    for (const mounted of SERVER_FEATURES) expect(runConfig).toContain(mounted);
    expect(runConfig).not.toContain("Mock");
  });

  test("--yes shows the button, the chat window and the stylesheet in the client", async () => {
    const read = await scaffold("ai-app");
    const client = read("src/client.tsx");
    expect(client).toContain('from "@cosmicdrift/kumiko-ai-agent/web";');
    expect(client).toContain("<AgentTrigger />\n          <UserMenu />");
    expect(client).toContain("<AgentLayer />");
    expect(client).toMatch(/aiAgentClient\(\),?\s*\]/);
    expect(read("src/styles.css")).toContain(
      '@import "@cosmicdrift/kumiko-ai-agent/web/styles.css";',
    );
  });

  test("--yes pins the AI packages to the framework version", async () => {
    const { dependencies } = JSON.parse((await scaffold("ai-app"))("package.json")) as {
      dependencies: Record<string, string>;
    };
    const frameworkVersion = dependencies["@cosmicdrift/kumiko-framework"];
    for (const name of AI_PACKAGES) {
      expect(dependencies[`@cosmicdrift/kumiko-${name}`]).toBe(frameworkVersion);
    }
  });

  test("--blank leaves the assistant out", async () => {
    const read = await scaffold("blank-app", "blank");
    for (const file of ["package.json", "src/run-config.ts", "src/client.tsx", "src/styles.css"]) {
      expect(read(file)).not.toMatch(/kumiko-ai-|AiAgent|AgentLayer/);
    }
  });
});
