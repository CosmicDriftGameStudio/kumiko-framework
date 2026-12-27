import { expect, test } from "bun:test";
import { allPages, MAX_PAGE_SIZE, type PageRequest } from "../index.ts";

test("allPages follows the cursor to the last page", async () => {
  const asked: PageRequest[] = [];
  const read = async (request: PageRequest) => {
    asked.push(request);
    return request.cursor ? { rows: [3], nextCursor: null } : { rows: [1, 2], nextCursor: "next" };
  };

  expect(await allPages(read, (page) => page.rows)).toEqual([1, 2, 3]);
  expect(asked).toEqual([{ limit: MAX_PAGE_SIZE }, { limit: MAX_PAGE_SIZE, cursor: "next" }]);
});
