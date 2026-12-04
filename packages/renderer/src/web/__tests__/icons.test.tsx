import { describe, expect, test } from "bun:test";
import { render } from "@testing-library/react";
import { Icon } from "../icons.tsx";

describe("Icon (public export)", () => {
  test("renders the resolved icon in the DOM", () => {
    const { container } = render(<Icon name="trash" />);
    expect(container.querySelector("svg")).not.toBeNull();
  });

  test.each([
    "camera",
    "headphones",
    "chevron-up",
    "inbox",
    "wrench",
    "target",
    "receipt",
    "film",
    "store",
    "play",
    "circle",
    "flag",
    "check",
    "users",
    "alert-triangle",
    "image",
    "calendar",
    "check-circle",
    "download",
    "copy",
    "external-link",
  ] as const)("%s resolves to an svg", (name) => {
    const { container } = render(<Icon name={name} />);
    expect(container.querySelector("svg")).not.toBeNull();
  });

  test("is marked decorative for screen readers", () => {
    const { container } = render(<Icon name="trash" />);
    expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });

  test("@ts-expect-error: name must be a registered NavIconKey, not any string", () => {
    const { container } = render(
      // @ts-expect-error — "not-a-real-icon" is not a NavIconKey
      <Icon name="not-a-real-icon" />,
    );
    expect(container.querySelector("svg")).toBeNull();
    expect(container.textContent).toBe("not-a-real-icon");
    expect(container.querySelector("span")?.getAttribute("aria-hidden")).toBe("true");
  });
});
