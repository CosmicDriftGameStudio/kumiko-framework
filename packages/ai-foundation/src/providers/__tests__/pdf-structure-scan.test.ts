import { describe, expect, test } from "bun:test";
import { scanPdfStructure } from "../pdf-structure-scan.ts";

describe("scanPdfStructure", () => {
  test("reads the largest /Count of a /Pages dictionary in either key order", () => {
    const scan = scanPdfStructure(
      "<< /Type /Pages /Count 4 /Kids [2 0 R] >> << /Count 9 /Type /Pages >> << /Count 50 /Type /Catalog >>",
    );
    expect(scan.declaredPages).toBe(9);
  });

  test("counts /Page dictionaries but not /Pages nodes", () => {
    const scan = scanPdfStructure(
      "<< /Type /Page >> << /Type /Page /Parent 1 0 R >> << /Type /Pages >>",
    );
    expect(scan.pageObjects).toBe(2);
  });

  test("a /Count in a nested dictionary does not belong to the outer /Pages node", () => {
    const scan = scanPdfStructure("<< /Type /Pages /Resources << /Count 77 >> /Count 3 >>");
    expect(scan.declaredPages).toBe(3);
  });

  test("a hex escape inside a name decodes, and a decoded delimiter does not end the name", () => {
    expect(scanPdfStructure("<< /Type /Obj#53tm >>").hasObjectStream).toBe(true);
    expect(scanPdfStructure("<< /Type /Pages /X#3E 1 /Count 90 >>").declaredPages).toBe(90);
  });

  test("a /Type value before the real /Type does not hide the node", () => {
    expect(scanPdfStructure("<< /Foo /Type /Type /Page >>").pageObjects).toBe(1);
    expect(scanPdfStructure("<< /Foo /Type /Type /Pages /Count 90 >>").declaredPages).toBe(90);
    expect(scanPdfStructure("<< /Type /Pages /Foo /Type /X 1 /Count 90 >>").declaredPages).toBe(90);
    expect(scanPdfStructure("<< /Type /Pages /Count 90 /Count 1 >>").declaredPages).toBe(90);
  });

  test("text that only looks like a string does not split a dictionary", () => {
    expect(
      scanPdfStructure("stream ( endstream << /Type /Pages /X (a)) /Count 90 >>").declaredPages,
    ).toBe(90);
    expect(scanPdfStructure("stream ( endstream \\<< /Type /Page >>").pageObjects).toBe(1);
  });

  test("a comment between key and value counts as whitespace", () => {
    expect(scanPdfStructure("<< /Type %x\n/ObjStm >>").hasObjectStream).toBe(true);
    expect(scanPdfStructure("<< /Type /Pages /Count %x\r 12 >>").declaredPages).toBe(12);
  });

  test("a longer name that merely starts with ObjStm is not an object stream", () => {
    expect(scanPdfStructure("<< /Type /ObjStmX >>").hasObjectStream).toBe(false);
  });

  test("nesting deeper than 64 levels is reported as truncated", () => {
    const deep = `<< /Type /Pages ${"<< ".repeat(500)}${">> ".repeat(500)} /Count 6 >>`;
    expect(scanPdfStructure(deep).truncated).toBe(true);
    expect(
      scanPdfStructure(`<< /Type /Pages ${"<< ".repeat(10)}${">> ".repeat(10)} /Count 6 >>`),
    ).toMatchObject({
      truncated: false,
      declaredPages: 6,
    });
  });

  describe("comments and strings hide nothing", () => {
    test("a percent sign inside a string is no comment", () => {
      expect(scanPdfStructure("<< /Title (100%) /Type /Pages /Count 50 >>").declaredPages).toBe(50);
    });

    test("brackets inside a string between /Type and /Count do not move the frames", () => {
      expect(scanPdfStructure("<< /Type /Pages (<<) /Count 50 >>").declaredPages).toBe(50);
      expect(scanPdfStructure("<< /Type /Pages (>>) /Count 50 >>").declaredPages).toBe(50);
    });

    test("brackets inside a comment between /Type and /Count do not move the frames", () => {
      expect(scanPdfStructure("<< /Type /Pages % <<\n /Count 50 >>").declaredPages).toBe(50);
      expect(scanPdfStructure("<< /Type /Pages % >>\n /Count 50 >>").declaredPages).toBe(50);
    });

    test("a type named in a comment does not overwrite the type of the dictionary around it", () => {
      expect(scanPdfStructure("<< /Type /Pages % /Type /X\n /Count 8 >>").declaredPages).toBe(8);
    });

    test("a page and an object stream inside a comment still count", () => {
      const scan = scanPdfStructure("% << /Type /Page >> << /Type /ObjStm >>\n");
      expect(scan.pageObjects).toBe(1);
      expect(scan.hasObjectStream).toBe(true);
    });

    test("a page inside a string still counts", () => {
      expect(scanPdfStructure("(<< /Type /Page >>)").pageObjects).toBe(1);
    });

    test("balanced and escaped parentheses end the string at the right place", () => {
      expect(scanPdfStructure("<< /T (a (b) \\) c) /Type /Pages /Count 3 >>").declaredPages).toBe(
        3,
      );
    });

    test("a parenthesis inside a comment starts no string", () => {
      expect(scanPdfStructure("% (\n<< /Type /Pages /Count 4 >>").declaredPages).toBe(4);
    });

    test("a string that never closes still lets later dictionaries count", () => {
      expect(
        scanPdfStructure("( << /Type /Pages /Count 5 >> << /Type /Page >>").declaredPages,
      ).toBe(5);
    });
  });

  describe("brackets inside strings or comments make the attribution unreliable", () => {
    test("a count cut off from its type by a stray string and by a bracket in a real string still counts", () => {
      // The first paren opens a string in one pass; the bracket in the later string closes the
      // dictionary in the other one.
      const text = "stream ( endstream << /Type /Pages /Title (a) >> /X (b >> ) /Count 90 >>";
      expect(scanPdfStructure(text).declaredPages).toBe(90);
    });

    test("a bracket in a string behind a stray paren cannot hide the count", () => {
      const text = "stream ( endstream << /Type /Pages /X (>>) /Count 90 >>";
      expect(scanPdfStructure(text).declaredPages).toBe(90);
    });

    test("a signed or real count is read", () => {
      expect(scanPdfStructure("<< /Type /Pages /Count +90 >>").declaredPages).toBe(90);
      expect(scanPdfStructure("<< /Type /Pages /Count 90.0 >>").declaredPages).toBe(90);
      expect(scanPdfStructure("<< /Type /Pages /Count -90 >>").declaredPages).toBe(0);
    });

    test("without such brackets the count of another dictionary stays out", () => {
      const text = "<< /Type /Outlines /Count 90 /Title (a) >> << /Type /Pages /Count 3 >>";
      expect(scanPdfStructure(text).declaredPages).toBe(3);
    });
  });

  describe("work grows linearly with the input", () => {
    const decoyUnit = "/Type /Pages ";
    const decoyOf = (repeats: number): string => decoyUnit.repeat(repeats);

    test("many /Type /Pages without a closing bracket take at most one step per token and pass", () => {
      const text = decoyOf(300_000);
      const scan = scanPdfStructure(text);
      expect(scan.steps).toBeLessThanOrEqual(text.length);
      expect(scan.steps).toBe(300_000 * 2 * 2);
      expect(scan.declaredPages).toBe(0);
    });

    test("doubling the input doubles the steps", () => {
      const small = scanPdfStructure(decoyOf(50_000)).steps;
      const large = scanPdfStructure(decoyOf(100_000)).steps;
      expect(large).toBe(small * 2);
    });

    test("a real count behind a large decoy prefix is still found", () => {
      const scan = scanPdfStructure(`${decoyOf(200_000)}<< /Type /Pages /Count 7 >>`);
      expect(scan.declaredPages).toBe(7);
    });
  });
});
