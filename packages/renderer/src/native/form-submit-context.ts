import { createContext } from "react";

/** Set by NativeForm: a submit button inside it calls this after its own onClick. */
export const FormSubmitContext = createContext<(() => void) | undefined>(undefined);
