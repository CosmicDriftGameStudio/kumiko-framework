import { describe, expect, mock, test } from "bun:test";
import { fireEvent } from "@testing-library/react";
import { render, screen } from "../../__tests__/test-utils.tsx";
import { PlanCard, PlanGrid } from "../plan-card.tsx";

describe("PlanCard", () => {
  test("current renders the badge and the primary border, and no cta when none is passed", () => {
    render(<PlanCard title="Business" current testId="plan-card-business" />);
    screen.getByText("Current plan");
    expect(screen.getByTestId("plan-card-business").className).toContain("border-primary");
    expect(screen.queryByRole("button")).toBeNull();
  });

  test("non-current plan has no current-plan badge", () => {
    render(<PlanCard title="Business" />);
    expect(screen.queryByText("Current plan")).toBeNull();
  });

  test("cta click calls onClick", () => {
    const onClick = mock(() => {});
    render(<PlanCard title="Pro" cta={{ label: "Choose plan", onClick }} testId="plan-card-pro" />);
    fireEvent.click(screen.getByText("Choose plan"));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  test("disabled cta does not fire onClick", () => {
    const onClick = mock(() => {});
    render(
      <PlanCard
        title="Pro"
        cta={{ label: "Choose plan", onClick, disabled: true }}
        testId="plan-card-pro"
      />,
    );
    const button = screen.getByText("Choose plan") as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  test("ctaLink renders a link with href, and target/rel for _blank", () => {
    render(
      <PlanCard
        title="Enterprise"
        ctaLink={{ label: "Contact us", href: "https://example.com/contact", target: "_blank" }}
        testId="plan-card-ent"
      />,
    );
    const link = screen.getByTestId("plan-card-ent-cta");
    expect(link.tagName).toBe("A");
    expect(link.getAttribute("href")).toBe("https://example.com/contact");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.queryByRole("button")).toBeNull();
  });

  test("ctaLink without target sets no target", () => {
    render(<PlanCard title="Enterprise" ctaLink={{ label: "Mail", href: "mailto:a@b.co" }} />);
    expect(screen.getByText("Mail").getAttribute("target")).toBeNull();
  });

  test("secondaryAction renders alongside cta", () => {
    const onManage = mock(() => {});
    render(
      <PlanCard
        title="Pro"
        cta={{ label: "Choose plan", onClick: () => {} }}
        secondaryAction={{ label: "Manage subscription", onClick: onManage }}
      />,
    );
    fireEvent.click(screen.getByText("Manage subscription"));
    expect(onManage).toHaveBeenCalledTimes(1);
  });

  test("price=null renders the price-unavailable fallback instead of an amount", () => {
    render(<PlanCard title="Pro" price={null} testId="plan-card-pro" />);
    screen.getByText("Price not available");
    screen.getByTestId("plan-card-pro-price-unavailable");
  });

  test("price.prefix renders before the amount", () => {
    render(
      <PlanCard title="Pro" price={{ amount: "9,00 €", prefix: "ab" }} testId="plan-card-pro" />,
    );
    const text = screen.getByTestId("plan-card-pro").textContent ?? "";
    expect(text.indexOf("ab")).toBeLessThan(text.indexOf("9,00 €"));
  });

  test("price.note renders under the price row, and nothing without it", () => {
    const { rerender } = render(
      <PlanCard
        title="Pro"
        price={{ amount: "9,00 €", note: "plus VAT" }}
        testId="plan-card-pro"
      />,
    );
    expect(screen.getByTestId("plan-card-pro-price-note").textContent).toBe("plus VAT");
    rerender(<PlanCard title="Pro" price={{ amount: "9,00 €" }} testId="plan-card-pro" />);
    expect(screen.queryByTestId("plan-card-pro-price-note")).toBeNull();
  });

  test("price omitted renders neither an amount nor the fallback", () => {
    render(<PlanCard title="Free" />);
    expect(screen.queryByText("Price not available")).toBeNull();
  });

  test("features render as a checkmark list", () => {
    render(<PlanCard title="Pro" features={["Unlimited projects", "Priority support"]} />);
    screen.getByText("Unlimited projects");
    screen.getByText("Priority support");
  });

  test("compact variant renders title and price but no feature list", () => {
    render(
      <PlanCard
        title="Credits 100"
        variant="compact"
        price={{ amount: "$9.99" }}
        features={["Should not render"]}
      />,
    );
    screen.getByText("Credits 100");
    screen.getByText("$9.99");
    expect(screen.queryByText("Should not render")).toBeNull();
  });
});

describe("PlanCard blockedReasons", () => {
  test("lists the reasons and disables an otherwise enabled cta", () => {
    const onClick = mock(() => {});
    render(
      <PlanCard
        title="Solo"
        blockedReasons={["Does not fit: 5 apps instead of 1", "Does not fit: 3 users instead of 1"]}
        cta={{ label: "Switch to Solo", onClick }}
        testId="plan-card-solo"
      />,
    );
    const list = screen.getByTestId("plan-card-solo-blocked");
    expect(list.querySelectorAll("li")).toHaveLength(2);
    screen.getByText("Does not fit: 5 apps instead of 1");
    const button = screen.getByText("Switch to Solo") as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  test("a blocked ctaLink renders a disabled button, not a link", () => {
    render(
      <PlanCard
        title="Solo"
        blockedReasons={["Does not fit: 5 apps instead of 1"]}
        ctaLink={{ label: "Contact sales", href: "/contact" }}
        testId="plan-card-solo"
      />,
    );
    const cta = screen.getByTestId("plan-card-solo-cta") as HTMLButtonElement;
    expect(cta.tagName).toBe("BUTTON");
    expect(cta.disabled).toBe(true);
    expect(cta.textContent).toBe("Contact sales");
    expect(document.querySelector("a[href='/contact']")).toBeNull();
  });

  test("an unblocked ctaLink stays a link", () => {
    render(
      <PlanCard
        title="Solo"
        ctaLink={{ label: "Contact sales", href: "/contact" }}
        testId="plan-card-solo"
      />,
    );
    expect(document.querySelector("a[href='/contact']")).not.toBeNull();
  });

  test("compact puts the reasons into the disabled cta title", () => {
    render(
      <PlanCard
        title="Pack"
        variant="compact"
        blockedReasons={["Needs plan Pro", "Limit reached"]}
        cta={{ label: "Buy", onClick: () => {} }}
        testId="plan-card-pack"
      />,
    );
    expect(screen.queryByTestId("plan-card-pack-blocked")).toBeNull();
    const cta = screen.getByTestId("plan-card-pack-cta") as HTMLButtonElement;
    expect(cta.disabled).toBe(true);
    const tooltip = cta.closest("span[title]");
    expect(tooltip?.getAttribute("title")).toBe("Needs plan Pro\nLimit reached");
  });

  test("an empty list renders no block and keeps the cta enabled", () => {
    render(
      <PlanCard
        title="Solo"
        blockedReasons={[]}
        cta={{ label: "Switch to Solo", onClick: () => {} }}
        testId="plan-card-solo"
      />,
    );
    expect(screen.queryByTestId("plan-card-solo-blocked")).toBeNull();
    expect((screen.getByText("Switch to Solo") as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("PlanGrid", () => {
  test("renders its children inside a grid host", () => {
    const { container } = render(
      <PlanGrid testId="plan-grid">
        <PlanCard title="Basic" />
        <PlanCard title="Pro" />
      </PlanGrid>,
    );
    screen.getByText("Basic");
    screen.getByText("Pro");
    expect(container.querySelector('[data-testid="plan-grid"]')).toBeTruthy();
  });
});
