import { describe, expect, mock, spyOn, test } from "bun:test";
import { waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentType, type ReactNode, useState } from "react";
import type { FieldProps, FormProps, SectionProps, TextProps } from "../../primitives.tsx";
import { fireEvent, render, screen } from "../../web/__tests__/test-utils.tsx";
import { defaultPrimitives } from "../../web/primitives/index.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Keyboard } = await import("react-native");
const { NativeField } = await import("../field.tsx");
const { NativeForm, NativeSection } = await import("../form.tsx");
const { NativeBanner } = await import("../banner.tsx");
const { NativeButton } = await import("../button.tsx");
const { NativeText } = await import("../text.tsx");

type Binding = {
  readonly Form: ComponentType<FormProps>;
  readonly Section: ComponentType<SectionProps>;
  readonly Field: ComponentType<FieldProps>;
  readonly Button: typeof defaultPrimitives.Button;
  readonly Text: ComponentType<TextProps>;
  /** The phone shows no "changed" next to a label; the web does. */
  readonly marksChanged: boolean;
};

const NAME_ISSUE = { path: "name", code: "required", i18nKey: "test.name.required" } as const;

function describeFormContract(
  name: string,
  { Form, Section, Field, Button, Text, marksChanged }: Binding,
): void {
  describe(`Form contract: ${name}`, () => {
    test("title, subtitle, children and the testId are shown", () => {
      render(
        <Form onSubmit={() => {}} title="New tenant" subtitle="Billing details" testId="form">
          <Text>Body content</Text>
        </Form>,
      );
      screen.getByText("New tenant");
      screen.getByText("Billing details");
      screen.getByText("Body content");
      screen.getByTestId("form");
    });

    test("a liveNotice is shown outside the scrolling body", () => {
      render(
        <Form onSubmit={() => {}} liveNotice={<Text>Changed meanwhile</Text>}>
          <Text>Body content</Text>
        </Form>,
      );
      screen.getByText("Changed meanwhile");
    });

    test("a submit button in actions calls onSubmit once", async () => {
      const onSubmit = mock(() => {});
      render(
        <Form onSubmit={onSubmit} actions={<Button type="submit">Save</Button>}>
          <Text>Body</Text>
        </Form>,
      );
      await userEvent.setup().click(screen.getByRole("button", { name: "Save" }));
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });

    test("a submit button in children calls onSubmit once", async () => {
      const onSubmit = mock(() => {});
      render(
        <Form onSubmit={onSubmit}>
          <Button type="submit">Save</Button>
        </Form>,
      );
      await userEvent.setup().click(screen.getByRole("button", { name: "Save" }));
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });

    test("a disabled submit button does not submit", () => {
      const onSubmit = mock(() => {});
      render(
        <Form
          onSubmit={onSubmit}
          actions={
            <Button type="submit" disabled>
              Save
            </Button>
          }
        >
          <Text>Body</Text>
        </Form>,
      );
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(onSubmit).not.toHaveBeenCalled();
    });

    test("a plain button in actions does not submit", async () => {
      const onSubmit = mock(() => {});
      const onClick = mock(() => {});
      render(
        <Form onSubmit={onSubmit} actions={<Button onClick={onClick}>Cancel</Button>}>
          <Text>Body</Text>
        </Form>,
      );
      await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
      expect(onClick).toHaveBeenCalledTimes(1);
      expect(onSubmit).not.toHaveBeenCalled();
    });

    test("secondary actions, top banner and header region are shown", () => {
      render(
        <Form
          onSubmit={() => {}}
          secondaryActions={<Button>Delete</Button>}
          errorBanner={<Text>Could not save</Text>}
          headerRegion={<Text>Header region</Text>}
        >
          <Text>Body</Text>
        </Form>,
      );
      screen.getByRole("button", { name: "Delete" });
      screen.getByText("Could not save");
      screen.getByText("Header region");
    });
  });

  describe(`Section contract: ${name}`, () => {
    test("title, subtitle and children are shown; the title is a heading", () => {
      render(
        <Section title="Billing" subtitle="Where invoices go" testId="billing">
          <Text>Child content</Text>
        </Section>,
      );
      screen.getByText("Billing");
      screen.getByText("Where invoices go");
      screen.getByText("Child content");
      screen.getByTestId("billing");
      screen.getByRole("heading", { name: "Billing" });
    });

    test("actions render next to the title", () => {
      render(
        <Section title="Billing" actions={<Button>Edit</Button>}>
          <Text>Child content</Text>
        </Section>,
      );
      screen.getByRole("button", { name: "Edit" });
    });

    test("without a title only the children render", () => {
      render(
        <Section testId="bare">
          <Text>Child content</Text>
        </Section>,
      );
      screen.getByText("Child content");
      expect(screen.queryByRole("heading")).toBeNull();
    });

    test("hint text is shown with its testId", () => {
      render(
        <Section title="Billing" hint={{ text: "Visible to admins", testId: "billing-hint" }}>
          <Text>Child content</Text>
        </Section>,
      );
      expect(screen.getByTestId("billing-hint").textContent).toContain("Visible to admins");
    });
  });

  describe(`Field contract: ${name}`, () => {
    test("label, description and children are shown", () => {
      render(
        <Field id="name" label="Name" description="As on the invoice" testId="name-field">
          <Text>Control</Text>
        </Field>,
      );
      screen.getByText("Name");
      screen.getByText("As on the invoice");
      screen.getByText("Control");
      screen.getByTestId("name-field");
    });

    test("required adds a marker, an optional field has none", () => {
      const { rerender } = render(
        <Field id="name" label="Name" required>
          <Text>Control</Text>
        </Field>,
      );
      screen.getByText("*");
      rerender(
        <Field id="name" label="Name">
          <Text>Control</Text>
        </Field>,
      );
      expect(screen.queryByText("*")).toBeNull();
    });

    test("issues are announced as an alert with their text", () => {
      render(
        <Field id="name" label="Name" issues={[NAME_ISSUE]} testId="name-field">
          <Text>Control</Text>
        </Field>,
      );
      const alert = screen.getByRole("alert");
      expect(alert.textContent).toContain("test.name.required");
      screen.getByTestId("name-field-errors");
    });

    test("without issues there is no alert", () => {
      render(
        <Field id="name" label="Name">
          <Text>Control</Text>
        </Field>,
      );
      expect(screen.queryByRole("alert")).toBeNull();
    });

    test("label appendix and status are shown, the changed marker only on the web", () => {
      render(
        <Field
          id="name"
          label="Name"
          labelAppendix={<Text>Appendix</Text>}
          status={{ tone: "ok", label: "Saved", testId: "name-status" }}
          changed
          testId="name-field"
        >
          <Text>Control</Text>
        </Field>,
      );
      screen.getByText("Appendix");
      screen.getByText("Saved");
      screen.getByTestId("name-status");
      expect(screen.queryByTestId("name-field-changed") !== null).toBe(marksChanged);
    });

    test("field appendix is shown in both placements", () => {
      const { rerender } = render(
        <Field id="name" label="Name" fieldAppendix={<Text>Appendix</Text>}>
          <Text>Control</Text>
        </Field>,
      );
      screen.getByText("Appendix");
      rerender(
        <Field
          id="name"
          label="Name"
          fieldAppendix={<Text>Appendix</Text>}
          appendixPlacement="below-control"
        >
          <Text>Control</Text>
        </Field>,
      );
      screen.getByText("Appendix");
    });
  });
}

