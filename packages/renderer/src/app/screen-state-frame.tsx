import { type ComponentType, createContext, type ReactNode, useContext } from "react";
import { useIsEmbeddedScreen } from "../context/embedded-screen-context.tsx";
import { useInsideDrawer } from "../inside-drawer.ts";

type StateFrame = ComponentType<{ readonly children: ReactNode }>;

/** Set by the native app: a scroll area that starts below the translucent navigation bar. Absent on the web. */
export const ScreenStateFrameContext = createContext<StateFrame | undefined>(undefined);

/** A screen that shows only a notice instead of its content; natively the notice must clear the navigation bar. */
export function ScreenStateFrame({ children }: { readonly children: ReactNode }): ReactNode {
  const Frame = useContext(ScreenStateFrameContext);
  const isEmbedded = useIsEmbeddedScreen();
  // The drawer body scrolls on its own: a second scroll area inside it would nest.
  const insideDrawer = useInsideDrawer();
  return Frame === undefined || isEmbedded || insideDrawer ? children : <Frame>{children}</Frame>;
}

type PlacedNotices = {
  readonly errorAbove: ReactNode;
  readonly noticeAbove: ReactNode;
  readonly header: ReactNode | undefined;
};

/** Either both notices stand above the list (web) or they lead its scrolling header (native). */
export function placeListNotices(args: {
  readonly inHeader: boolean;
  readonly error: ReactNode;
  readonly notice: ReactNode;
  readonly hasNotice: boolean;
}): PlacedNotices {
  const { inHeader, error, notice, hasNotice } = args;
  if (!inHeader) return { errorAbove: error, noticeAbove: notice, header: undefined };
  const header =
    error !== null || hasNotice ? (
      <>
        {error}
        {notice}
      </>
    ) : undefined;
  return { errorAbove: null, noticeAbove: null, header };
}

/** A native list that is the whole screen carries its notices inside its scrolling header, below the page title. */
export function useNoticesInListHeader(): boolean {
  const isEmbedded = useIsEmbeddedScreen();
  return useContext(ScreenStateFrameContext) !== undefined && !isEmbedded;
}
