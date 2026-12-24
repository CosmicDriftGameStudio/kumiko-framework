import { expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import { defaultPrimitives } from "../index.tsx";

const { Link } = defaultPrimitives;
const scriptScheme = "javascript";

test("renders an anchor with the variant class and forwards data-* attributes", () => {
  render(
    <Link href="/settings" testId="link" dataAttributes={{ "data-path": "some-file.tsx" }}>
      Settings
    </Link>,
  );
  const link = screen.getByTestId("link");
  expect(link.tagName).toBe("A");
  expect(link.getAttribute("href")).toBe("/settings");
  expect(link.className).toContain("text-primary");
  expect(link.getAttribute("data-path")).toBe("some-file.tsx");
});

test.each([
  "/api/files/1",
  "data:image/png;base64,AAAA",
  "blob:http://localhost/abc",
  "data:text/calendar,BEGIN%3AVCALENDAR",
  "data:text/calendar;charset=utf-8,BEGIN%3AVCALENDAR",
])("a download link keeps the href %s", (href) => {
  render(
    <Link download="report.pdf" href={href} testId="link">
      Save
    </Link>,
  );
  const link = screen.getByTestId("link");
  expect(link.getAttribute("href")).toBe(href);
  expect(link.getAttribute("download")).toBe("report.pdf");
});

test.each([
  "data:text/html,<p>x</p>",
  "data:text/calendar-x,BEGIN",
  "data:text/calendarx;charset=utf-8,BEGIN",
  "data:text/calendar+html,BEGIN",
  `${scriptScheme}:alert(1)`,
])("a download link blocks the href %s", (href) => {
  render(
    <Link download="event.ics" href={href} testId="link">
      Save
    </Link>,
  );
  expect(screen.getByTestId("link").getAttribute("href")).toBe("#");
});

test("without download a data:image href stays blocked", () => {
  render(
    <Link href="data:image/png;base64,AAAA" testId="link">
      Open
    </Link>,
  );
  expect(screen.getByTestId("link").getAttribute("href")).toBe("#");
});
