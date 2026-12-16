// jsdom has no layout, so the class that anchors absolutely positioned switch/radio inputs is
// asserted; the real overflow is measured in the ui-walkthrough e2e (form-scroll-surface.spec.ts).
import { describe, expect, test } from "bun:test";
import { InsideDrawerProvider } from "../../inside-drawer.ts";
import { defaultPrimitives } from "../primitives/index.tsx";
import { render, screen } from "./test-utils.tsx";

const { Form, Section } = defaultPrimitives;

describe("form scroll surfaces anchor absolutely positioned inputs", () => {
  test("the drawer form's scroll surface is a positioned scroll container", () => {
    render(
      <InsideDrawerProvider value={true}>
        <Form onSubmit={() => {}} testId="drawer-form">
          <div>body</div>
        </Form>
      </InsideDrawerProvider>,
    );
    const surface = screen.getByTestId("drawer-form-scroll");
    expect(surface.className).toContain("overflow-y-auto");
    expect(surface.className).toContain("relative");
  });

  test("the sections of a pinned-footer form are a positioned scroll container", () => {
    render(
      <Form onSubmit={() => {}} testId="pinned-form" stickyActions fillHeight>
        <Section title="Section" testId="pinned-section">
          <div>body</div>
        </Section>
      </Form>,
    );
    const surface = screen.getByTestId("pinned-section").parentElement as HTMLElement;
    expect(surface.className).toContain("overflow-y-auto");
    expect(surface.className).toContain("relative");
  });
});
