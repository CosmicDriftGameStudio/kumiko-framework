import { describe, expect, mock, test } from "bun:test";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button, Dialog, Field, Form, Input } from "../../__tests__/_primitives-helpers.tsx";
import { fireEvent, render, screen, waitFor } from "../../__tests__/test-utils.tsx";
import { BareFormProvider, EmbeddedFormProvider } from "../index.tsx";

const noop = () => {};

describe("Field label", () => {
  function fieldWith(hideLabel: boolean) {
    render(
      <Field id="answer" label="Antwort" testId="field" hideLabel={hideLabel}>
        <Input kind="text" id="answer" name="answer" value="" onChange={noop} />
      </Field>,
    );
    return screen.getByTestId("field");
  }

  // A row holding only the sr-only label would still take the column gap and push the control down,
  // so it no longer lines up with a button beside it.
  test("a hidden label sits straight in the column, without a label row", () => {
    const field = fieldWith(true);
    const label = field.querySelector("label");
    expect(label?.parentElement).toBe(field);
    expect(label?.className).toContain("sr-only");
  });

  test("a visible label keeps its row", () => {
    const field = fieldWith(false);
    const label = field.querySelector("label");
    expect(label).not.toBeNull();
    expect(label?.parentElement).not.toBe(field);
  });
});

describe("chromeless form", () => {
  test("the header region (head card and tab strip) carries the gap to the tab content", () => {
    render(
      <Form onSubmit={noop} chromeless headerRegion={<nav>Reiter</nav>} testId="f">
        <p>Inhalt</p>
      </Form>,
    );
    expect(screen.getByTestId("f-header-region").className).toContain("pb-1.5");
  });

  test("without a header region no spacer renders", () => {
    render(
      <Form onSubmit={noop} chromeless testId="f">
        <p>Inhalt</p>
      </Form>,
    );
    expect(screen.queryByTestId("f-header-region")).toBeNull();
  });
});

describe("embedded form", () => {
  function renderEmbedded(unsavedCount: number): void {
    const save = <button type="submit">Save</button>;
    render(
      <EmbeddedFormProvider>
        <Form onSubmit={noop} testId="f" actions={save} unsavedCount={unsavedCount}>
          <span>field</span>
        </Form>
      </EmbeddedFormProvider>,
    );
  }

  test("shows the unsaved count next to the buttons", () => {
    renderEmbedded(2);
    expect(screen.getByTestId("f-unsaved").textContent).toContain("2");
  });

  test("shows nothing without unsaved changes", () => {
    renderEmbedded(0);
    expect(screen.queryByTestId("f-unsaved")).toBeNull();
  });
});

// A <Form> nested inside another <Form> degrades to a <div> (FormRoot); it must
// still behave like a real <form> for Enter and for its own submit buttons only.
describe("nested form", () => {
  function renderNested(extra?: ReactNode) {
    const submitted = { outer: mock(), inner: mock() };
    const save = (
      <Button type="submit" testId="inner-submit">
        Save
      </Button>
    );
    render(
      <Form testId="outer" onSubmit={submitted.outer}>
        <Input kind="text" id="host" name="host" value="" onChange={noop} testId="host-field" />
        <BareFormProvider>
          <Form testId="inner" onSubmit={submitted.inner} actions={save}>
            <Input kind="text" id="pw" name="pw" value="" onChange={noop} testId="inner-field" />
            {extra}
          </Form>
        </BareFormProvider>
      </Form>,
    );
    return submitted;
  }

  test("Enter in a field of the nested form submits it, not the outer form", () => {
    const submitted = renderNested();
    expect(screen.getByTestId("inner").tagName).toBe("DIV");
    fireEvent.keyDown(screen.getByTestId("inner-field"), { key: "Enter" });
    expect(submitted.inner).toHaveBeenCalledTimes(1);
    expect(submitted.outer).not.toHaveBeenCalled();
  });

  test("Enter in a host field does not submit the nested form", () => {
    const submitted = renderNested();
    fireEvent.keyDown(screen.getByTestId("host-field"), { key: "Enter" });
    expect(submitted.inner).not.toHaveBeenCalled();
  });

  test("a submit button rendered through a portal does not submit the nested form", () => {
    const portal = createPortal(<button type="submit">Portal</button>, document.body);
    const submitted = renderNested(portal);
    fireEvent.click(screen.getByText("Portal"));
    expect(submitted.inner).not.toHaveBeenCalled();
  });

  test("its own submit button still submits the nested form", () => {
    const submitted = renderNested();
    fireEvent.click(screen.getByTestId("inner-submit"));
    expect(submitted.inner).toHaveBeenCalledTimes(1);
  });

  test("an <input type=submit> inside the nested form submits it, not the outer form", () => {
    const submitted = renderNested(<input type="submit" value="Go" data-testid="legacy-submit" />);
    fireEvent.click(screen.getByTestId("legacy-submit"));
    expect(submitted.inner).toHaveBeenCalledTimes(1);
    expect(submitted.outer).not.toHaveBeenCalled();
  });
});

// Enter right after opening must not run a destructive action.
test.each([
  ["danger", "d-cancel"],
  ["default", "d-confirm"],
] as const)("a %s dialog initially focuses %s", async (variant, focused) => {
  render(
    <Dialog
      open
      onOpenChange={noop}
      title="Confirm"
      variant={variant}
      onConfirm={noop}
      testId="d"
    />,
  );
  await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId(focused)));
});
