import { describe, expect, spyOn, test } from "bun:test";
import { selectOnlyByName } from "../_lib/guard-kit";
import { REPO_CHECKS, runRepoChecksCli } from "../run-repo-checks";

async function runWithErrors(argv: readonly string[]): Promise<{ code: number; out: string }> {
  const lines: string[] = [];
  const spy = spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    lines.push(args.join(" "));
  });
  try {
    return { code: await runRepoChecksCli(argv), out: lines.join("\n") };
  } finally {
    spy.mockRestore();
  }
}

describe("runRepoChecksCli --only", () => {
  test("an unknown name fails and lists the known check names", async () => {
    const { code, out } = await runWithErrors(["--only=nope"]);
    expect(code).toBe(1);
    expect(out).toContain('"nope"');
    for (const check of REPO_CHECKS) expect(out).toContain(check.name);
  });

  test("an empty list fails", async () => {
    expect((await runWithErrors(["--only="])).code).toBe(1);
  });

  test("cannot be combined with --write-baseline", async () => {
    const name = REPO_CHECKS[0]?.name ?? "";
    const { code, out } = await runWithErrors([`--only=${name}`, "--write-baseline"]);
    expect(code).toBe(1);
    expect(out).toContain("cannot be combined");
  });

  test("--only with --guard but without --write-baseline names the --guard rule", async () => {
    const name = REPO_CHECKS[0]?.name ?? "";
    const { code, out } = await runWithErrors([`--only=${name}`, `--guard=${name}`]);
    expect(code).toBe(1);
    expect(out).toContain("only valid with --write-baseline");
  });

  test("selection keeps only the named checks", () => {
    const [first, second] = REPO_CHECKS;
    if (first === undefined || second === undefined) throw new Error("need two checks");
    const selected = selectOnlyByName(`--only=${second.name}, ${first.name}`, REPO_CHECKS, "check");
    expect(selected).toEqual([first, second]);
  });
});
