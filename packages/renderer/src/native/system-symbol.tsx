import type { ReactNode } from "react";
import { StyleSheet, Text } from "react-native";
import { useSystemControls } from "./system-controls.ts";
import { useNativeTheme } from "./theme.tsx";

const FALLBACK_GLYPH: Readonly<Record<string, string>> = {
  "chevron-left": "‹",
  "chevron-right": "›",
  "arrow-left": "←",
  "chevron-up-down": "⌃",
  check: "✓",
  x: "✕",
  plus: "+",
  copy: "⧉",
  pencil: "✎",
  "plus-circle-fill": "+",
  "x-circle-fill": "✕",
  file: "▤",
  waveform: "∿",
  "sidebar-left": "▯",
  "more-horizontal": "…",
  "more-vertical": "⋮",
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
