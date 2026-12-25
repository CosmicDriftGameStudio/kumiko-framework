import type { ReactNode } from "react";
import type { DataAttributes } from "./primitives.tsx";

/** Navigation link. `variant="button"` applies button styling to a semantic
 *  anchor (for example, “Zum Login" after reset success); `muted` makes it a
 *  subtle secondary link. Internal SPA navigation uses the browser default;
 *  history integration belongs to the navigation layer, not this primitive. */
export type LinkProps = {
  readonly href: string;
  readonly variant?: "default" | "button" | "muted";
  /** `_blank` makes the web impl set `rel="noopener noreferrer"` unless
   *  `rel` is set explicitly. */
  readonly target?: "_blank" | "_self" | "_parent" | "_top";
  readonly rel?: string;
  /** Saves the target as a file under this name instead of navigating (empty =
   *  name chosen by the browser) and then also allows `blob:` and
   *  `data:image/` hrefs. */
  readonly download?: string;
  /** Plain left-click handler (SPA navigation); `href` stays set for
   *  modifier/middle clicks, which the browser handles itself. */
  readonly onPress?: () => void;
  /** Called when the link is followed; unlike `onPress` the target still opens. `copied` tells
   *  whether `copyOnFollow` reached the clipboard. */
  readonly onFollow?: (copied: boolean) => void;
  /** Text put on the clipboard while following the link. */
  readonly copyOnFollow?: string;
  /** The target is a file of this app: native shows it in the system viewer under this name
   *  instead of navigating. Web follows `href`. */
  readonly opensFile?: { readonly name: string; readonly mimeType: string };
  /** Layout extras (self-center, text-xs), merged via cn(). */
  readonly className?: string;
  readonly children: ReactNode;
  readonly testId?: string;
  readonly dataAttributes?: DataAttributes;
};
