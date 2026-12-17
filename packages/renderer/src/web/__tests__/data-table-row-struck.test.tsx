import { describe, expect, test } from "bun:test";
import { defaultPrimitives } from "../primitives/index.tsx";
import { atViewportWidth, fireEvent, render, screen } from "./test-utils.tsx";

const { DataTable } = defaultPrimitives;

describe("DataTable rowStruck", () => {
  test("a struck row draws its cells muted and line-through, other rows stay untouched", () => {
    render(
      <DataTable
        columns={[
          { field: "name", label: "Name", type: "string", sortable: false },
          { field: "car", label: "Car", type: "string", sortable: false },
        ]}
        rows={[
          { id: "r1", values: { name: "A", car: "none", status: "lost" } },
          { id: "r2", values: { name: "B", car: "Skoda", status: "open" } },
        ]}
        rowStruck={(row) => row.values["status"] === "lost"}
      />,
    );
    expect(screen.getByTestId("cell-r1-car").className).toContain("line-through");
    expect(screen.getByTestId("cell-r1-car").className).toContain("text-muted-foreground");
    expect(screen.getByTestId("cell-r2-car").className).not.toContain("line-through");
  });

  test("on cards the text of a struck row is line-through, its actions and other cards are not", () => {
    atViewportWidth(500, () => {
      render(
        <DataTable
          columns={[{ field: "name", label: "Name", type: "string", sortable: false }]}
          rows={[
            { id: "r1", values: { name: "Lost offer", status: "lost" } },
            { id: "r2", values: { name: "Open offer", status: "open" } },
          ]}
          rowActions={[{ id: "undo", label: "Undo", display: "button", onTrigger: () => {} }]}
          rowStruck={(row) => row.values["status"] === "lost"}
          testId="t"
        />,
      );
      expect(screen.getByText("Lost offer").closest("[class*='line-through']")).not.toBeNull();
      // Decoration does not pass into inline-block/inline-flex parts (pills, emphasized lead), so the wrapper strikes all descendants, not just its children.
      expect(screen.getByText("Lost offer").closest("[class*='**:line-through']")).not.toBeNull();
      expect(screen.getByText("Open offer").closest("[class*='line-through']")).toBeNull();
      expect(
        screen.getByTestId("row-r1-card-buttons").closest("[class*='line-through']"),
      ).toBeNull();
    });
  });
});

describe("DataTable rowNote", () => {
  const noted = (
    <DataTable
      columns={[
        { field: "name", label: "Name", type: "string", sortable: false },
        { field: "car", label: "Car", type: "string", sortable: false },
      ]}
      rows={[
        { id: "r1", values: { name: "Gone offer", car: "Opel" } },
        { id: "r2", values: { name: "Open offer", car: "Skoda" } },
      ]}
      rowMuted={(row) => row.id === "r1"}
      rowNote={(row) => (row.id === "r1" ? "gone" : undefined)}
      testId="t"
    />
  );

  test("the note stands once, in the first cell of its row, and the row loses its colours", () => {
    render(noted);
    expect(screen.getByTestId("cell-r1-name").textContent).toBe("Gone offergone");
    expect(screen.getByTestId("cell-r1-car").textContent).toBe("Opel");
    expect(screen.getByTestId("cell-r1-car").className).toContain("grayscale");
    expect(screen.getByTestId("cell-r2-name").textContent).toBe("Open offer");
    expect(screen.getByTestId("cell-r2-car").className).not.toContain("grayscale");
    expect(screen.getByTestId("cell-r1-car").closest(".row-hatch")).not.toBeNull();
    expect(screen.getByTestId("cell-r2-car").closest(".row-hatch")).toBeNull();
  });

  test("on cards the note stands beside the title of its row only", () => {
    atViewportWidth(500, () => {
      render(noted);
      const note = screen.getByText("gone");
      expect(note.parentElement?.parentElement?.textContent).toContain("Gone offer");
      expect(note.closest("[class*='grayscale']")).not.toBeNull();
      expect(screen.getByText("Open offer").closest("[class*='grayscale']")).toBeNull();
      expect(note.closest(".row-hatch")).not.toBeNull();
      expect(screen.getByText("Open offer").closest(".row-hatch")).toBeNull();
    });
  });
});

