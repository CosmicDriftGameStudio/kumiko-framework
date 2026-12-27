// React Native runs on Hermes, which rejects regular expressions that bun and V8 accept, and an app
// then crashes on load. The compiler below is the Hermes of the apps: a newer one accepts more.
import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

// what an app imports of the gaming packages
const ENTRIES = [
  "gaming/src/player-names/index.ts",
  "gaming-ads/src/client/index.ts",
  "gaming-ads/src/contract.ts",
  "gaming-payment/src/client/index.ts",
  "gaming-payment/src/catalog.ts",
];

const hermesc = join(
  dirname(Bun.resolveSync("hermes-compiler/package.json", import.meta.dir)),
  "hermesc",
  process.platform === "linux" ? "linux64-bin" : "osx-bin",
  "hermesc",
);

async function compileErrors(code: string): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "hermes-"));
  try {
    const source = join(folder, "input.js");
    await Bun.write(source, code);
    const run = Bun.spawnSync([hermesc, "-emit-binary", "-out", join(folder, "out.hbc"), source]);
    return run.exitCode === 0 ? "" : run.stderr.toString().slice(0, 2000);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

// with its dependencies, as an app loads them too
async function bundleOf(entry: string): Promise<string> {
  const path = join(import.meta.dir, "../../..", entry);
  const built = await Bun.build({ entrypoints: [path], format: "cjs", target: "browser" });
  const [output] = built.outputs;
  if (!output) throw new Error(`no bundle for ${entry}`);
  return output.text();
}

// The compiler only reads literals, so what a module passes to `RegExp` is collected while it runs.
function load(code: string) {
  const built: RegExp[] = [];
  const keep = (expression: RegExp) => {
    built.push(expression);
    return expression;
  };
  const Recorder = new Proxy(RegExp, {
    construct: (target, args, newTarget) => keep(Reflect.construct(target, args, newTarget)),
    apply: (target, self, args) => keep(Reflect.apply(target, self, args)),
  });
  const module = { exports: {} as Record<string, unknown> };
  new Function("module", "exports", "RegExp", code)(module, module.exports, Recorder);
  return { exports: module.exports, built };
}

const asLiterals = (expressions: readonly RegExp[]) =>
  expressions.map((expression) => `var _ = ${expression};`).join("\n");

describe("what apps load compiles with Hermes", () => {
  test.each(ENTRIES)("%s", async (entry) => {
    const code = await bundleOf(entry);
    expect(await compileErrors(code)).toBe("");
    expect(await compileErrors(asLiterals(load(code).built))).toBe("");
  });

  test("the expressions of name rules with every option", async () => {
    const { exports, built } = load(await bundleOf("gaming/src/player-names/index.ts"));
    const createNameRules = exports[
      "createNameRules"
    ] as typeof import("../player-names/index.ts").createNameRules;
    const lists = {
      inside: ["kraken"],
      words: ["orc"],
      nativeInside: ["ちんこ"],
      nativeWords: ["หี"],
    };
    for (const matching of ["folded", "literal"] as const) {
      const rules = createNameRules({
        minLength: 1,
        maxLength: 24,
        allowedCharacters: "\\p{L}\\p{M} ",
        storedLists: { ...lists, matching },
      });
      for (const name of ["Ann", "Ελένη", "Сергей", "გიორგი", "Արամ", "김", "محمد", "ខ្មែរ"]) {
        rules.check(rules.clip(name));
        rules.isShowable(name);
      }
    }
    expect(built.length).toBeGreaterThan(0);
    expect(await compileErrors(asLiterals(built))).toBe("");
  });
});
