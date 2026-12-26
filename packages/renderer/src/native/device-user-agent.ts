import { Platform } from "react-native";

// The server's device list reads this; it names the model only, no device id and no place.
export function deviceUserAgentHeader(): { readonly "user-agent"?: string } {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return {};
  const model =
    Platform.OS === "ios"
      ? Platform.isPad
        ? "iPad"
        : "iPhone"
      : String(Platform.constants?.Model ?? "")
          .replace(/[^\x20-\x7e]|[;()]/g, "")
          .trim()
          .slice(0, 60);
  if (model === "") return {};
  return { "user-agent": `KumikoApp (${Platform.OS === "ios" ? "iOS" : "Android"}; ${model})` };
}
