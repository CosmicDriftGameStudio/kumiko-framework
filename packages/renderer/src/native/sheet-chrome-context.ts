import { type ComponentType, createContext } from "react";
import type { SheetProps } from "./sheet.tsx";

/** The shell sets the system-header sheet here on iPhone; without it sheets draw their own header. */
export const SheetChromeContext = createContext<ComponentType<SheetProps> | undefined>(undefined);
