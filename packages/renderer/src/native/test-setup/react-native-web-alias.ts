import { mock } from "bun:test";
import { mockSafeAreaContext } from "./safe-area-mock.ts";

// bun ignores plugin onResolve for bare package names present in node_modules, so the alias is a module mock.
// react-native-web ships no types; the non-literal specifier keeps the import untyped on purpose.
const webEntry = Bun.resolveSync("react-native-web", import.meta.dir);
const web: object = await import(webEntry);
mock.module("react-native", () => web);

// The real safe-area-context imports react-native internals that the web alias cannot parse; any
// native module chain reaching the Android page would break the file and the rest of the run.
mockSafeAreaContext();

// The bindings drive their swipe haptics with reanimated, which needs the native runtime.
await import("./reanimated-mock.tsx");

// Hermes (the iPhone and Android JS engine) ships none of these; Bun does, so without hiding them
// tests stay green while the app crashes. All DOM tests share one process, so the three are hidden
// only for code that runs on behalf of a native file and stay for the web tests next to it.
const NATIVE_DIR = "/renderer/src/native/";
const STACK_DEPTH = 80;

function runsOnBehalfOfNative(): boolean {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = STACK_DEPTH;
  const stack = new Error().stack ?? "";
  Error.stackTraceLimit = limit;
  return stack
    .split("\n")
    .some((line) => line.includes(NATIVE_DIR) && !line.includes("/test-setup/"));
}

for (const missingInHermes of ["ListFormat", "RelativeTimeFormat", "PluralRules"]) {
  const real = Reflect.get(Intl, missingInHermes);
  Object.defineProperty(Intl, missingInHermes, {
    configurable: true,
    get: () => (runsOnBehalfOfNative() ? undefined : real),
  });
}
