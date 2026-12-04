// Like the dashboard body: the KumikoScreen switch stays platform-agnostic, the
// timeline's drawing is registered by the platform package (web: createKumikoApp).

import type { TimelineScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ComponentType, createContext, type ReactNode, useContext } from "react";
import type { Translate } from "../headless/index.ts";

export type TimelineBodyProps = {
  readonly featureName: string;
  readonly screen: TimelineScreenDefinition;
  readonly translate?: Translate;
};

const TimelineBodyContext = createContext<ComponentType<TimelineBodyProps> | undefined>(undefined);

export type TimelineBodyProviderProps = {
  readonly children: ReactNode;
  readonly value: ComponentType<TimelineBodyProps>;
};

export function TimelineBodyProvider({ children, value }: TimelineBodyProviderProps): ReactNode {
  return <TimelineBodyContext.Provider value={value}>{children}</TimelineBodyContext.Provider>;
}

/** Undefined when no platform package has registered a timeline body; KumikoScreen then shows its placeholder banner. */
export function useTimelineBody(): ComponentType<TimelineBodyProps> | undefined {
  return useContext(TimelineBodyContext);
}
