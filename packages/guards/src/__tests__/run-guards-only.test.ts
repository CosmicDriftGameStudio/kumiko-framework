import { describe, expect, spyOn, test } from "bun:test";
import { Project } from "ts-morph";
import { GUARDS, runGuardsCli } from "../run-guards";

function captureConsole(method: "error" | "log", run: () => number): { code: number; out: string } {
  const lines: string[] = [];
  const spy = spyOn(console, method).mockImplementation((...args: unknown[]) => {
    lines.push(args.join(" "));
  });
  try {
    return { code: run(), out: lines.join("\n") };
  } finally {
    spy.mockRestore();
  }
}

describe("runGuardsCli --only", () => {
  test("an unknown name fails and lists the valid names", () => {
    const { code, out } = captureConsole("error", () => runGuardsCli(["--only=nope"]));
    expect(code).toBe(1);
    expect(out).toContain('"nope"');
    for (const guard of GUARDS) expect(out).toContain(guard.name);
  });

  test("an empty list fails", () => {
    expect(captureConsole("error", () => runGuardsCli(["--only="])).code).toBe(1);
  });

  test("cannot be combined with --write-baseline", () => {
    const name = GUARDS[0]?.name ?? "";
    const { code, out } = captureConsole("error", () =>
      runGuardsCli(["--only=" + name, "--write-baseline"]),
    );
    expect(code).toBe(1);
    expect(out).toContain("cannot be combined");
  });

  test("--explain with --only lists only the selected guards", () => {
    const [first, second] = GUARDS;
    if (first === undefined || second === undefined) throw new Error("need two guards");
    const { code, out } = captureConsole("log", () =>
      runGuardsCli([`--only=${first.name}`, "--explain"], {
        buildProject: () => new Project({ useInMemoryFileSystem: true }),
      }),
    );
    expect(code).toBe(0);
    expect(out).toContain(first.name);
    expect(out).not.toContain(second.name);
  });
});
