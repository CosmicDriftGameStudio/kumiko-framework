import { createContext } from "react";

/** Same wording apart from case and surrounding space. */
export function isSameName(a: string, b: string): boolean {
  return a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
}

/** Set by NativeForm: names the screen already shows (its title, a sheet's main action), so a heading repeating one is left out. */
export const ShownNamesContext = createContext<readonly string[]>([]);
