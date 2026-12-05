import { mock } from "bun:test";

// bun ignores plugin onResolve for bare package names present in node_modules, so the alias is a module mock.
// react-native-web ships no types; the non-literal specifier keeps the import untyped on purpose.
const webEntry = Bun.resolveSync("react-native-web", import.meta.dir);
const web: object = await import(webEntry);
mock.module("react-native", () => web);
