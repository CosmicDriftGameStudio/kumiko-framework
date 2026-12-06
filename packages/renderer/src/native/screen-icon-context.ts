import { createContext } from "react";

/** Set by the shell around a screen: the icon key of the menu entry that leads to it. */
export const ScreenIconContext = createContext<string | undefined>(undefined);
