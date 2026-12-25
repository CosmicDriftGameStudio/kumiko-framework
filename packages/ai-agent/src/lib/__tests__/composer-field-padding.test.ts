import { describe, expect, test } from "bun:test";
import { type ComposerFieldActionFlags, fieldEndPaddingClass } from "../composer-field-padding.ts";

function flags(overrides: {
  upload?: boolean;
  camera?: boolean;
  handsFree?: boolean;
  voice?: boolean;
  noPolicy?: boolean;
}): ComposerFieldActionFlags {
  return {
    uploads: {
      policy: overrides.noPolicy === true ? null : { enabled: overrides.upload ?? false },
    },
    panels: { cameraAvailable: overrides.camera ?? false },
    handsFreeMode: { handsFreeAvailable: overrides.handsFree ?? false },
    dictation: { voiceAvailable: overrides.voice ?? false },
  };
}

describe("fieldEndPaddingClass", () => {
  test("only the send button leaves one icon of padding", () => {
    expect(fieldEndPaddingClass(flags({}))).toBe("[&_textarea]:pr-12");
  });

  test("a missing upload policy counts like a disabled one", () => {
    expect(fieldEndPaddingClass(flags({ noPolicy: true }))).toBe("[&_textarea]:pr-12");
  });

  test("each available action widens the padding by one icon", () => {
    expect(fieldEndPaddingClass(flags({ voice: true }))).toBe("[&_textarea]:pr-20");
    expect(fieldEndPaddingClass(flags({ voice: true, upload: true }))).toBe("[&_textarea]:pr-28");
  });

  test("all actions available use the widest class", () => {
    expect(
      fieldEndPaddingClass(flags({ upload: true, camera: true, handsFree: true, voice: true })),
    ).toBe("[&_textarea]:pr-44");
  });
});
