import type { ReactNode } from "react";
import { Platform, StyleSheet, Text } from "react-native";
import { useSystemControls } from "./system-controls.ts";
import { useNativeTheme } from "./theme.tsx";

const FALLBACK_GLYPH: Readonly<Record<string, string>> = {
  "chevron-left": "‹",
  "chevron-right": "›",
  "chevron-down": "⌄",
  "chevron-up": "⌃",
  "arrow-left": "←",
  "chevron-up-down": "⌃",
  check: "✓",
  x: "✕",
  plus: "+",
  copy: "⧉",
  pencil: "✎",
  "plus-circle-fill": "+",
  "x-circle-fill": "✕",
  "check-circle-fill": "✓",
  "bell-fill": "🔔",
  "bell-off-fill": "🔕",
  file: "▤",
  waveform: "∿",
  "sidebar-left": "▯",
  "more-horizontal": "…",
  "more-vertical": "⋮",
  eye: "◉",
  "eye-off": "◎",
  "alert-circle-fill": "⚠",
};

const styles = StyleSheet.create({ glyph: { textAlign: "center" } });

/** The system symbol when the binding brings one, else a text glyph of the same meaning; an unknown key draws nothing. */
export function ControlSymbol({
  name,
  size,
  color,
}: {
  readonly name: string;
  readonly size: number;
  readonly color?: string;
}): ReactNode {
  const { Symbol: SymbolControl } = useSystemControls();
  const theme = useNativeTheme();
  const tint = color ?? theme.mutedForeground;
  if (SymbolControl !== undefined) return <SymbolControl name={name} size={size} color={tint} />;
  const glyph = FALLBACK_GLYPH[name];
  if (glyph === undefined) return null;
  // A row would otherwise read the glyph aloud before its title.
  return (
    <Text
      aria-hidden
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.glyph, { fontSize: size, color: tint }]}
    >
      {glyph}
    </Text>
  );
}

/** The mark at the end of a row that opens a page: on iOS small and paler than the value before it. */
export function DisclosureChevron(): ReactNode {
  const theme = useNativeTheme();
  return (
    <ControlSymbol
      name="chevron-right"
      size={14}
      color={Platform.OS === "ios" ? theme.borderStrong : theme.mutedForeground}
    />
  );
}
