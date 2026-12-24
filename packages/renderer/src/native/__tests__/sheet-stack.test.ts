import { describe, expect, mock, test } from "bun:test";
import { createSheetStack, type SheetEntry } from "../sheet-stack.ts";

const settle = (): Promise<void> => Promise.resolve();

function entryOf(title: string, onClose: () => void = () => {}): SheetEntry {
  return { visible: true, title, onClose, children: null, insideSheet: false };
}

function setup() {
  const applied: (readonly string[])[] = [];
  const stack = createSheetStack((ids) => {
    applied.push(ids);
    return true;
  });
  return { stack, applied };
}

describe("a page over the page of a stack", () => {
  test("the uppermost page shows its sheets, until it leaves", () => {
    const [list, product, component] = [setup().stack, setup().stack, setup().stack];
    const onSheetClosed = (): void => {};
    expect(list.top().stack).toBe(list);
    const leaveProduct = list.coverWith({ stack: product, onSheetClosed });
    expect(list.top()).toEqual({ stack: product, onSheetClosed });
    const leaveComponent = product.coverWith({ stack: component });
    expect(list.top().stack).toBe(component);
    leaveComponent();
    expect(list.top().stack).toBe(product);
    leaveProduct();
    expect(list.top().stack).toBe(list);
  });
});

describe("createSheetStack", () => {
  test("sheets open in the order they were shown, one step per tick", async () => {
    const { stack, applied } = setup();
    stack.show("a", entryOf("A"));
    stack.show("b", entryOf("B"));
    await settle();
    expect(applied).toEqual([["a", "b"]]);
  });

  test("hiding a sheet takes the ones above it along and tells their callers", async () => {
    const { stack, applied } = setup();
    const closeA = mock(() => {});
    const closeB = mock(() => {});
    const closeC = mock(() => {});
    stack.show("a", entryOf("A", closeA));
    stack.show("b", entryOf("B", closeB));
    stack.show("c", entryOf("C", closeC));
    await settle();
    stack.hide("b");
    await settle();
    expect(applied.at(-1)).toEqual(["a"]);
    expect(closeA).not.toHaveBeenCalled();
    expect(closeB).not.toHaveBeenCalled();
    expect(closeC).toHaveBeenCalledTimes(1);
    expect(stack.get("c")?.title).toBe("C");
  });

  test("a sheet opened in the same tick stays above when the one below is hidden", async () => {
    const { stack, applied } = setup();
    const closeB = mock(() => {});
    stack.show("a", entryOf("A"));
    await settle();
    stack.show("b", entryOf("B", closeB));
    stack.hide("a");
    await settle();
    expect(applied).toEqual([["a"], ["b"]]);
    expect(closeB).not.toHaveBeenCalled();
  });

  test("hiding the lower of two sheets closes the upper one with it", async () => {
    const { stack, applied } = setup();
    const closeA = mock(() => {});
    const closeB = mock(() => {});
    stack.show("a", entryOf("A", closeA));
    stack.show("b", entryOf("B", closeB));
    await settle();
    stack.hide("a");
    await settle();
    expect(applied.at(-1)).toEqual([]);
    expect(closeB).toHaveBeenCalledTimes(1);
    expect(closeA).not.toHaveBeenCalled();
  });

  test("closing one sheet and opening another in one tick is a single step without the first", async () => {
    const { stack, applied } = setup();
    stack.show("picker", entryOf("Picker"));
    await settle();
    stack.hide("picker");
    stack.show("window", entryOf("Window"));
    await settle();
    expect(applied).toEqual([["picker"], ["window"]]);
  });

  test("new props do not touch the stack and reach only the sheet's own listeners", async () => {
    const { stack, applied } = setup();
    const own = mock(() => {});
    const other = mock(() => {});
    stack.show("a", entryOf("A"));
    stack.show("b", entryOf("B"));
    await settle();
    stack.subscribe("a", own);
    stack.subscribe("b", other);
    stack.update("a", entryOf("A2"));
    await settle();
    expect(applied).toHaveLength(1);
    expect(own).toHaveBeenCalledTimes(1);
    expect(other).not.toHaveBeenCalled();
    expect(stack.get("a")?.title).toBe("A2");
  });

  test("props stay readable after hide until released", async () => {
    const { stack } = setup();
    stack.show("a", entryOf("A"));
    await settle();
    stack.hide("a");
    await settle();
    expect(stack.get("a")?.title).toBe("A");
    stack.release("a");
    expect(stack.get("a")).toBeUndefined();
  });

  test("a late release of an earlier opening keeps the sheet that opened again", async () => {
    const { stack } = setup();
    stack.show("a", entryOf("A"));
    await settle();
    stack.hide("a");
    stack.show("a", entryOf("A again"));
    stack.release("a");
    expect(stack.get("a")?.title).toBe("A again");
  });

  test("a sheet the user pulled down reports onClose and is not applied again", async () => {
    const { stack, applied } = setup();
    const onClose = mock(() => {});
    stack.show("a", entryOf("A"));
    stack.show("b", entryOf("B", onClose));
    await settle();
    stack.routesRemovedOutside(["a"]);
    await settle();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(applied).toHaveLength(1);
    stack.routesRemovedOutside(["a"]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("closing by the caller is not reported", async () => {
    const { stack } = setup();
    const onClose = mock(() => {});
    stack.show("a", entryOf("A", onClose));
    await settle();
    stack.hide("a");
    stack.routesRemovedOutside([]);
    expect(onClose).not.toHaveBeenCalled();
  });

  test("hiding before the navigation is ready closes nothing and leaves no entry behind", async () => {
    let navigationReady = false;
    const taken: (readonly string[])[] = [];
    const stack = createSheetStack((ids) => {
      if (!navigationReady) return false;
      taken.push(ids);
      return true;
    });
    const closeB = mock(() => {});
    stack.show("a", entryOf("A"));
    stack.show("b", entryOf("B", closeB));
    await settle();
    stack.hide("a");
    await settle();
    expect(closeB).not.toHaveBeenCalled();
    expect(stack.get("a")).toBeUndefined();
    navigationReady = true;
    stack.applyPending();
    expect(taken).toEqual([["b"]]);
  });

  test("a sheet that has not reached the navigation yet is never reported", () => {
    const { stack } = setup();
    const onClose = mock(() => {});
    stack.show("a", entryOf("A", onClose));
    stack.routesRemovedOutside([]);
    expect(onClose).not.toHaveBeenCalled();
  });
});
