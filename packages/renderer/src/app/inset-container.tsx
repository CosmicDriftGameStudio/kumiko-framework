import { type ComponentType, type ReactNode, useContext } from "react";
import { InsideScreenFormColumnContext } from "../inside-screen-form-column-context.ts";
import type { FillContainerProps } from "../primitives.tsx";

const RECORD_INSET = "px-6 max-sm:px-4";

/** Insets like the metric tiles, unless the screen-form column around it already does. */
export function InsetContainer({
  FillContainer,
  className,
  children,
}: {
  readonly FillContainer: ComponentType<FillContainerProps>;
  readonly className?: string;
  readonly children: ReactNode;
}): ReactNode {
  const insideScreenFormColumn = useContext(InsideScreenFormColumnContext);
  return (
    <FillContainer
      className={[insideScreenFormColumn ? "" : RECORD_INSET, className].join(" ").trim()}
    >
      {children}
    </FillContainer>
  );
}
