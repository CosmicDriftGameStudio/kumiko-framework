import font from "./font.woff2" with { type: "file" };
import notes from "./notes.txt" with { type: "text" };
import readme from "./readme.md" with { type: "text" };

export const lengths: number[] = [font.length, readme.length, notes.length];
