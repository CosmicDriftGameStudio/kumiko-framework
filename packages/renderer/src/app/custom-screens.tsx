// Custom-screen component map: client-side lookup for screens of type
// `custom`. KumikoScreen looks up `screen.id` (or qn) here and renders
// the matching component. createKumikoApp in renderer/web collects all
// clientFeatures.components and mounts the provider; tests that check
// individual custom screens mount the provider directly.

import {
  type ComponentType,
  createContext,
  type LazyExoticComponent,
  lazy,
  type ReactNode,
  useContext,
} from "react";

export type CustomScreensMap = Readonly<Record<string, ComponentType>>;

export class ScreenCodeLoadError extends Error {
  constructor(cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(`screen code could not be loaded: ${reason}`, { cause });
    this.name = "ScreenCodeLoadError";
  }
}

// React.lazy keeps a rejected import for good, so the typed error tells the boundary to reload the page.
export function lazyScreen(
  load: () => Promise<{ default: ComponentType }>,
): LazyExoticComponent<ComponentType> {
  return lazy(() =>
    load().catch((cause: unknown) => {
      throw new ScreenCodeLoadError(cause);
    }),
  );
}

const CustomScreensContext = createContext<CustomScreensMap | undefined>(undefined);

export type CustomScreensProviderProps = {
  readonly children: ReactNode;
  readonly value: CustomScreensMap;
};

export function CustomScreensProvider({ children, value }: CustomScreensProviderProps): ReactNode {
  return <CustomScreensContext.Provider value={value}>{children}</CustomScreensContext.Provider>;
}

/** Looks up the component for a custom screen. Returns undefined
 *  when neither a provider is mounted nor screenId is in the map—the
 *  caller (KumikoScreen) then displays its placeholder banner. */
export function useCustomScreenComponent(screenId: string): ComponentType | undefined {
  const map = useContext(CustomScreensContext);
  if (map === undefined) return undefined;
  return map[screenId];
}
