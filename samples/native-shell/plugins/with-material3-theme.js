// The Material date picker and the M3 dialogs need a Material Components theme; the Expo template
// ships AppCompat, whose theme the picker rejects with "requires materialCalendarTheme".
const fs = require("node:fs");
const path = require("node:path");

const MATERIAL3_PARENT = "Theme.Material3.DayNight.NoActionBar";
// React Native's Alert builds an AppCompat AlertDialog, which only takes the rounded M3 shape from this overlay.
const ALERT_OVERLAY = "@style/ThemeOverlay.Material3.Dialog.Alert";
const PICKER_DIALOG_STYLE = "AppPickerDialog";
const PICKER_DIALOG_PARENT = "ThemeOverlay.Material3.Dialog";
const DATE_PICKER_STYLE = "AppDatePicker";
const TIME_PICKER_STYLE = "AppTimePicker";
const PICKER_HEADER_TEXT_COLOR = "m3_picker_header_text";
const INACTIVE_HEADER_ALPHA = "0.6";
const HEX_COLOR = /^#[0-9a-fA-F]{6,8}$/;

// Same shares and rounding as packages/renderer/src/native/surface-container.ts; a test compares both.
const SHARES = {
  primaryContainer: 0.18,
  onPrimaryContainerInk: 0.7,
  secondaryContainer: 0.14,
  surfaceContainerHigh: 0.1,
  surfaceContainerHighest: 0.12,
  outline: 0.5,
};
const SIX_DIGIT_HEX = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;

function mixHex(from, to, share) {
  const start = SIX_DIGIT_HEX.exec(from);
  const end = SIX_DIGIT_HEX.exec(to);
  if (start === null || end === null) return undefined;
  const channels = [1, 2, 3].map((index) => {
    const a = Number.parseInt(start[index], 16);
    const b = Number.parseInt(end[index], 16);
    return Math.round(a + (b - a) * share)
      .toString(16)
      .padStart(2, "0");
  });
  return `#${channels.join("")}`;
}

// Same rule and values as accentOverride in packages/renderer/src/native/app-theme.ts, for Android.
const MIN_BRAND_CHANNEL_SPREAD = 32;
const WHITE = "#ffffff";
const DARK_INK = "#1a1c1e";
const ANDROID_ACCENT = {
  light: { primary: "#0B57D0", onPrimary: WHITE },
  dark: { primary: "#A8C7FA", onPrimary: "#062E6F" },
};

function relativeLuminance(color) {
  const match = SIX_DIGIT_HEX.exec(color);
  if (match === null) return undefined;
  const [red, green, blue] = [1, 2, 3].map((index) => {
    const share = Number.parseInt(match[index], 16) / 255;
    return share <= 0.03928 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrastRatio(first, second) {
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

function readableInkOn(color) {
  const luminance = relativeLuminance(color);
  const darkInk = relativeLuminance(DARK_INK);
  if (luminance === undefined) return WHITE;
  return contrastRatio(luminance, 1) >= contrastRatio(luminance, darkInk) ? WHITE : DARK_INK;
}

function isBrandColor(color) {
  const match = SIX_DIGIT_HEX.exec(color);
  if (match === null) return true;
  const channels = [1, 2, 3].map((index) => Number.parseInt(match[index], 16));
  return Math.max(...channels) - Math.min(...channels) >= MIN_BRAND_CHANNEL_SPREAD;
}

// The app's tint, else a brand-coloured primary as it is, else the Material system blue.
function resolveAccent(tokens, mode, primary, onPrimary) {
  const tint = tokenColor(tokens, mode, "tint");
  if (tint !== undefined) {
    return { primary: tint, onPrimary: tokenColor(tokens, mode, "tintFg") ?? readableInkOn(tint) };
  }
  const brand = ["light", "dark"].some((candidate) => {
    const value = tokenColor(tokens, candidate, "primary");
    return value !== undefined && isBrandColor(value);
  });
  return brand ? { primary, onPrimary } : ANDROID_ACCENT[mode];
}

function deriveColorRoles({ primary, background, foreground }) {
  const roles = {
    colorPrimaryContainer: mixHex(background, primary, SHARES.primaryContainer),
    colorOnPrimaryContainer: mixHex(primary, foreground, SHARES.onPrimaryContainerInk),
    colorSecondaryContainer: mixHex(background, foreground, SHARES.secondaryContainer),
    colorOnSecondaryContainer: foreground,
    colorSurfaceContainerHigh: mixHex(background, foreground, SHARES.surfaceContainerHigh),
    colorSurfaceContainerHighest: mixHex(background, foreground, SHARES.surfaceContainerHighest),
    colorOutline: mixHex(background, foreground, SHARES.outline),
  };
  return Object.fromEntries(Object.entries(roles).filter(([, value]) => value !== undefined));
}

// app-tokens.json is not checked in; without it the theme keeps the Material defaults.
function readAppTokens() {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, "..", "app-tokens.json"), "utf8"));
  } catch {
    return undefined;
  }
}

