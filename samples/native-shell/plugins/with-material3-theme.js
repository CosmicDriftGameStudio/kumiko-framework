// The Material date picker and the M3 dialogs need a Material Components theme; the Expo template
// ships AppCompat, whose theme the picker rejects with "requires materialCalendarTheme".
const fs = require("node:fs");
const path = require("node:path");
const { withAndroidStyles } = require("expo/config-plugins");

const MATERIAL3_PARENT = "Theme.Material3.DayNight.NoActionBar";
// React Native's Alert builds an AppCompat AlertDialog, which only takes the rounded M3 shape from this overlay.
const ALERT_OVERLAY = "@style/ThemeOverlay.Material3.Dialog.Alert";
const HEX_COLOR = /^#[0-9a-fA-F]{6,8}$/;

function lightTokenColor(key) {
  try {
    const tokens = JSON.parse(
      fs.readFileSync(path.join(__dirname, "..", "app-tokens.json"), "utf8"),
    );
    const value = tokens?.color?.light?.[key];
    return typeof value === "string" && HEX_COLOR.test(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function setItem(theme, name, value) {
  theme.item = (theme.item ?? []).filter((item) => item.$.name !== name);
  theme.item.push({ $: { name }, _: value });
}

module.exports = function withMaterial3Theme(config) {
  return withAndroidStyles(config, (stylesConfig) => {
    const appTheme = stylesConfig.modResults.resources.style?.find(
      (style) => style.$.name === "AppTheme",
    );
    if (appTheme === undefined) return stylesConfig;
    appTheme.$.parent = MATERIAL3_PARENT;
    setItem(appTheme, "alertDialogTheme", ALERT_OVERLAY);
    setItem(appTheme, "android:alertDialogTheme", ALERT_OVERLAY);
    const primary = lightTokenColor("primary");
    if (primary !== undefined) setItem(appTheme, "colorPrimary", primary);
    const onPrimary = lightTokenColor("primaryFg");
    if (onPrimary !== undefined) setItem(appTheme, "colorOnPrimary", onPrimary);
    return stylesConfig;
  });
};
