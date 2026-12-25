export type DocumentPipRequest = { readonly width: number; readonly height: number };

export type DocumentPipApi = {
  readonly requestWindow: (request: DocumentPipRequest) => Promise<Window>;
};

function isWindowLike(value: unknown): value is Window {
  return typeof value === "object" && value !== null && "document" in value;
}

/** Document Picture-in-Picture is Chromium-only and untyped in lib.dom; this is the single boundary check. */
export function documentPipApiOf(target: object): DocumentPipApi | null {
  if (!("documentPictureInPicture" in target)) return null;
  const api = target.documentPictureInPicture;
  if (typeof api !== "object" || api === null) return null;
  if (!("requestWindow" in api) || typeof api.requestWindow !== "function") return null;
  const requestWindow = api.requestWindow;
  return {
    requestWindow: async (request) => {
      const opened: unknown = await Reflect.apply(requestWindow, api, [request]);
      if (!isWindowLike(opened)) throw new Error("documentPictureInPicture returned no window");
      return opened;
    },
  };
}

function copyAttributes(from: Element, to: Element): void {
  for (const attribute of Array.from(from.attributes)) {
    to.setAttribute(attribute.name, attribute.value);
  }
}

/** Theme lives in stylesheets plus class/data-* on <html> and <body>; the PiP document starts empty. */
export function copyDocumentAppearance(from: Document, to: Document): void {
  for (const node of Array.from(from.querySelectorAll('link[rel="stylesheet"], style'))) {
    to.head.appendChild(node.cloneNode(true));
  }
  copyAttributes(from.documentElement, to.documentElement);
  copyAttributes(from.body, to.body);
}
