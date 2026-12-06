import type { NativeSystemControls } from "@cosmicdrift/kumiko-renderer/native";
import { sfSymbolFor } from "@cosmicdrift/kumiko-renderer/native-ios";
import { SymbolView } from "expo-symbols";
import type { ReactNode } from "react";

type SymbolProps = Parameters<NonNullable<NativeSystemControls["Symbol"]>>[0];

export function SystemSymbol({ name, size, color }: SymbolProps): ReactNode {
  const symbol = sfSymbolFor(name);
  if (symbol === undefined) return null;
  // SymbolView would announce the localized symbol name and prefix every row label.
  return (
    <SymbolView
      name={symbol}
      size={size}
      tintColor={color}
      resizeMode="scaleAspectFit"
      accessible={false}
      accessibilityElementsHidden
    />
  );
}
