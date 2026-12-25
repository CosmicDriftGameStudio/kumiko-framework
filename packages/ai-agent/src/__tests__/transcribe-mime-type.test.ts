import { expect, test } from "bun:test";
import { audioMimeTypeSchema } from "../transcribe.ts";

test.each(["audio/webm", "audio/webm;codecs=opus", 'audio/mp4; codecs="mp4a.40.2"'])(
  "accepts %s",
  (mimeType) => {
    expect(audioMimeTypeSchema.safeParse(mimeType).success).toBe(true);
  },
);

test.each([
  ["a line break", "audio/webm\r\nx-injected: 1"],
  ["an unknown base type", "text/html"],
])("rejects %s", (_label, mimeType) => {
  expect(audioMimeTypeSchema.safeParse(mimeType).success).toBe(false);
});

// Without the length bound in front of the pattern this input keeps the pattern busy for many seconds.
test("rejects an overlong run of spaces without running the pattern on it", () => {
  const hostile = `audio/webm;a=${" ".repeat(200_000)}!`;
  expect(audioMimeTypeSchema.safeParse(hostile).success).toBe(false);
});
