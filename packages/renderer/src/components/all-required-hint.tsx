import { createContext, type ReactNode, useContext } from "react";
import { type TextProps, usePrimitives } from "../primitives.tsx";
import { HideRequiredMarkerContext } from "../required-marker-context.ts";

export const ALL_REQUIRED_HINT_TEST_ID = "render-edit-all-required-hint";

// A system form does not announce that every row is required; the rows say it when empty.
export const AllRequiredHintHiddenContext = createContext(false);

export function AllRequiredHint({ children }: Pick<TextProps, "children">): ReactNode {
  const hidden = useContext(AllRequiredHintHiddenContext);
  const { Text } = usePrimitives();
  if (hidden) return null;
  return (
    <Text variant="muted" testId={ALL_REQUIRED_HINT_TEST_ID}>
      {children}
    </Text>
  );
}

// Where the hint is not shown, the fields keep their own required marks; otherwise nothing would say so.
export function RequiredMarkerScope({
  hintShown,
  markerHidden,
  children,
}: {
  readonly hintShown: boolean;
  readonly markerHidden: boolean;
  readonly children: ReactNode;
}): ReactNode {
  const hintHidden = useContext(AllRequiredHintHiddenContext);
  return (
    <HideRequiredMarkerContext value={markerHidden || (hintShown && !hintHidden)}>
      {children}
    </HideRequiredMarkerContext>
  );
}
