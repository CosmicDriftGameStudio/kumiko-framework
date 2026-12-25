// @runtime client

import type { ChatMessage, ContentBlock } from "@cosmicdrift/kumiko-ai-foundation";
import * as z from "zod";

/** Contract with AGENT_IMAGES_RESULT_KEY from kumiko-bundled-features/renderer-puppeteer-client. Duplicated so this client module does not load the renderer feature. */
export const TOOL_RESULT_IMAGES_KEY = "agentImages";

// The limits below apply to one image set, that is the images of one tool result. The newest set of each
// tool stays in the request, and MAX_TOOL_IMAGE_SETS bounds the sets across all tools, so a request
// carries at most two sets (16 images) however many tools return images.
export const MAX_IMAGES_PER_TOOL_SET = 8;
export const MAX_TOOL_IMAGE_SETS = 2;
export const MAX_IMAGE_SET_BASE64_CHARS = 8 * 1024 * 1024;
/** Anthropic rejects larger images, which would fail the whole turn. */
export const MAX_TOOL_IMAGE_BASE64_CHARS = 5 * 1024 * 1024;

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

const IMAGE_MIME_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;

// Anthropic rejects an image whose bytes do not match the declared type, which would fail the whole turn.
const IMAGE_SIGNATURES: Readonly<
  Record<(typeof IMAGE_MIME_TYPES)[number], (head: string) => boolean>
> = {
  "image/png": (head) => head.startsWith("\x89PNG\r\n\x1a\n"),
  "image/jpeg": (head) => head.startsWith("\xff\xd8\xff"),
  "image/gif": (head) => head.startsWith("GIF8"),
  "image/webp": (head) => head.startsWith("RIFF") && head.slice(8, 12) === "WEBP",
};

const toolImageSchema = z
  .object({
    mimeType: z.enum(IMAGE_MIME_TYPES),
    data: z.string().min(1).regex(BASE64),
  })
  .refine(
    (image) =>
      image.data.length % 4 === 0 &&
      IMAGE_SIGNATURES[image.mimeType](
        Buffer.from(image.data.slice(0, 16), "base64").toString("latin1"),
      ),
  );

type ImageBlock = Extract<ContentBlock, { type: "image" }>;

export type ToolImagesNote = {
  readonly count: number;
  readonly unsupportedFormat: number;
  readonly sizeLimit: number;
};

export type ToolImagesSplit = {
  /** The result without the image key; this is what the turn stores and the tool_result shows. */
  readonly data: unknown;
  readonly images: readonly ImageBlock[];
  readonly note: ToolImagesNote;
};

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type ImageSetSelection = {
  readonly images: readonly ImageBlock[];
  /** Per entry of the input: whether it made it into the set. */
  readonly shown: readonly boolean[];
  readonly unsupportedFormat: number;
  readonly sizeLimit: number;
};

function selectImageSet(entries: readonly unknown[]): ImageSetSelection {
  const images: ImageBlock[] = [];
  const shown: boolean[] = [];
  let unsupportedFormat = 0;
  let sizeLimit = 0;
  let totalChars = 0;
  let budgetSpent = false;
  for (const entry of entries) {
    const parsed = toolImageSchema.safeParse(entry);
    if (!parsed.success) {
      unsupportedFormat += 1;
      shown.push(false);
    } else if (parsed.data.data.length > MAX_TOOL_IMAGE_BASE64_CHARS) {
      sizeLimit += 1;
      shown.push(false);
    } else if (
      budgetSpent ||
      images.length >= MAX_IMAGES_PER_TOOL_SET ||
      totalChars + parsed.data.data.length > MAX_IMAGE_SET_BASE64_CHARS
    ) {
      budgetSpent = true;
      sizeLimit += 1;
      shown.push(false);
    } else {
      totalChars += parsed.data.data.length;
      images.push({ type: "image", ...parsed.data });
      shown.push(true);
    }
  }
  return { images, shown, unsupportedFormat, sizeLimit };
}

/** For a tool that reports which of its images the model will get: the same rule splitToolImages applies. */
export function shownToolImageFlags(entries: readonly unknown[]): readonly boolean[] {
  return selectImageSet(entries).shown;
}

