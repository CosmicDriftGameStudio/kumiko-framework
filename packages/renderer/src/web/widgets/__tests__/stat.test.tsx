// Metric tiles: StatCard, MiniStat and StatStripCell.
import { describe, expect, test } from "bun:test";
import { render, screen } from "../../__tests__/test-utils.tsx";
import { MiniStat, StatCard, StatStripCell } from "../stat.tsx";

describe("StatCard", () => {
  test("renders label, value, delta, and sub-row", () => {
    render(
      <StatCard
        label="Restschuld"
        value="123.456 €"
        sub="nach 10 Jahren"
        delta={{ value: "2,1 %", direction: "down" }}
      />,
    );
    screen.getByText("Restschuld");
    screen.getByText("123.456 €");
    screen.getByText(/2,1 %/);
    screen.getByText("nach 10 Jahren");
  });

  test("long labels wrap to two lines and the delta badge keeps its size", () => {
    render(
      <StatCard
        label="A very long metric label"
        value="1"
        delta={{ value: "2,1 %", direction: "up" }}
      />,
    );
    const label = screen.getByText("A very long metric label");
    expect(label.className).toContain("line-clamp-2");
    expect(label.className).not.toContain("truncate");
    expect(label.getAttribute("title")).toBe("A very long metric label");
    expect(screen.getByText(/2,1 %/).closest("span")?.className).toContain("shrink-0");
  });

  test("header row wraps so the delta badge drops below a label that has no room", () => {
    render(
      <StatCard label="Restschuld heute" value="1" delta={{ value: "15 %", direction: "down" }} />,
    );
    const labelBox = screen.getByText("Restschuld heute").parentElement;
    expect(labelBox?.parentElement?.className).toContain("flex-wrap");
    expect(labelBox?.className).toContain("basis-[7rem]");
  });

  test("accentColor colors the icon chip inline", () => {
    const { container } = render(
      <StatCard
        icon={<svg aria-hidden="true" />}
        label="Zins"
        value="3,1 %"
        accentColor="#123456"
      />,
    );
    const chip = container.querySelector("span[style]");
    // happy-dom does not parse color-mix()-backgroundColor; color is sufficient evidence.
    expect(chip?.getAttribute("style") ?? "").toContain("#123456");
  });

  test("tone warn colors value and stripe with the status-warn token, not destructive", () => {
    const { container } = render(
      <StatCard label="Offen" value="3" tone="warn" testId="warn-card" />,
    );
    const html = container.innerHTML;
    expect(html).toContain("text-status-warn");
    expect(html).toContain("border-l-status-warn");
    expect(html).not.toContain("destructive");
  });

  test("a navigable tile pins the arrow to the corner, outside the label row", () => {
    render(<StatCard label="Outstanding since 01.12." value="312" navigable testId="tile" />);
    const arrow = document.querySelector("[data-kumiko-layout='stat-card-arrow']");
    expect(arrow?.getAttribute("class")).toContain("absolute");
    expect(
      screen.getByText("Outstanding since 01.12.").parentElement?.parentElement?.className,
    ).toContain("pr-5");
  });

  test("a plain tile has no arrow", () => {
    render(<StatCard label="Total" value="1" testId="tile" />);
    expect(document.querySelector("[data-kumiko-layout='stat-card-arrow']")).toBeNull();
  });
});

describe("MiniStat", () => {
  test("emphasize highlights the tile with a ring", () => {
    render(<MiniStat label="Rate" value="890 €" emphasize testId="mini" />);
    expect(screen.getByTestId("mini").className).toContain("ring-1");
  });

  test("MiniStat and the icon chip use the warn surface", () => {
    render(<MiniStat label="Rate" value="1" tone="warn" />);
    expect(screen.getByText("1").className).toContain("text-status-warn");
    const { container } = render(<StatCard label="Offen" value="3" tone="warn" icon={<span />} />);
    expect(container.innerHTML).toContain("bg-status-warn-surface");
  });
});

describe("StatStripCell", () => {
  test("renders the icon chip before the label, colored by accentColor", () => {
    render(
      <StatStripCell
        icon={<svg data-testid="strip-icon" aria-hidden="true" />}
        label="Restschuld"
        value="120.000 €"
        accentColor="#123456"
        testId="cell"
      />,
    );
    const chip = screen.getByTestId("strip-icon").parentElement;
    expect(chip?.getAttribute("style") ?? "").toContain("#123456");
    expect(chip?.nextElementSibling?.textContent).toBe("Restschuld");
  });

  test("without icon no chip renders", () => {
    const { container } = render(
      <StatStripCell label="Rate" value="890 €" accentColor="#123456" />,
    );
    expect(container.querySelector("span[style]")).toBeNull();
  });
});
