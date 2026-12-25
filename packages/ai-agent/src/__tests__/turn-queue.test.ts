import { describe, expect, test } from "bun:test";
import { createTurnQueue } from "../turn-queue.ts";

async function collect<T>(source: AsyncIterable<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const item of source) items.push(item);
  return items;
}

describe("createTurnQueue", () => {
  test("yields pushed items in order, including ones pushed while the consumer waits", async () => {
    const queue = createTurnQueue<number>();
    queue.push(1);
    const consumed = collect(queue.drain());
    await Promise.resolve();
    queue.push(2);
    queue.push(3);
    queue.close();
    expect(await consumed).toEqual([1, 2, 3]);
  });

  test("a failure surfaces after the items pushed before it", async () => {
    const queue = createTurnQueue<number>();
    queue.push(1);
    queue.fail(new Error("boom"));
    const seen: number[] = [];
    const run = async () => {
      for await (const item of queue.drain()) seen.push(item);
    };
    await expect(run()).rejects.toThrow("boom");
    expect(seen).toEqual([1]);
  });

  test("a consumer that stops early aborts the signal and later pushes are dropped", async () => {
    const queue = createTurnQueue<number>();
    queue.push(1);
    for await (const _item of queue.drain()) break;
    expect(queue.signal.aborted).toBe(true);
    queue.push(2);
    queue.close();
    expect(await collect(queue.drain())).toEqual([]);
  });
});
