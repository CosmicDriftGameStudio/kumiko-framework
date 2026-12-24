import { describe, expect, test } from "bun:test";
import { scaffoldForDescribe, UNREACHABLE_SERVICES_ENV } from "./_scaffolded-app";

// yes-scaffold-boot.test.ts rebuilds the wiring in-process and pins that the pieces
// are individually correct — it never imports the file scaffoldApp actually
// writes, so a typo in bin/main.ts's import specifier or a `...kmsWiring`
// spread landing in the wrong object literal would stay green. This drives
// the real generated bin/main.ts as a subprocess instead.
// Only the two process-level contracts (boot exit 0, the production KMS abort) pay a `bun` start.
describe("generated bin/main.ts actually boots (issue-2330 regression, real subprocess)", () => {
  const scaffolded = scaffoldForDescribe();

  // Every KMS variable of the shell (trio, *_CIPHERTEXT twins, versions) is dropped: a real trio
  // flips resolveKmsWiring into the active-KMS branch, and an empty one is invalid for crypto-shredding.
  const KMS_ENV_PREFIXES = ["PLATFORM_KEK", "SUBJECT_KEYS_DATABASE_URL", "KUMIKO_BLIND_INDEX_KEY"];
  function hostEnvWithoutKms(): Record<string, string | undefined> {
    return Object.fromEntries(
      Object.entries(process.env).filter(
        ([name]) =>
          name !== "KUMIKO_DRY_RUN_ENV" &&
          !KMS_ENV_PREFIXES.some((prefix) => name.startsWith(prefix)),
      ),
    );
  }

  async function runGeneratedMain(envOverrides: Record<string, string>) {
    const proc = Bun.spawn({
      cmd: ["bun", "bin/main.ts"],
      cwd: scaffolded.appDir,
      env: {
        ...hostEnvWithoutKms(),
        ...UNREACHABLE_SERVICES_ENV,
        DEMO_ADMIN_PASSWORD: "test-admin-password-0001",
        ...envOverrides,
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { code, stdout, stderr };
  }

  test("KUMIKO_DRY_RUN_ENV=boot bun bin/main.ts exits 0 against the file scaffoldApp wrote", async () => {
    const { code, stdout, stderr } = await runGeneratedMain({ KUMIKO_DRY_RUN_ENV: "boot" });

    expect(code, `stdout:\n${stdout}\nstderr:\n${stderr}`).toBe(0);
    expect(`${stdout}${stderr}`).not.toContain("BOOT ABORTED");
    expect(stdout).toContain("boot validation OK");
    // The scaffold no longer warns itself; the plaintext path must still be loud via the boot gate.
    expect(`${stdout}${stderr}`).toContain("stored in PLAINTEXT");
  });

  test("NODE_ENV=production without the KMS trio aborts the generated bin/main.ts", async () => {
    // A real boot, not KUMIKO_DRY_RUN_ENV=boot: the dry run only lists missing variables and
    // exits 0.
    const { code, stdout, stderr } = await runGeneratedMain({ NODE_ENV: "production" });

    expect(code, `stdout:\n${stdout}\nstderr:\n${stderr}`).not.toBe(0);
    const output = `${stdout}${stderr}`;
    for (const name of ["PLATFORM_KEK", "SUBJECT_KEYS_DATABASE_URL", "KUMIKO_BLIND_INDEX_KEY"]) {
      expect(output).toContain(`${name} (crypto-shredding, required, missing)`);
    }
  });
});
