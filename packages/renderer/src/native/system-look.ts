import { Platform } from "react-native";
import type { NativeTheme } from "./palette.ts";

/** iPhone with the system's own look; an app that declares its brand look keeps its own shapes. */
export function isSystemLook(colors: NativeTheme): boolean {
  return Platform.OS === "ios" && colors.brandLook !== true;
}
