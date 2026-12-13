import type { FieldDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ImageFieldDef, ImagesFieldDef } from "@cosmicdrift/kumiko-types/fields";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { ListColumnFileDisplay, ListColumnViewModel } from "./types.ts";

function firstVariantKey(fieldDef: ImageFieldDef | ImagesFieldDef): string | undefined {
  return Object.keys(fieldDef.variants ?? {})[0];
}

function fromFormatSpec(spec: unknown): ListColumnFileDisplay | undefined {
  const format = propertyOf(spec, "format");
  if (format === "file") {
    return propertyOf(spec, "viewInDrawer") === true
      ? { kind: "file", viewInDrawer: true }
      : { kind: "file" };
  }
  if (format !== "image") return undefined;
  const variant = propertyOf(spec, "variant");
  return typeof variant === "string" ? { kind: "image", variant } : { kind: "image" };
}

function fromFieldType(fieldDef: FieldDefinition): ListColumnFileDisplay | undefined {
  if (fieldDef.type === "file" || fieldDef.type === "files") return { kind: "file" };
  if (fieldDef.type !== "image" && fieldDef.type !== "images") return undefined;
  const variant = firstVariantKey(fieldDef);
  return variant === undefined ? { kind: "image" } : { kind: "image", variant };
}

// An explicit `{ format: "image" | "file" }` renderer wins over the field type.
export function deriveListFileDisplay(
  fieldDef: FieldDefinition,
  renderer: ListColumnViewModel["renderer"],
): ListColumnFileDisplay | undefined {
  return fromFormatSpec(renderer) ?? fromFieldType(fieldDef);
}

/**
 * What the native app draws for a file or image: the direct format spec, else the `native` branch
 * of a renderer whose React component draws the file on the web. The web derivation ignores that
 * branch, so its component stays in charge there.
 */
export function deriveNativeFileDisplay(renderer: unknown): ListColumnFileDisplay | undefined {
  return fromFormatSpec(renderer) ?? fromFormatSpec(propertyOf(renderer, "native"));
}
