// PlanCard and PlanGrid: badge, actions, price, features and why a plan is blocked.
import { describe, expect, mock, test } from "bun:test";
import { fireEvent, render, screen } from "../../__tests__/test-utils.tsx";
import { PlanCard, type PlanCardProps, PlanGrid } from "../plan-card.tsx";

const card = (props: Partial<PlanCardProps> = {}) => (
  <PlanCard title="Pro" testId="plan" {...props} />
);
const buttonOf = (label: string) => screen.getByText(label) as HTMLButtonElement;

describe("PlanCard", () => {
  test("current renders the badge and the primary border, and no cta when none is passed", () => {
    render(card({ current: true }));
    screen.getByText("Current plan");
    expect(screen.getByTestId("plan").className).toContain("border-primary");
    expect(screen.queryByRole("button")).toBeNull();
  });

  test("non-current plan has no current-plan badge", () => {
    render(card());
    expect(screen.queryByText("Current plan")).toBeNull();
  });

  test("cta click calls onClick", () => {
    const onClick = mock(() => {});
    render(card({ cta: { label: "Choose plan", onClick } }));
    fireEvent.click(screen.getByText("Choose plan"));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  test("disabled cta does not fire onClick", () => {
    const onClick = mock(() => {});
    render(card({ cta: { label: "Choose plan", onClick, disabled: true } }));
    const button = buttonOf("Choose plan");
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  test("ctaLink renders a link with href, and target/rel for _blank", () => {
    render(
      card({
        ctaLink: { label: "Contact us", href: "https://example.com/contact", target: "_blank" },
      }),
    );
    const link = screen.getByTestId("plan-cta");
    expect(link.tagName).toBe("A");
    expect(link.getAttribute("href")).toBe("https://example.com/contact");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.queryByRole("button")).toBeNull();
  });

  test("ctaLink without target sets no target", () => {
    render(card({ ctaLink: { label: "Mail", href: "mailto:a@b.co" } }));
    expect(screen.getByText("Mail").getAttribute("target")).toBeNull();
  });

  test("secondaryAction renders alongside cta", () => {
    const onManage = mock(() => {});
    render(
      card({
        cta: { label: "Choose plan", onClick: () => {} },
        secondaryAction: { label: "Manage subscription", onClick: onManage },
      }),
    );
    fireEvent.click(screen.getByText("Manage subscription"));
    expect(onManage).toHaveBeenCalledTimes(1);
  });

  test("price=null renders the price-unavailable fallback instead of an amount", () => {
    render(card({ price: null }));
    screen.getByText("Price not available");
    screen.getByTestId("plan-price-unavailable");
  });

  test("price.prefix renders before the amount", () => {
    render(card({ price: { amount: "9,00 €", prefix: "ab" } }));
    const text = screen.getByTestId("plan").textContent ?? "";
    expect(text.indexOf("ab")).toBeLessThan(text.indexOf("9,00 €"));
  });

  test("price.note renders under the price row, and nothing without it", () => {
    const { rerender } = render(card({ price: { amount: "9,00 €", note: "plus VAT" } }));
    expect(screen.getByTestId("plan-price-note").textContent).toBe("plus VAT");
    rerender(card({ price: { amount: "9,00 €" } }));
    expect(screen.queryByTestId("plan-price-note")).toBeNull();
  });

  test("price omitted renders neither an amount nor the fallback", () => {
    render(card());
    expect(screen.queryByText("Price not available")).toBeNull();
  });

  test("features render as a checkmark list", () => {
    render(card({ features: ["Unlimited projects", "Priority support"] }));
    screen.getByText("Unlimited projects");
    screen.getByText("Priority support");
  });

  test("compact variant renders title and price but no feature list", () => {
    render(
      card({
        title: "Credits 100",
        variant: "compact",
        price: { amount: "$9.99" },
        features: ["Should not render"],
      }),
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
      card({
        blockedReasons: ["Does not fit: 5 apps instead of 1", "Does not fit: 3 users instead of 1"],
        cta: { label: "Switch to Solo", onClick },
      }),
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    screen.getByText("Does not fit: 5 apps instead of 1");
    const button = buttonOf("Switch to Solo");
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  test("a blocked ctaLink renders a disabled button, not a link", () => {
    render(
      card({
        blockedReasons: ["Does not fit: 5 apps instead of 1"],
        ctaLink: { label: "Contact sales", href: "/contact" },
      }),
    );
    const cta = screen.getByTestId("plan-cta") as HTMLButtonElement;
    expect(cta.tagName).toBe("BUTTON");
    expect(cta.disabled).toBe(true);
    expect(cta.textContent).toBe("Contact sales");
    expect(document.querySelector("a[href='/contact']")).toBeNull();
  });

  test("an unblocked ctaLink stays a link", () => {
    render(card({ ctaLink: { label: "Contact sales", href: "/contact" } }));
    expect(document.querySelector("a[href='/contact']")).not.toBeNull();
  });

  test("compact puts the reasons into the disabled cta title", () => {
    render(
      card({
        variant: "compact",
        blockedReasons: ["Needs plan Pro", "Limit reached"],
        cta: { label: "Buy", onClick: () => {} },
      }),
    );
    expect(screen.queryByRole("listitem")).toBeNull();
    const cta = screen.getByTestId("plan-cta") as HTMLButtonElement;
    expect(cta.disabled).toBe(true);
    const tooltip = cta.closest("span[title]");
    expect(tooltip?.getAttribute("title")).toBe("Needs plan Pro\nLimit reached");
  });

  test("an empty list renders no block and keeps the cta enabled", () => {
    render(card({ blockedReasons: [], cta: { label: "Switch to Solo", onClick: () => {} } }));
    expect(screen.queryByRole("listitem")).toBeNull();
    expect(buttonOf("Switch to Solo").disabled).toBe(false);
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