function tokenColor(tokens, mode, key) {
  const value = tokens?.color?.[mode]?.[key];
  return typeof value === "string" && HEX_COLOR.test(value) ? value : undefined;
}

// Roles become colour resources so values-night can swap them; theme items with literal hex would stay light in dark mode.
function colorRolesForMode(mode, tokens = readAppTokens()) {
  const tokenPrimary = tokenColor(tokens, mode, "primary");
  const tokenOnPrimary = tokenColor(tokens, mode, "primaryFg");
  const hasAccent = tokenPrimary !== undefined || tokenColor(tokens, mode, "tint") !== undefined;
  const { primary, onPrimary } = hasAccent
    ? resolveAccent(tokens, mode, tokenPrimary, tokenOnPrimary)
    : { primary: undefined, onPrimary: tokenOnPrimary };
  const background = tokenColor(tokens, mode, "bg");
  const foreground = tokenColor(tokens, mode, "fg");
  const roles =
    primary === undefined || background === undefined || foreground === undefined
      ? {}
      : deriveColorRoles({ primary, background, foreground });
  if (primary !== undefined) roles.colorPrimary = primary;
  if (onPrimary !== undefined) roles.colorOnPrimary = onPrimary;
  return roles;
}

function colorRef(roleName) {
  return `@color/m3_${roleName}`;
}

function setItem(theme, name, value) {
  theme.item = (theme.item ?? []).filter((item) => item.$.name !== name);
  theme.item.push({ $: { name }, _: value });
}

// Re-running prebuild must not stack a second copy of a style.
function setStyle(resources, style) {
  resources.resources.style = (resources.resources.style ?? [])
    .filter((existing) => existing.$.name !== style.$.name)
    .concat(style);
}

function writeColorResources(colorsConfig, mode, tokens = readAppTokens()) {
  const written = Object.entries(colorRolesForMode(mode, tokens)).map(([roleName, value]) => ({
    $: { name: colorRef(roleName).slice("@color/".length) },
    _: value,
  }));
  const names = new Set(written.map((color) => color.$.name));
  const kept = (colorsConfig.modResults.resources.color ?? []).filter(
    (color) => !names.has(color.$.name),
  );
  colorsConfig.modResults.resources.color = kept.concat(written);
  return colorsConfig;
}

// The framework picker marks the active header field (year/date, hour/minute/AM-PM) through state_activated;
// a plain colour would flatten that cue. Colour references keep the list following values-night.
function pickerHeaderTextColorXml() {
  const ink = colorRef("colorOnPrimaryContainer");
  return `<?xml version="1.0" encoding="utf-8"?>
<selector xmlns:android="http://schemas.android.com/apk/res/android">
  <item android:state_activated="true" android:color="${ink}" />
  <item android:color="${ink}" android:alpha="${INACTIVE_HEADER_ALPHA}" />
</selector>
`;
}

// The picker styles and the header colour list reference these roles; a missing one fails the resource linking.
const PICKER_REQUIRED_ROLES = [
  "colorPrimary",
  "colorPrimaryContainer",
  "colorOnPrimaryContainer",
  "colorSurfaceContainerHighest",
];

function pickerStylesSupported(roleNames) {
  return PICKER_REQUIRED_ROLES.every((roleName) => roleNames.includes(roleName));
}

