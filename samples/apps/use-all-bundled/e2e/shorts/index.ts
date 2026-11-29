// @runtime test
import type { ShortDefinition } from "@cosmicdrift/kumiko-testing/video";
import forget from "./forget/short.ts";
import fourEyes from "./four-eyes/short.ts";

// A new short is a folder with short.ts and text.{de,en}.yaml plus one entry here.
export const SHORT_LIST: readonly ShortDefinition[] = [fourEyes, forget];
