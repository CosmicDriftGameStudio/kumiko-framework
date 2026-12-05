import { describe, expect, spyOn, test } from "bun:test";
import { mergeContentEditors } from "../../../app/app-boot.ts";
import type { ContentEditorComponent } from "../../../index.ts";
import type { ClientFeatureDefinition } from "../client-plugin.tsx";

const editor = (): ContentEditorComponent => (() => null) as ContentEditorComponent;

describe("mergeContentEditors", () => {
  test("merges contentEditors from multiple clientFeatures", () => {
    const plainEditor = editor();
    const documentEditor = editor();
    const features: ClientFeatureDefinition[] = [
      { name: "a", contentEditors: { plain: plainEditor } },
      { name: "b", contentEditors: { document: documentEditor } },
    ];

    const merged = mergeContentEditors(features);
    expect(merged["plain"]).toBe(plainEditor);
    expect(merged["document"]).toBe(documentEditor);
  });

  test("key collision → warns + last-wins applies", () => {
    const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
    const first = editor();
    const second = editor();
    const features: ClientFeatureDefinition[] = [
      { name: "first", contentEditors: { plain: first } },
      { name: "second", contentEditors: { plain: second } },
    ];

    const merged = mergeContentEditors(features);
    expect(merged["plain"]).toBe(second);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('contentEditor "plain" defined by multiple clientFeatures'),
    );

    warnSpy.mockRestore();
  });

  test("clientFeatures without contentEditors are skipped", () => {
    const features: ClientFeatureDefinition[] = [{ name: "a" }];
    expect(mergeContentEditors(features)).toEqual({});
  });
});