function writePickerHeaderColorList(platformProjectRoot) {
  const dir = path.join(platformProjectRoot, "app", "src", "main", "res", "color");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${PICKER_HEADER_TEXT_COLOR}.xml`), pickerHeaderTextColorXml());
}

// The framework date and time dialogs paint their header from colorAccent unless a picker style overrides it;
// the header sits on the light container, so its text needs the matching on-container ink.
// android:headerTextColor is a private framework attribute, so the header ink goes through the public
// per-field text appearances; the parents keep the framework's text sizes.
const HEADER_TEXT_APPEARANCES = [
  { name: "AppPickerHeaderYear", parent: "android:TextAppearance.Material.Subhead" },
  { name: "AppPickerHeaderDate", parent: "android:TextAppearance.Material.Headline" },
  { name: "AppPickerHeaderTime", parent: "android:TextAppearance.Material.Display3" },
  { name: "AppPickerHeaderAmPm", parent: "android:TextAppearance.Material.Body2" },
];

function headerTextAppearance(name) {
  return `@style/${name}`;
}

function addPickerStyles(resources) {
  for (const { name, parent } of HEADER_TEXT_APPEARANCES) {
    setStyle(resources, {
      $: { name, parent },
      item: [{ $: { name: "android:textColor" }, _: `@color/${PICKER_HEADER_TEXT_COLOR}` }],
    });
  }
  const background = {
    $: { name: "android:headerBackground" },
    _: colorRef("colorPrimaryContainer"),
  };
  setStyle(resources, {
    $: { name: DATE_PICKER_STYLE, parent: "android:Widget.Material.DatePicker" },
    item: [
      background,
      {
        $: { name: "android:headerYearTextAppearance" },
        _: headerTextAppearance("AppPickerHeaderYear"),
      },
      {
        $: { name: "android:headerMonthTextAppearance" },
        _: headerTextAppearance("AppPickerHeaderDate"),
      },
      {
        $: { name: "android:headerDayOfMonthTextAppearance" },
        _: headerTextAppearance("AppPickerHeaderDate"),
      },
    ],
  });
  setStyle(resources, {
    $: { name: TIME_PICKER_STYLE, parent: "android:Widget.Material.TimePicker" },
    item: [
      background,
      {
        $: { name: "android:headerTimeTextAppearance" },
        _: headerTextAppearance("AppPickerHeaderTime"),
      },
      {
        $: { name: "android:headerAmPmTextAppearance" },
        _: headerTextAppearance("AppPickerHeaderAmPm"),
      },
      // Without these the dial takes a dark control highlight from the theme and its black numbers become unreadable.
      {
        $: { name: "android:numbersBackgroundColor" },
        _: colorRef("colorSurfaceContainerHighest"),
      },
      { $: { name: "android:numbersTextColor" }, _: "?android:attr/textColorPrimary" },
      { $: { name: "android:numbersInnerTextColor" }, _: "?android:attr/textColorSecondary" },
      { $: { name: "android:numbersSelectorColor" }, _: "?android:attr/colorAccent" },
    ],
  });
}

function addPickerDialogStyle(resources, roleNames) {
  setStyle(resources, {
    $: { name: PICKER_DIALOG_STYLE, parent: PICKER_DIALOG_PARENT },
    item: [
      { $: { name: "colorAccent" }, _: colorRef("colorPrimary") },
      { $: { name: "android:datePickerStyle" }, _: `@style/${DATE_PICKER_STYLE}` },
      { $: { name: "android:timePickerStyle" }, _: `@style/${TIME_PICKER_STYLE}` },
      ...roleNames.map((roleName) => ({ $: { name: roleName }, _: colorRef(roleName) })),
    ],
  });
  addPickerStyles(resources);
}

// expo is required inside the plugin so the colour derivation can be loaded without it.
function withMaterial3Theme(config) {
  const {
    withAndroidStyles,
    withAndroidColors,
    withAndroidColorsNight,
    withDangerousMod,
  } = require("expo/config-plugins");
  const withLight = withAndroidColors(config, (colorsConfig) =>
    writeColorResources(colorsConfig, "light"),
  );
  const withDark = withAndroidColorsNight(withLight, (colorsConfig) =>
    writeColorResources(colorsConfig, "dark"),
  );
  const withHeaderColorList = withDangerousMod(withDark, [
    "android",
    (modConfig) => {
      if (pickerStylesSupported(Object.keys(colorRolesForMode("light")))) {
        writePickerHeaderColorList(modConfig.modRequest.platformProjectRoot);
      }
      return modConfig;
    },
  ]);
  return withAndroidStyles(withHeaderColorList, (stylesConfig) => {
    const appTheme = stylesConfig.modResults.resources.style?.find(
      (style) => style.$.name === "AppTheme",
    );
    if (appTheme === undefined) return stylesConfig;
    appTheme.$.parent = MATERIAL3_PARENT;
    setItem(appTheme, "alertDialogTheme", ALERT_OVERLAY);
    setItem(appTheme, "android:alertDialogTheme", ALERT_OVERLAY);
    const roleNames = Object.keys(colorRolesForMode("light"));
    for (const roleName of roleNames) setItem(appTheme, roleName, colorRef(roleName));
    if (pickerStylesSupported(roleNames)) {
      addPickerDialogStyle(stylesConfig.modResults, roleNames);
      setItem(appTheme, "android:datePickerDialogTheme", `@style/${PICKER_DIALOG_STYLE}`);
      setItem(appTheme, "android:timePickerDialogTheme", `@style/${PICKER_DIALOG_STYLE}`);
    }
    return stylesConfig;
  });
}

module.exports = withMaterial3Theme;
module.exports.deriveColorRoles = deriveColorRoles;
module.exports.pickerStylesSupported = pickerStylesSupported;
module.exports.colorRolesForMode = colorRolesForMode;
module.exports.writeColorResources = writeColorResources;
module.exports.addPickerStyles = addPickerStyles;
module.exports.addPickerDialogStyle = addPickerDialogStyle;
module.exports.pickerHeaderTextColorXml = pickerHeaderTextColorXml;
