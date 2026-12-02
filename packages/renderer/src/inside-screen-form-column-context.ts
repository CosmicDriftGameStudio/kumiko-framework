import { createContext } from "react";

// The screen-form column already insets and spaces its children; a band in its
// header region must not add its own padding on top. DefaultCard resets this
// to false because a card body is a different inset surface.
export const InsideScreenFormColumnContext = createContext(false);
