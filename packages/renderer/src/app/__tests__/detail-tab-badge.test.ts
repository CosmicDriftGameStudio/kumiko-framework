import { describe, expect, test } from "bun:test";
import { buildDetailTabItems } from "../projection-detail-header-model.ts";

const translate = (key: string): string => `t(${key})`;

describe("buildDetailTabItems tabBadge", () => {
  test("a tab carries the translated badge of its first section that sets one", () => {
    const items = buildDetailTabItems(
      [
        { id: "overview", title: "Overview", fields: ["a"] },
        { id: "overview", title: "More", fields: ["b"], tabBadge: "tabs.new" },
        { id: "history", title: "History", fields: ["c"] },
      ],
      {},
      translate,
    );
    expect(items.find((item) => item.id === "overview")?.badge).toBe("t(tabs.new)");
    expect(items.find((item) => item.id === "history")?.badge).toBeUndefined();
  });

  test("the badge sits beside the count, not instead of it", () => {
    const [item] = buildDetailTabItems(
      [{ id: "tasks", title: "Tasks", fields: ["a"], countField: "open", tabBadge: "tabs.new" }],
      { open: 3 },
      translate,
    );
    expect(item?.count).toBe(3);
    expect(item?.badge).toBe("t(tabs.new)");
  });
});
