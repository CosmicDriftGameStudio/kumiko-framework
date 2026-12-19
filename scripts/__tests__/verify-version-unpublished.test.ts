import { afterAll, describe, expect, test } from "bun:test";
import { createNpmStubRepo } from "./npm-stub-repo";

const NPM_STUB = `#!/usr/bin/env bash
if [ "$1" = "view" ]; then
  if [ -n "\${STUB_LOOKUP_FAILS:-}" ]; then
    echo "npm error code E503" >&2
    echo "npm error 503 Service Unavailable" >&2
    exit 1
  fi
  if [ "\${STUB_PUBLISHED:-}" = "$2" ]; then echo "\${2##*@}"; exit 0; fi
  if [ -n "\${STUB_EMPTY_OK:-}" ]; then exit 0; fi
  echo "npm error code E404" >&2
  echo "npm error 404 No match found for version" >&2
  exit 1
fi
exit 1
`;

const repo = createNpmStubRepo("verify-version-unpublished.sh", NPM_STUB);
repo.setVersion("0.431.0");
const runCheck = (env: Record<string, string>) => repo.run([], env);

afterAll(repo.remove);

describe("verify-version-unpublished.sh", () => {
  test("a version npm answers E404 for passes", () => {
    expect(runCheck({}).code).toBe(0);
  });

  test("a version already on npm fails with the version named", () => {
    const result = runCheck({ STUB_PUBLISHED: "@cosmicdrift/kumiko-framework@0.431.0" });
    expect(result.code).toBe(1);
    expect(result.output).toContain("@cosmicdrift/kumiko-framework@0.431.0 is already published");
  });

  test("any other lookup failure fails closed", () => {
    const result = runCheck({ STUB_LOOKUP_FAILS: "1" });
    expect(result.code).toBe(1);
    expect(result.output).toContain("lookup");
  });

  test("a successful but empty answer fails closed", () => {
    const result = runCheck({ STUB_EMPTY_OK: "1" });
    expect(result.code).toBe(1);
    expect(result.output).toContain("empty answer");
  });
});
