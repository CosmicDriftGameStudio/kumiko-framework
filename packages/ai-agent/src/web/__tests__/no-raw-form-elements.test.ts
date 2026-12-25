import { describe, expect, test } from "bun:test";

describe("AgentLayer — no raw form elements in src/web", () => {
  test("no <input>, <label>, <button>, <details> or <a> tag appears in any src/web source file", async () => {
    const glob = new Bun.Glob("**/*.{ts,tsx}");
    const webDir = new URL("..", import.meta.url).pathname;
    const rawTagPattern = /<(input|label|button|details|a)[\s/>]/;
    const offenders: string[] = [];
    for await (const relativePath of glob.scan({ cwd: webDir })) {
      if (relativePath.includes("__tests__")) continue;
      const contents = await Bun.file(`${webDir}/${relativePath}`).text();
      if (rawTagPattern.test(contents)) {
        offenders.push(relativePath);
      }
    }
    expect(offenders).toEqual([]);
  });
});
