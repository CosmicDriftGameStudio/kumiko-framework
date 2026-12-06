import { createContext } from "react";

/** Set by the shell around a screen: the title its header already shows. */
export const ScreenTitleContext = createContext<string | undefined>(undefined);
