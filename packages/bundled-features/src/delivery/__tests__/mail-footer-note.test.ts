import { describe, expect, test } from "bun:test";
import { substituteFooterNote, withoutFooterKeys } from "../mail-footer-note.ts";

describe("footer of a substitute copy", () => {
  test("says whom the person covers, links the settings, offers no topic link", () => {
    const note = substituteFooterNote("en", "Anna Berger", "https://app.test/settings");
    expect(note.reason).toBe("You get this email because you are covering for Anna Berger.");
    expect(note.settings?.url).toBe("https://app.test/settings");
    expect(note.topicLink).toBeUndefined();
  });

  test("without a name it says someone", () => {
    expect(substituteFooterNote("en", "", undefined).reason).toBe(
      "You get this email because you are covering for someone.",
    );
  });

  test("a caller cannot set the substitute keys", () => {
    expect(
      withoutFooterKeys({ substituteSubjectPrefix: "x", substituteNames: "y", keep: 1 }),
    ).toEqual({ keep: 1 });
  });
});
