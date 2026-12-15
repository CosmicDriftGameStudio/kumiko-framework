import { createContext, type ReactNode, useContext, useMemo } from "react";

export type TextFileSaver = (fileName: string, text: string) => void;
/** Saves text of any MIME type (an actionForm result download). */
export type MimeFileSaver = (fileName: string, mimeType: string, text: string) => void;
export type UrlDownloader = (fileName: string, url: string) => void;

type FileSavers = {
  readonly saveText: TextFileSaver;
  readonly downloadUrl: UrlDownloader | undefined;
  readonly saveMime: MimeFileSaver | undefined;
};

const FileSaversContext = createContext<FileSavers | undefined>(undefined);

/** Hands the platform's "save this text as a file" and "download this url" capabilities to
 *  platform-neutral screens. `createKumikoApp` mounts the browser versions; hosts without
 *  them (native) mount nothing, and actions that need a file download stay hidden. */
export function TextFileSaverProvider({
  saver,
  urlDownloader,
  mimeSaver,
  children,
}: {
  readonly saver: TextFileSaver;
  readonly urlDownloader?: UrlDownloader;
  readonly mimeSaver?: MimeFileSaver;
  readonly children: ReactNode;
}): ReactNode {
  const value = useMemo(
    () => ({ saveText: saver, downloadUrl: urlDownloader, saveMime: mimeSaver }),
    [saver, urlDownloader, mimeSaver],
  );
  return <FileSaversContext.Provider value={value}>{children}</FileSaversContext.Provider>;
}

export function useTextFileSaver(): TextFileSaver | undefined {
  return useContext(FileSaversContext)?.saveText;
}

export function useUrlDownloader(): UrlDownloader | undefined {
  return useContext(FileSaversContext)?.downloadUrl;
}

export function useMimeFileSaver(): MimeFileSaver | undefined {
  return useContext(FileSaversContext)?.saveMime;
}
