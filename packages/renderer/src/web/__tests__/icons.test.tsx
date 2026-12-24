import { expect, test } from "bun:test";
import { Icon } from "../icons.tsx";
import { render } from "./test-utils.tsx";

test.each([
  "trash",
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
] as const)("%s resolves to an svg that screen readers skip", (name) => {
  const { container } = render(<Icon name={name} />);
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
