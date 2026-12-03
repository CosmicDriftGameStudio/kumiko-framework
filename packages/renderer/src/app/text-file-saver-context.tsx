import { createContext, type ReactNode, useContext } from "react";

export type TextFileSaver = (fileName: string, text: string) => void;

const TextFileSaverContext = createContext<TextFileSaver | undefined>(undefined);

/** Hands the platform's "save this text as a file" capability to platform-neutral screens.
 *  `createKumikoApp` mounts the browser download; hosts without one (native) mount nothing,
 *  and actions that need a file download stay hidden. */
export function TextFileSaverProvider({
  saver,
  children,
}: {
  readonly saver: TextFileSaver;
  readonly children: ReactNode;
}): ReactNode {
  return <TextFileSaverContext.Provider value={saver}>{children}</TextFileSaverContext.Provider>;
}

export function useTextFileSaver(): TextFileSaver | undefined {
  return useContext(TextFileSaverContext);
}
