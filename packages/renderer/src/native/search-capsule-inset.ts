import { Platform } from "react-native";
import { isSystemLook } from "./system-look.ts";
import { useNativeTheme } from "./theme.tsx";

// The iPhone's search capsule floats over the bottom of the page and the system does not move the last rows above it; the scroll view adds the safe area itself.
const SEARCH_CAPSULE_HEIGHT = 64;

/** The bottom inset a scrolling page needs so its last row clears the floating search capsule; 0 without one. */
export function useSearchCapsuleInset(hasSearch: boolean): number {
  const system = isSystemLook(useNativeTheme());
  return hasSearch && system && Platform.OS === "ios" ? SEARCH_CAPSULE_HEIGHT : 0;
}

/** The same room as a ScrollView `contentInset`, undefined when nothing needs clearing. */
export function useSearchCapsuleContentInset(hasSearch: boolean): { bottom: number } | undefined {
  const bottom = useSearchCapsuleInset(hasSearch);
  return bottom > 0 ? { bottom } : undefined;
}
