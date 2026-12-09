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
