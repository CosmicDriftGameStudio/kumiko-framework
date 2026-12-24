// The real Tailwind one-shot over the published renderer-web stylesheet: same bytes as the CLI it
// replaced, scannable outside the monorepo, and overridable by an app theme.

import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { runTailwindOnce } from "../build-prod-bundle.ts";
import { resolveTailwindCli } from "../resolve-tailwind-cli.ts";

const REPO_ROOT = resolve(import.meta.dir, "../../../..");
const RENDERER_WEB_STYLES = resolve(import.meta.dir, "../../../renderer/src/web/styles.css");

const tempDirs: string[] = [];
afterEach(async () => {
  for (const dir of tempDirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

/** Under the repo root, so `@import "tailwindcss"` still resolves through node_modules. */
async function dirWith(files: Readonly<Record<string, string>>): Promise<string> {
  const dir = await mkdtemp(join(REPO_ROOT, ".reloc-"));
  tempDirs.push(dir);
  for (const [name, content] of Object.entries(files)) {
    await mkdir(dirname(join(dir, name)), { recursive: true });
    await writeFile(join(dir, name), content);
  }
  return dir;
}

describe("runTailwindOnce", () => {
  async function runTailwindCli(entry: string, cwd: string): Promise<string> {
    const cliPath = resolveTailwindCli({ bun: Bun, cwd });
    if (cliPath === undefined) throw new Error("@tailwindcss/cli not resolvable");
    const outPath = join(await dirWith({}), "styles.css");
    const command = [process.argv[0] ?? "bun", "run", cliPath, "-i", entry, "-o", outPath];
    const cli = Bun.spawn([...command, "--minify"], { cwd, stdout: "ignore", stderr: "inherit" });
    expect(await cli.exited).toBe(0);
    return readFile(outPath, "utf8");
  }

  test("writes the same bytes as the Tailwind CLI for a trivial page", async () => {
    const dir = await dirWith({
      "input.css": '@import "tailwindcss";\n',
      "page.html": '<div class="flex p-4 text-red-500 hover:underline"></div>',
    });
    const css = await runTailwindOnce(join(dir, "input.css"), dir);
    expect(css).toContain("text-red-500");
    expect(css).toBe(await runTailwindCli(join(dir, "input.css"), dir));
  });

  test("writes the same bytes as the Tailwind CLI for renderer-web styles.css", async () => {
    const css = await runTailwindOnce(RENDERER_WEB_STYLES, REPO_ROOT);
    expect(css.length).toBeGreaterThan(10_000);
    expect(css).toBe(await runTailwindCli(RENDERER_WEB_STYLES, REPO_ROOT));
  });

  test("rejects a missing stylesheet", async () => {
    const dir = await dirWith({});
    await expect(runTailwindOnce(join(dir, "missing.css"), dir)).rejects.toThrow();
  });
});

// A monorepo-relative @source finds nothing in a standalone consumer, which then ships unstyled.
// At its real location both paths are the same, so only a relocated copy can tell them apart.
// Tailwind scans the cwd by itself, so the probe lies outside it.
test("styles.css scans its own shell when relocated, a monorepo path would not", async () => {
  const selfSource = '@source "./**/*.{ts,tsx}";';
  const parentSource = '@source "../**/*.{ts,tsx}";';
  const realCss = await readFile(RENDERER_WEB_STYLES, "utf8");
  expect(realCss).toContain(selfSource);
  expect(realCss).toContain(parentSource);

  // Without the parent line too: relocated, `../` would reach the probe.
  const monorepoCss = realCss
    .replace(selfSource, '@source "../../../renderer/src/web/**/*.{ts,tsx}";')
    .replace(parentSource, "");
  const dir = await dirWith({
    "app/package.json": "{}",
    "pkg/layout/probe.tsx": `export const P = () => <div className="min-h-screen" />;\n`,
    "pkg/styles.css": realCss,
    "pkg/monorepo.css": monorepoCss,
  });
  const built = (file: string) => runTailwindOnce(join(dir, "pkg", file), join(dir, "app"));
  expect(await built("styles.css")).toContain("min-h-screen");
  expect(await built("monorepo.css")).not.toContain("min-h-screen");
});

// Framework and app palette share selector and layer, so only source order lets the app win.
test("an app theme overrides the light palette, sets dark values and adds utilities", async () => {
  const dir = await dirWith({
    "theme.ts": `import { createThemePlugin, defineAppTheme } from "@cosmicdrift/kumiko-renderer/web/theme-plugin";
export default createThemePlugin(defineAppTheme({
  colors: {
    primary: { light: "#0a7d5a", dark: "#34d399" },
    "brand-soft": "#e0f5ee",
  },
  shadows: { card: "none" },
  fonts: { sans: "Manrope, sans-serif" },
}));
`,
    "probe.tsx": `export const Probe = () => <div className="bg-brand-soft text-primary" />;\n`,
    "styles.css": `@import "@cosmicdrift/kumiko-renderer/web/styles.css";
@plugin "./theme.ts";
@source "./probe.tsx";
`,
  });
  const css = await runTailwindOnce(join(dir, "styles.css"), dir);

  for (const [framework, app] of [
    ["--color-primary:#1a1c1e", "--color-primary:#0a7d5a"],
    ["--card-shadow:0 1px 3px", "--card-shadow:none"],
  ] as const) {
    expect(css).toContain(framework);
    expect(css.indexOf(app)).toBeGreaterThan(css.indexOf(framework));
  }
  expect(css).toMatch(/\.dark\{[^}]*--color-primary:#34d399/);
  expect(css).toMatch(/\.bg-brand-soft\{background-color:var\(--color-brand-soft\)\}/);
  // An unlayered framework :root would beat the plugin's base layer despite the order.
  expect(css).toMatch(/:root\{[^}]*--kumiko-grid-row-h/);
  expect(css).not.toMatch(/:root\{[^}]*--kumiko-grid-row-h[^}]*--card-/);
  expect(css).not.toMatch(/:root\{[^}]*--card-[^}]*--kumiko-grid-row-h/);
  expect(css).toMatch(/body\{font-family:var\(--font-sans\)\}/);
});
