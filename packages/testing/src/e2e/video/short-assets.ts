import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { egress } from "@cosmicdrift/kumiko-framework/http";
import {
  SHORT_BENEFIT_PANEL_ASSET,
  SHORT_MUSIC_ASSET,
  shortProblemPanelAsset,
} from "./short-definition";

// Panels and music stay out of git (repo size); they live in the public media bucket.
export const SHORT_ASSET_BASE_URL =
  "https://nbg1.your-objectstorage.com/kumiko-media/videos/shorts/assets";

const fetchPublicAsset = egress({ kind: "external" });

export const shortAssetsDirOf = (shortsDir: string): string => join(shortsDir, ".cache", "assets");

// Existing files are kept, so a locally placed panel wins over the bucket.
export async function downloadShortAssets(
  shortsDir: string,
  shortIds: readonly string[],
): Promise<void> {
  const assets = [
    SHORT_MUSIC_ASSET,
    SHORT_BENEFIT_PANEL_ASSET,
    ...shortIds.map(shortProblemPanelAsset),
  ];
  for (const asset of assets) {
    const target = join(shortAssetsDirOf(shortsDir), asset);
    if (existsSync(target)) continue;
    const response = await fetchPublicAsset(`${SHORT_ASSET_BASE_URL}/${asset}`);
    if (!response.ok) throw new Error(`short asset ${asset}: HTTP ${response.status}`);
    // A crash mid-download must not leave a truncated file that the existence check keeps forever.
    const partial = `${target}.part`;
    await Bun.write(partial, response);
    renameSync(partial, target);
  }
}

// Shorts burn their caption strip into the bottom of the frame; subtitles move to the top so the
// web player does not draw them over it.
export function moveShortSubtitlesToTop(shortsDir: string): void {
  for (const entry of readdirSync(shortsDir, { withFileTypes: true })) {
    const outDir = join(shortsDir, entry.name, "out");
    if (!entry.isDirectory() || !existsSync(outDir)) continue;
    for (const file of readdirSync(outDir).filter((name) => name.endsWith(".vtt"))) {
      const path = join(outDir, file);
      const moved = readFileSync(path, "utf8").replace(
        /^(\d[\d:.]* --> \d[\d:.]*)[ \t]*$/gm,
        "$1 line:1 position:3% align:start size:68%",
      );
      writeFileSync(path, moved);
    }
  }
}
