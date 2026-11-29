import { fileURLToPath } from "node:url";
import type { VideoDefinition } from "./define-video";
import { runVideos } from "./run-videos";
import { shortAssetsDirOf } from "./short-assets";
import { defineShort, SHORT_LOCALES, type ShortDefinition } from "./short-definition";

const KUMIKO_WORDMARK_PATH = fileURLToPath(new URL("./kumiko-wordmark.svg", import.meta.url));

export function defineShorts(
  shorts: readonly ShortDefinition[],
  shortsDir: string,
): Readonly<Record<string, VideoDefinition>> {
  const assetsDir = shortAssetsDirOf(shortsDir);
  return Object.fromEntries(shorts.map((short) => [short.id, defineShort(short, assetsDir)]));
}

// Registrar for the shorts spec: call at module top, do NOT await. One folder per short under shortsDir.
export function runShorts(shorts: readonly ShortDefinition[], shortsDir: string): void {
  runVideos({
    videos: defineShorts(shorts, shortsDir),
    videosDir: shortsDir,
    locales: SHORT_LOCALES,
    aiNotice: { de: "KI-Stimme", en: "AI voice" },
    brandLogo: KUMIKO_WORDMARK_PATH,
  });
}
