import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

const root = join(import.meta.dir, "..");
const read = (file: string): string => readFileSync(join(root, file), "utf-8");

const devcontainerSchema = z.object({
  onCreateCommand: z.string(),
  // Not postAttachCommand: that needs a VS Code terminal, which stays blocked until the visitor trusts the folder.
  postStartCommand: z.string(),
  forwardPorts: z.tuple([z.number()]),
  portsAttributes: z.record(z.string(), z.unknown()),
  customizations: z.object({ codespaces: z.object({ openFiles: z.tuple([z.string()]) }) }),
});
const rootPackageSchema = z.object({ engines: z.object({ bun: z.string() }) });
const samplePackageSchema = z.object({ scripts: z.object({ demo: z.string() }) });

const configs = [
  ...new Bun.Glob(".devcontainer/*/devcontainer.json").scanSync({ cwd: root, dot: true }),
];

test("the Codespaces configs are found", () => {
  expect(configs).toContain(".devcontainer/ai-agent-basic/devcontainer.json");
});

test.each(configs)("%s matches the repo's Bun version, sample path and port", (file) => {
  const config = devcontainerSchema.parse(JSON.parse(read(file)));

  const bunVersion = /bun-v(\d+\.\d+\.\d+)/.exec(config.onCreateCommand)?.[1] ?? "";
  const { engines } = rootPackageSchema.parse(JSON.parse(read("package.json")));
  expect(Bun.semver.satisfies(bunVersion, engines.bun)).toBe(true);

  const sample = /cd (samples\/\S+) && setsid nohup bun run demo/.exec(config.postStartCommand)?.[1] ?? "";
  const { scripts } = samplePackageSchema.parse(JSON.parse(read(`${sample}/package.json`)));
  expect(scripts.demo).not.toBe("");
  const [readme] = config.customizations.codespaces.openFiles;
  expect(readme).toBe(`${sample}/README.md`);
  expect(existsSync(join(root, readme))).toBe(true);

  const [port] = config.forwardPorts;
  const serverDefault = /process\.env\["PORT"\] \?\? "(\d+)"/.exec(
    read(`${sample}/src/app/boot.ts`),
  )?.[1];
  expect(String(port)).toBe(serverDefault ?? "");
  expect(Object.keys(config.portsAttributes)).toEqual([String(port)]);
  expect(config.postStartCommand).toEndWith(`http://localhost:${port}`);

  expect(read(`${sample}/README.md`)).toContain(`devcontainer_path=${encodeURIComponent(file)}`);
});
