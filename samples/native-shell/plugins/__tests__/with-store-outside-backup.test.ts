import { describe, expect, test } from "bun:test";
import { createRequire } from "node:module";

type PluginModule = { readonly excludeStoreFromBackup: (source: string) => string };
const plugin: PluginModule = createRequire(import.meta.url)("../with-store-outside-backup.js");

const APP_DELEGATE = `class AppDelegate: ExpoAppDelegate {
  public override func application() -> Bool {
    reactNativeFactory = factory
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }
}
`;

describe("with-store-outside-backup", () => {
  test("marks the store folder before the launch returns", () => {
    const patched = plugin.excludeStoreFromBackup(APP_DELEGATE);
    expect(patched).toContain('appendingPathComponent("kumiko-store", isDirectory: true)');
    expect(patched.indexOf("isExcludedFromBackup = true")).toBeLessThan(
      patched.indexOf("return super.application("),
    );
  });

  test("a second run changes nothing", () => {
    const once = plugin.excludeStoreFromBackup(APP_DELEGATE);
    expect(plugin.excludeStoreFromBackup(once)).toBe(once);
  });

  test("an AppDelegate without the launch return stops the build", () => {
    expect(() => plugin.excludeStoreFromBackup("class AppDelegate {}")).toThrow("no launch return");
  });
});
