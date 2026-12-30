import { describe, expect, test } from "bun:test";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { appFeature, snippetsFeature } from "../feature";

const SAVE = "template-resolver:write:snippets-set";
const LIST = "template-resolver:query:snippets-list";

const stack = setupTestStackForSuite(() => ({ features: [appFeature, snippetsFeature] }));
const editor = createTestUser({ roles: ["Editor"] });
const reply = { slug: "thanks", locale: "en", title: "Thanks", content: "<p>Thank you!</p>" };

describe("content collection", () => {
  test("an editor saves an entry and finds it in the list", async () => {
    await stack.http.writeOk(SAVE, reply, editor);
    const { blocks } = await stack.http.queryOk<{ blocks: { title: string }[] }>(
      LIST,
      {},
      editor,
    );
    expect(blocks.map((block) => block.title)).toEqual(["Thanks"]);
  });

  test("other roles can neither read nor write", async () => {
    const user = createTestUser({ roles: ["User"] });
    const read = await stack.http.queryErr(LIST, {}, user);
    const write = await stack.http.writeErr(SAVE, reply, user);
    expect([read.code, write.code]).toEqual(["access_denied", "access_denied"]);
  });
});