describeFormContract("web", {
  Form: defaultPrimitives.Form,
  Section: defaultPrimitives.Section,
  Field: defaultPrimitives.Field,
  Button: defaultPrimitives.Button,
  Text: defaultPrimitives.Text,
  marksChanged: true,
});
describeFormContract("native", {
  Form: NativeForm,
  Section: NativeSection,
  Field: NativeField,
  Button: NativeButton,
  Text: NativeText,
  marksChanged: false,
});

describe("Section native accessibility", () => {
  test("the section is a group named by its title", () => {
    render(
      <NativeSection title="Billing">
        <NativeText>Child content</NativeText>
      </NativeSection>,
    );
    screen.getByRole("group", { name: "Billing" });
  });
});

describe("Field native accessibility", () => {
  test("the control group is named by the label", () => {
    render(
      <NativeField id="name" label="Name">
        <NativeText>Control</NativeText>
      </NativeField>,
    );
    screen.getByRole("group", { name: "Name" });
  });

  test("a hidden label stays the accessible name without being shown", () => {
    render(
      <NativeField id="name" label="Name" hideLabel>
        <NativeText>Control</NativeText>
      </NativeField>,
    );
    screen.getByRole("group", { name: "Name" });
    expect(screen.queryByText("Name")).toBeNull();
  });
});

