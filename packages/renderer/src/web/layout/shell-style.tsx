import { createContext, useContext } from "react";

export type ShellNavStyle = "default" | "plain";

const ShellNavStyleContext = createContext<ShellNavStyle>("default");

export const ShellNavStyleProvider = ShellNavStyleContext.Provider;

export function useShellNavStyle(): ShellNavStyle {
  return useContext(ShellNavStyleContext);
}

export type ShellNavIcons = "top-level";

const ShellNavIconsContext = createContext<ShellNavIcons | undefined>(undefined);

export const ShellNavIconsProvider = ShellNavIconsContext.Provider;

export function useShellNavIcons(): ShellNavIcons | undefined {
  return useContext(ShellNavIconsContext);
}
