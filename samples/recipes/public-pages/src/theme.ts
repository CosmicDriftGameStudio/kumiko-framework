// #region theme
import {
  createThemePlugin,
  defineAppTheme,
} from "@cosmicdrift/kumiko-renderer/web/theme-plugin";

export const theme = defineAppTheme({
  colors: {
    primary: { light: "#0a7d5a", dark: "#34d399" },
    "brand-soft": "#e0f5ee",
  },
  shadows: { card: "none" },
  fonts: { sans: "Manrope, sans-serif" },
});

export default createThemePlugin(theme);
// #endregion theme
