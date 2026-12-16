import { describe, expect, mock, test } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentType } from "react";
import type { ButtonProps } from "../../primitives.tsx";
import { defaultPrimitives } from "../../web/primitives/index.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { NativeButton } = await import("../button.tsx");

function describeButtonContract(name: string, Button: ComponentType<ButtonProps>): void {
  describe(`Button contract: ${name}`, () => {
    test("label is visible and the button is found by role and name", () => {
      render(<Button>Save</Button>);
      screen.getByRole("button", { name: "Save" });
      screen.getByText("Save");
    });

    test("a collapsed label never changes the accessible name", () => {
      render(
        <Button collapseLabel collapsedLabel="3">
          Show 3 changes
        </Button>,
      );
      screen.getByRole("button", { name: "Show 3 changes" });
    });

    test("click calls onClick exactly once", () => {
      const onClick = mock(() => {});
      render(<Button onClick={onClick}>Save</Button>);
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(onClick).toHaveBeenCalledTimes(1);
    });

    test("disabled does not call onClick", () => {
      const onClick = mock(() => {});
      render(
        <Button onClick={onClick} disabled>
          Save
        </Button>,
      );
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(onClick).not.toHaveBeenCalled();
    });

    test("loading does not call onClick and keeps the label visible", () => {
      const onClick = mock(() => {});
      render(
        <Button onClick={onClick} loading>
          Save
        </Button>,
      );
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(onClick).not.toHaveBeenCalled();
      screen.getByText("Save");
    });

    test("testId is found by test id", () => {
      render(<Button testId="save-btn">Save</Button>);
      screen.getByTestId("save-btn");
    });

    test("ariaLabel is the accessible name", () => {
      render(<Button ariaLabel="Close dialog">X</Button>);
      screen.getByRole("button", { name: "Close dialog" });
    });
  });
}

describeButtonContract("web", defaultPrimitives.Button);
describeButtonContract("native", NativeButton);
