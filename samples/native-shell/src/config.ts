import appJson from "../app.json";
import tokens from "../app-tokens.json";
import { appThemeFromTokens } from "./theme-from-tokens.ts";

const rawServerUrl = process.env.EXPO_PUBLIC_KUMIKO_SERVER;

/** Undefined when the environment variable is missing; the app then says so instead of guessing an address. */
export const SERVER_URL =
  rawServerUrl === undefined ? undefined : rawServerUrl.replace(/(?<!\/)\/+$/, "");

const rawLocale = process.env.EXPO_PUBLIC_KUMIKO_LOCALE;

export const LOCALE = rawLocale === undefined || rawLocale === "" ? undefined : rawLocale;

export const APP_THEME = appThemeFromTokens(tokens);

const rawAppName = process.env.EXPO_PUBLIC_KUMIKO_APP_NAME;

export const APP_NAME =
  rawAppName === undefined || rawAppName === "" ? appJson.expo.name : rawAppName;

export const HAS_ALARMS = process.env.EXPO_PUBLIC_KUMIKO_HAS_ALARMS === "1";