function FormWithKey({
  withError,
  banner = false,
}: {
  readonly withError: boolean;
  readonly banner?: boolean;
}): ReactNode {
  const [key, setKey] = useState(0);
  return (
    <NativeForm onSubmit={() => {}} focusFirstErrorKey={key}>
      <NativeField id="a" label="A">
        <NativeText>Control A</NativeText>
      </NativeField>
      <NativeField id="b" label="B" issues={withError ? [NAME_ISSUE] : undefined}>
        <NativeText>Control B</NativeText>
      </NativeField>
      <button type="button" onClick={() => setKey(key + 1)}>
        bump
      </button>
      {banner && <NativeBanner variant="error">Refused</NativeBanner>}
    </NativeForm>
  );
}

describe("Form native scroll to the first field with an error", () => {
  function spyOnScroll(): ReturnType<typeof mock> {
    const scroll = mock(() => {});
    Object.defineProperty(HTMLElement.prototype, "scroll", { value: scroll, configurable: true });
    return scroll;
  }

  const VIEWPORT_HEIGHT = 600;
  const FIELD_HEIGHT = 40;

  // The DOM has no layout: the field with the error sits at `top`, everything else is the viewport.
  function placeErrorField(top: number): () => void {
    return placeAtTop(screen.getByRole("group", { name: "B" }), top);
  }

  function placeAtTop(erroring: Element, top: number): () => void {
    // A spy on Element.prototype restores cleanly; an own property on HTMLElement.prototype would shadow later spies in other files.
    const measure = spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function placed(this: Element): DOMRect {
        const [rectTop, height] = this === erroring ? [top, FIELD_HEIGHT] : [0, VIEWPORT_HEIGHT];
        return new DOMRect(0, rectTop, 300, height);
      },
    );
    return () => measure.mockRestore();
  }

  test("raising the key scrolls once when the field with an error is out of view", async () => {
    const scroll = spyOnScroll();
    render(<FormWithKey withError />);
    const restore = placeErrorField(VIEWPORT_HEIGHT + 400);
    try {
      expect(scroll).not.toHaveBeenCalled();
      fireEvent.click(screen.getByText("bump"));
      await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
    } finally {
      restore();
    }
  });

  test("raising the key leaves the form where it is when the field with an error is in view", async () => {
    const scroll = spyOnScroll();
    render(<FormWithKey withError />);
    const restore = placeErrorField(100);
    try {
      fireEvent.click(screen.getByText("bump"));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(scroll).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });

  test("raising the key scrolls to an error banner when no field has an error", async () => {
    const scroll = spyOnScroll();
    render(<FormWithKey withError={false} banner />);
    const restore = placeAtTop(screen.getByRole("alert"), VIEWPORT_HEIGHT + 400);
    try {
      fireEvent.click(screen.getByText("bump"));
      await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
    } finally {
      restore();
    }
  });

  // The form measures its target on the screen twice (against the keyboard, then in the viewport), and the viewport last; after that it has decided.
  function hasDecided(target: Element): boolean {
    const measured = spyOn(Element.prototype, "getBoundingClientRect").mock.contexts;
    return (
      measured.filter((element) => element === target).length === 2 && measured.at(-1) !== target
    );
  }

  // react-native-web has no on-screen keyboard and no `metrics`.
  function showKeyboardAt(screenY: number): {
    dismiss: ReturnType<typeof spyOn>;
    hide: () => void;
  } {
    const visible = spyOn(Keyboard, "isVisible").mockReturnValue(true);
    const dismiss = spyOn(Keyboard, "dismiss").mockImplementation(() => {});
    Object.defineProperty(Keyboard, "metrics", { value: () => ({ screenY }), configurable: true });
    return {
      dismiss,
      hide: () => {
        visible.mockRestore();
        dismiss.mockRestore();
        Reflect.deleteProperty(Keyboard, "metrics");
      },
    };
  }

  test.each([
    {
      name: "a banner behind the keyboard closes it",
      banner: true,
      top: 400,
      closes: 1,
      scrolls: 0,
    },
    {
      name: "a banner above the keyboard leaves it open",
      banner: true,
      top: 100,
      closes: 0,
      scrolls: 0,
    },
    {
      name: "a field behind the keyboard closes it",
      banner: false,
      top: 400,
      closes: 1,
      scrolls: 0,
    },
    {
      name: "a banner further down closes it and scrolls",
      banner: true,
      top: 1000,
      closes: 1,
      scrolls: 1,
    },
  ])("$name", async ({ banner, top, closes, scrolls }) => {
    const scroll = spyOnScroll();
    render(<FormWithKey withError={!banner} banner={banner} />);
    const target = banner ? screen.getByRole("alert") : screen.getByRole("group", { name: "B" });
    const restore = placeAtTop(target, top);
    const keyboard = showKeyboardAt(300);
    try {
      fireEvent.click(screen.getByText("bump"));
      await waitFor(() => expect(hasDecided(target)).toBe(true));
      expect(keyboard.dismiss).toHaveBeenCalledTimes(closes);
      expect(scroll).toHaveBeenCalledTimes(scrolls);
    } finally {
      keyboard.hide();
      restore();
    }
  });

  test("in a window that shrinks for the keyboard the form scrolls without closing it", async () => {
    const { Platform } = await import("react-native");
    const { KeyboardRoom } = await import("../keyboard-room.tsx");
    const originalOs = Platform.OS;
    Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
    const scroll = spyOnScroll();
    render(
      <KeyboardRoom>
        <FormWithKey withError />
      </KeyboardRoom>,
    );
    const target = screen.getByRole("group", { name: "B" });
    const restore = placeAtTop(target, VIEWPORT_HEIGHT + 400);
    const keyboard = showKeyboardAt(300);
    try {
      fireEvent.click(screen.getByText("bump"));
      await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
      expect(keyboard.dismiss).not.toHaveBeenCalled();
    } finally {
      keyboard.hide();
      restore();
      Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
    }
  });

  test("a field with an error wins over an error banner further up", async () => {
    const scroll = spyOnScroll();
    render(<FormWithKey withError banner />);
    // The banner keeps the mocked top of 0, so it sits above the field and is in view.
    const restore = placeErrorField(VIEWPORT_HEIGHT + 400);
    try {
      fireEvent.click(screen.getByText("bump"));
      await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
    } finally {
      restore();
    }
  });

  test("raising the key does nothing when no field has an error", async () => {
    const scroll = spyOnScroll();
    render(<FormWithKey withError={false} />);
    fireEvent.click(screen.getByText("bump"));
    // One macrotask: any measuring the form had started would have settled by now.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(scroll).not.toHaveBeenCalled();
  });
});