describe("DataTable rowMuted", () => {
  const muted = (
    <DataTable
      columns={[
        { field: "name", label: "Name", type: "string", sortable: false },
        { field: "car", label: "Car", type: "string", sortable: false },
      ]}
      rows={[
        { id: "r1", values: { name: "Gone offer", car: "Opel", gone: true } },
        { id: "r2", values: { name: "Open offer", car: "Skoda", gone: false } },
      ]}
      rowMuted={(row) => row.values["gone"] === true}
      testId="t"
    />
  );

  test("on cards the whole text of a muted row is grey, the other card is not", () => {
    atViewportWidth(500, () => {
      render(muted);
      const greyed = "[class*='[&_.text-foreground]:text-muted-foreground']";
      expect(screen.getByText("Gone offer").closest(greyed)).not.toBeNull();
      expect(screen.getByText("Open offer").closest(greyed)).toBeNull();
    });
  });

  test("the emphasized lead sentence of a muted card loses its accent colour", () => {
    atViewportWidth(500, () => {
      render(
        <DataTable
          columns={[
            { field: "name", label: "Name", type: "string", sortable: false },
            {
              field: "todo",
              label: "To do",
              type: "string",
              sortable: false,
              emphasis: true,
            },
          ]}
          rows={[
            { id: "r1", values: { name: "Gone offer", todo: "Call back", gone: true } },
            { id: "r2", values: { name: "Open offer", todo: "Send", gone: false } },
          ]}
          rowMuted={(row) => row.values["gone"] === true}
          testId="t"
        />,
      );
      expect(screen.getByTestId("cell-r1-todo").className).not.toContain("text-primary");
      expect(screen.getByTestId("cell-r2-todo").className).toContain("text-primary");
    });
  });

  test("a muted card without further values gets no extra line, so its title does not move", () => {
    atViewportWidth(500, () => {
      render(
        <DataTable
          columns={[{ field: "name", label: "Name", type: "string", sortable: false }]}
          rows={[
            { id: "r1", values: { name: "Gone offer", gone: true } },
            { id: "r2", values: { name: "Open offer", gone: false } },
          ]}
          rowActions={[{ id: "undo", label: "Undo", onTrigger: () => {} }]}
          rowMuted={(row) => row.values["gone"] === true}
          testId="t"
        />,
      );
      expect(screen.getByTestId("row-r1").childElementCount).toBe(
        screen.getByTestId("row-r2").childElementCount,
      );
    });
  });

  test("the picture of a muted or struck card stays beside its text", () => {
    const imageCard = (look: "rowMuted" | "rowStruck") => (
      <DataTable
        columns={[
          { field: "name", label: "Name", type: "string", sortable: false },
          {
            field: "photo",
            label: "Photo",
            type: "file",
            sortable: false,
            fileDisplay: { kind: "image" },
          },
        ]}
        rows={[{ id: "r1", values: { name: "Gone offer", photo: "f1" } }]}
        {...{ [look]: () => true }}
        testId="t"
      />
    );
    atViewportWidth(500, () => {
      const { unmount } = render(imageCard("rowMuted"));
      expect(screen.getByTestId("card-image-r1").parentElement?.className).toContain("contents");
      unmount();
      render(imageCard("rowStruck"));
      expect(screen.getByTestId("card-image-r1").parentElement?.className).toContain("contents");
    });
  });
});

describe("DataTable cellEditor", () => {
  const columns = [
    { field: "name", label: "Name", type: "string" as const, sortable: false },
    { field: "status", label: "Status", type: "select" as const, sortable: false },
  ];
  const editorFor = (changes: string[]) => (row: { readonly id: string }, field: string) =>
    field === "status"
      ? {
          options: [
            { value: "open", label: "Open" },
            { value: "done", label: "Done" },
          ],
          value: row.id === "r1" ? "open" : null,
          required: true,
          placeholder: "—",
          ariaLabel: "Status",
          onChange: (value: string) => changes.push(`${row.id}:${value}`),
        }
      : undefined;

  test("a select replaces the value, a choice reports the value and does not open the row", () => {
    const changes: string[] = [];
    const opened: string[] = [];
    render(
      <DataTable
        columns={columns}
        rows={[{ id: "r1", values: { name: "A", status: "open" } }]}
        cellEditor={editorFor(changes)}
        onRowClick={(row) => opened.push(row.id)}
      />,
    );
    const select = screen.getByRole("combobox", { name: "Status" }) as HTMLSelectElement;
    expect(select.value).toBe("open");
    fireEvent.click(select);
    fireEvent.change(select, { target: { value: "done" } });
    expect(changes).toEqual(["r1:done"]);
    expect(opened).toEqual([]);
  });

  test("an empty required value shows the placeholder as an error", () => {
    render(
      <DataTable
        columns={columns}
        rows={[{ id: "r2", values: { name: "B", status: null } }]}
        cellEditor={editorFor([])}
      />,
    );
    const select = screen.getByRole("combobox", { name: "Status" }) as HTMLSelectElement;
    expect(select.getAttribute("aria-invalid")).toBe("true");
    expect(select.selectedOptions[0]?.textContent).toBe("—");
  });

  test("a struck row does not strike the edit cell through, its other cells stay struck", () => {
    render(
      <DataTable
        columns={columns}
        rows={[{ id: "r1", values: { name: "A", status: "open" } }]}
        rowStruck={() => true}
        cellEditor={editorFor([])}
      />,
    );
    expect(screen.getByTestId("cell-r1-status").className).not.toContain("line-through");
    expect(screen.getByTestId("cell-r1-name").className).toContain("line-through");
  });
});
