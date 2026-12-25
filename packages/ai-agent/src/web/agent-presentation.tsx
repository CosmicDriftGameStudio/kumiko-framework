import { createContext, type ReactNode, useContext, useMemo } from "react";

export type AgentPresentation = "window" | "docked";

export type AgentPresentationValue = {
  readonly presentation: AgentPresentation;
};

const DEFAULT_PRESENTATION: AgentPresentationValue = {
  presentation: "window",
};

const AgentPresentationContext = createContext<AgentPresentationValue>(DEFAULT_PRESENTATION);

export function AgentPresentationProvider({
  presentation,
  children,
}: AgentPresentationValue & { readonly children: ReactNode }) {
  const value = useMemo(() => ({ presentation }), [presentation]);
  return (
    <AgentPresentationContext.Provider value={value}>{children}</AgentPresentationContext.Provider>
  );
}

export function useAgentPresentation(): AgentPresentationValue {
  return useContext(AgentPresentationContext);
}

export function useIsDockedPresentation(): boolean {
  return useContext(AgentPresentationContext).presentation === "docked";
}

export const BOARD_PRIMARY_BUTTON_CLASS = "h-9 rounded-[7px] px-4 font-semibold whitespace-nowrap";
export const BOARD_SECONDARY_BUTTON_CLASS =
  "h-9 rounded-[7px] border border-border-strong bg-background px-3.5 font-medium text-foreground whitespace-nowrap hover:bg-secondary";
export const BOARD_ICON_BUTTON_CLASS =
  "size-11 md:size-8 shrink-0 touch-none select-none rounded-[7px] border border-border bg-background text-foreground-secondary hover:bg-secondary";
