import { themeFromTokens } from "@cosmicdrift/kumiko-renderer/native";
import tokens from "../app-tokens.json";

const rawServerUrl = process.env.EXPO_PUBLIC_KUMIKO_SERVER;

/** Undefined when the environment variable is missing; the app then says so instead of guessing an address. */
export const SERVER_URL = rawServerUrl === undefined ? undefined : rawServerUrl.replace(/\/+$/, "");

export const THEME = themeFromTokens(tokens);