/** Undefined when the result has no image key; otherwise the key is always removed, invalid entries count as left out. */
export function splitToolImages(data: unknown): ToolImagesSplit | undefined {
  if (!isPlainRecord(data) || !(TOOL_RESULT_IMAGES_KEY in data)) return undefined;
  const { [TOOL_RESULT_IMAGES_KEY]: raw, ...rest } = data;
  const selected = selectImageSet(Array.isArray(raw) ? raw : [raw]);
  return {
    data: rest,
    images: selected.images,
    note: {
      count: selected.images.length,
      unsupportedFormat: selected.unsupportedFormat,
      sizeLimit: selected.sizeLimit,
    },
  };
}

function leftOutText(note: ToolImagesNote): string {
  const parts = [
    ...(note.unsupportedFormat > 0 ? [`${note.unsupportedFormat} unsupported format`] : []),
    ...(note.sizeLimit > 0 ? [`${note.sizeLimit} size limit`] : []),
  ];
  return parts.length === 0 ? "" : ` (left out: ${parts.join(", ")})`;
}

export function toolImagesHint(note: ToolImagesNote): string {
  if (note.count === 0) return `No page images could be shown for this call${leftOutText(note)}.`;
  return `${note.count} page images were rendered for this call${leftOutText(note)}; they follow the tool results in this round only and are not kept afterwards.`;
}

function imagesHeader(toolName: string, set: number): string {
  return `Page images from tool "${toolName}" (image set ${set})`;
}

/** Where a tool's newest image set sits, so the next set of the same tool can replace exactly those blocks. */
export type LastImageSet = {
  readonly set: number;
  readonly toolName: string;
  readonly messageIndex: number;
  readonly blockStart: number;
  readonly imageCount: number;
};

/** One set per tool stays visible, so a pair like original pages and a preview from two tools can be compared; `setCount` keeps the numbers unique across removals. */
export type ToolImageTracker = { readonly byTool: Map<string, LastImageSet>; setCount: number };

export function createToolImageTracker(): ToolImageTracker {
  return { byTool: new Map(), setCount: 0 };
}

function removeImageSet(
  messages: ChatMessage[],
  tracker: ToolImageTracker,
  removed: LastImageSet,
): void {
  tracker.byTool.delete(removed.toolName);
  const message = messages[removed.messageIndex];
  if (message === undefined || message.role !== "user" || typeof message.content === "string") {
    return;
  }
  const blocks = [...message.content];
  blocks.splice(removed.blockStart, 1 + removed.imageCount, {
    type: "text",
    text: `${imagesHeader(removed.toolName, removed.set)} removed.`,
  });
  messages[removed.messageIndex] = { role: "user", content: blocks };
  // The header plus the images collapsed into one line, so later blocks of the same message moved up.
  for (const [toolName, other] of tracker.byTool) {
    if (other.messageIndex === removed.messageIndex && other.blockStart > removed.blockStart) {
      tracker.byTool.set(toolName, { ...other, blockStart: other.blockStart - removed.imageCount });
    }
  }
}

/** Adds the images to the user message that carries the call's tool_result (text line first, then the images) and replaces the previous image set of the same tool with a text line. */
export function attachToolImages(
  messages: ChatMessage[],
  tracker: ToolImageTracker,
  toolName: string,
  images: readonly ImageBlock[],
): void {
  const previous = tracker.byTool.get(toolName);
  if (previous !== undefined) removeImageSet(messages, tracker, previous);
  while (tracker.byTool.size >= MAX_TOOL_IMAGE_SETS) {
    const [first, ...rest] = tracker.byTool.values();
    if (first === undefined) break;
    removeImageSet(
      messages,
      tracker,
      rest.reduce((oldest, candidate) => (candidate.set < oldest.set ? candidate : oldest), first),
    );
  }
  const messageIndex = messages.length - 1;
  const message = messages[messageIndex];
  if (message?.role !== "user" || typeof message.content === "string") {
    throw new Error("attachToolImages expects the tool_result user message last");
  }
  tracker.setCount += 1;
  const set = tracker.setCount;
  messages[messageIndex] = {
    role: "user",
    content: [
      ...message.content,
      { type: "text", text: `${imagesHeader(toolName, set)}:` },
      ...images,
    ],
  };
  tracker.byTool.set(toolName, {
    set,
    toolName,
    messageIndex,
    blockStart: message.content.length,
    imageCount: images.length,
  });
}
