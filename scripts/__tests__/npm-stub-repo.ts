import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPTS_DIR = fileURLToPath(new URL("..", import.meta.url));

/** A throwaway repo holding one release script and a framework package.json, with a stub in place of npm. */
export function createNpmStubRepo(script: string, npmStub: string) {
  const root = mkdtempSync(join(tmpdir(), "release-script-"));
  const stubDir = join(root, "bin");
  mkdirSync(stubDir);
  writeFileSync(join(stubDir, "npm"), npmStub, { mode: 0o755 });
  mkdirSync(join(root, "scripts"));
  mkdirSync(join(root, "packages/framework"), { recursive: true });
  copyFileSync(join(SCRIPTS_DIR, script), join(root, "scripts", script));

  return {
    setVersion(version: string): void {
      writeFileSync(
        join(root, "packages/framework/package.json"),
        JSON.stringify({ name: "@cosmicdrift/kumiko-framework", version }),
      );
    },
    run(args: readonly string[], env: Record<string, string>) {
      const result = Bun.spawnSync(["bash", `scripts/${script}`, ...args], {
        cwd: root,
        env: { PATH: `${stubDir}:${process.env["PATH"] ?? ""}`, HOME: process.env["HOME"] ?? "", ...env },
        stdout: "pipe",
        stderr: "pipe",
      });
      return { code: result.exitCode, output: `${result.stdout.toString()}${result.stderr.toString()}` };
    },
    remove(): void {
      rmSync(root, { recursive: true, force: true });
    },
  };
}
