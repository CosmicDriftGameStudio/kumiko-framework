import type { NativeSystemControls } from "@cosmicdrift/kumiko-renderer/native";
import { materialSymbolFor } from "@cosmicdrift/kumiko-renderer/native-android";
import { sfSymbolFor } from "@cosmicdrift/kumiko-renderer/native-ios";
import { type AndroidSymbol, SymbolView } from "expo-symbols";
import type { ComponentProps, ReactNode } from "react";
import { Platform } from "react-native";

type SymbolProps = ComponentProps<NonNullable<NativeSystemControls["Symbol"]>>;

export function SystemSymbol({ name, size, color }: SymbolProps): ReactNode {
  const symbol = Platform.OS === "android" ? materialSymbolFor(name) : sfSymbolFor(name);
  if (symbol === undefined) return null;
  // The renderer cannot depend on expo-symbols, so its Material table is plain strings; a name the font lacks draws nothing.
  const symbolName =
    Platform.OS === "android" ? { android: symbol as AndroidSymbol } : sfSymbolFor(name);
  if (symbolName === undefined) return null;
  // SymbolView would announce the localized symbol name and prefix every row label.
  return (
    <SymbolView
      name={symbolName}
      size={size}
      tintColor={color}
      resizeMode="scaleAspectFit"
      accessible={false}
      accessibilityElementsHidden
    />
  );
}
