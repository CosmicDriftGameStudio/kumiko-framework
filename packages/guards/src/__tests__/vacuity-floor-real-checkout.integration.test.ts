// Walks the whole real checkout, which exceeds the 5 s unit budget.
import { expect, test } from "bun:test";
import { checkRootFloor, isSecurityGuard } from "../_lib/guard-kit";
import { resolveRepoRoots } from "../_lib/roots";
import { scanFiles, scanRoots } from "../_lib/scan-scope";
import { GUARDS } from "../run-guards";

const roots = resolveRepoRoots();

// A root without any .ts/.tsx source violates the floor, one with source that the guard's own
// narrowing leaves out does not. Only file counts matter: parsing every file through ts-morph
// pushed this test past its 15 s budget on CI.
test("every guard gets files from the real checkout or is legitimately empty", () => {
  expect(roots.length).toBeGreaterThan(0);
  const problems = GUARDS.flatMap((guard) => {
    const scans = scanRoots(guard.scan, roots);
    if (scans.length === 0) return [];
    const files = scanFiles(guard.scan, roots, { security: isSecurityGuard(guard) });
    if (files.length > 0) return [];
    const { violatingRoots } = checkRootFloor(guard, scans);
    return violatingRoots.length > 0 ? [{ name: guard.name, violatingRoots }] : [];
  });
  expect(problems).toEqual([]);
});

test("the local repo root provides a positive source surface and files for a source-scan spec", () => {
  const [scan] = scanRoots({ scope: "source", extensions: ["ts", "tsx"] }, roots);
  expect(scan?.sourceSurface).toBeGreaterThan(0);
  expect(scan?.files.length).toBeGreaterThan(0);
});
