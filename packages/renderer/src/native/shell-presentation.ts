import { Platform } from "react-native";
import type { NativePresentation } from "./navigation.tsx";

/** Android has no sheet: a create form is a full page there, like an edit form. */
export function presentationOf(isActionForm: boolean): NativePresentation {
  return isActionForm && Platform.OS !== "android" ? "sheet" : "card";
}
