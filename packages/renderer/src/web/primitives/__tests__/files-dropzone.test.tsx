import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { act, fireEvent, waitFor } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { createSessionEndedSignal, SessionEndedSignalProvider } from "../../../index.ts";
import { render } from "../../__tests__/test-utils.tsx";
import { FilesDropzoneInput } from "../files-dropzone.tsx";

const SCREEN = "rental:screen:upload-standard-layout";

type Reply = { readonly status: number; readonly body: Record<string, unknown> };

let nextReplies: Reply[];
let requests: FormData[];

beforeEach(() => {
  nextReplies = [];
  requests = [];
  spyOn(globalThis, "fetch").mockImplementation((async (_url: unknown, init?: RequestInit) => {
    requests.push(init?.body as FormData);
    const reply = nextReplies.shift() ?? { status: 201, body: { id: crypto.randomUUID() } };
    return new Response(JSON.stringify(reply.body), { status: reply.status });
  }) as typeof fetch);
});

afterEach(() => {
  (globalThis.fetch as unknown as { mockRestore(): void }).mockRestore();
});

function Harness({
  maxCount,
  onValue,
  resetRef,
  initial = [],
}: {
  readonly initial?: readonly string[];
  readonly maxCount?: number;
  readonly onValue: (value: readonly string[]) => void;
  readonly resetRef: { current: () => void };
}): ReactNode {
  const [value, setValue] = useState<readonly string[]>(initial);
  resetRef.current = () => setValue([]);
  return (
    <FilesDropzoneInput
      id="belege"
      testId="zone"
      value={value}
      onChange={(next) => {
        setValue(next);
        onValue(next);
      }}
      accept={["pdf", "png"]}
      {...(maxCount !== undefined && { maxCount })}
      uploadActionForm={SCREEN}
      fieldName="belege"
    />
  );
}

function pick(files: readonly File[]): void {
  const input = document.querySelector('[data-testid="zone-input"]') as HTMLInputElement;
  Object.defineProperty(input, "files", { value: files, configurable: true });
  fireEvent.change(input);
}

const pdf = (name: string) => new File(["%PDF"], name, { type: "application/pdf" });

function mount(maxCount?: number, initial?: readonly string[]) {
  const values: (readonly string[])[] = [];
  const resetRef = { current: () => {} };
  const utils = render(
    <Harness
      onValue={(v) => values.push(v)}
      resetRef={resetRef}
      {...(initial !== undefined && { initial })}
      {...(maxCount !== undefined && { maxCount })}
    />,
  );
  return { ...utils, values, resetRef };
}

describe("FilesDropzoneInput", () => {
  test("the size limit hint spaces number and unit", () => {
    const { getByText } = render(
      <FilesDropzoneInput
        id="belege"
        testId="zone"
        value={[]}
        onChange={() => {}}
        maxSize="10MB"
        uploadActionForm={SCREEN}
        fieldName="belege"
      />,
    );
    getByText(/up to 10 MB per file/);
  });

  test("uploads to the actionForm screen (not an entityType) and collects every id of the batch", async () => {
    const { values } = mount();
    nextReplies = [
      { status: 201, body: { id: "id-a" } },
      { status: 201, body: { id: "id-b" } },
    ];

    pick([pdf("a.pdf"), pdf("b.pdf")]);

    await waitFor(() => expect(values.at(-1)).toEqual(["id-a", "id-b"]));
    for (const body of requests) {
      expect(body.get("actionForm")).toBe(SCREEN);
      expect(body.get("fieldName")).toBe("belege");
      expect(body.has("entityType")).toBe(false);
    }
  });

  test("removing a row drops its id from the value", async () => {
    const { values, getAllByTestId, queryByText } = mount();
    nextReplies = [
      { status: 201, body: { id: "id-a" } },
      { status: 201, body: { id: "id-b" } },
    ];
    pick([pdf("a.pdf"), pdf("b.pdf")]);
    await waitFor(() => expect(values.at(-1)).toEqual(["id-a", "id-b"]));

    fireEvent.click(getAllByTestId("zone-remove")[0] as HTMLElement);

    await waitFor(() => expect(values.at(-1)).toEqual(["id-b"]));
    expect(queryByText("a.pdf")).toBeNull();
  });

  test("files already in the value show a row that can be removed", async () => {
    const { values, getAllByTestId, queryByText, getByText } = mount(undefined, [
      "id-old-1",
      "id-old-2",
    ]);
    getByText("id-old-1");
    expect(getAllByTestId("zone-row")).toHaveLength(2);

    fireEvent.click(getAllByTestId("zone-remove")[0] as HTMLElement);

    await waitFor(() => expect(values.at(-1)).toEqual(["id-old-2"]));
    expect(queryByText("id-old-1")).toBeNull();
  });

  test("a FileRef id the server has no meta for shows a fallback text instead of an endless placeholder", async () => {
    const fileId = crypto.randomUUID();
    (globalThis.fetch as unknown as { mockRestore(): void }).mockRestore();
    spyOn(globalThis, "fetch").mockImplementation(
      (async () => new Response(JSON.stringify({ files: [] }))) as unknown as typeof fetch,
    );
    const { getByText, queryByText } = mount(undefined, [fileId]);
    await waitFor(() => getByText("File no longer available"));
    expect(queryByText("…")).toBeNull();
  });

  test("an existing FileRef id shows its file name, not the id", async () => {
    const fileId = crypto.randomUUID();
    (globalThis.fetch as unknown as { mockRestore(): void }).mockRestore();
    spyOn(globalThis, "fetch").mockImplementation(
      (async () =>
        new Response(
          JSON.stringify({ files: [{ id: fileId, fileName: "Mietvertrag.pdf" }] }),
        )) as unknown as typeof fetch,
    );
    const { getByText, queryByText } = mount(undefined, [fileId]);
    await waitFor(() => getByText("Mietvertrag.pdf"));
    expect(queryByText(fileId)).toBeNull();
  });

  test("an upload next to existing files adds one row, not a duplicate id row", async () => {
    const { values, getAllByTestId } = mount(undefined, ["id-old"]);
    nextReplies = [{ status: 201, body: { id: "id-new" } }];
    pick([pdf("a.pdf")]);
    await waitFor(() => expect(values.at(-1)).toEqual(["id-old", "id-new"]));
    await waitFor(() => expect(getAllByTestId("zone-row")).toHaveLength(2));
  });

  test("an external reset clears the value and every row", async () => {
    const { values, resetRef, queryByText, getByText } = mount();
    pick([pdf("a.pdf")]);
    await waitFor(() => expect(values.at(-1)).toHaveLength(1));
    getByText("a.pdf");

    act(() => resetRef.current());

    await waitFor(() => expect(queryByText("a.pdf")).toBeNull());
  });

  test("a server error code shows translated text, not the server string, and adds no id", async () => {
    const { values, getByText, queryByText } = mount();
    nextReplies = [
      { status: 400, body: { error: "file_too_large: 12 MB exceeds the 10 MB limit" } },
    ];

    pick([pdf("huge.pdf")]);

    await waitFor(() => getByText("File is too large"));
    expect(queryByText(/12 MB/)).toBeNull();
    expect(values).toEqual([]);
  });

  test("a file of the wrong type is refused on the client with the type message", async () => {
    const { getByText } = mount();

    pick([new File(["x"], "Mietvertrag.docx")]);

    await waitFor(() => getByText("File type not allowed"));
    expect(requests).toEqual([]);
  });

  test("maxCount refuses further files", async () => {
    const { values, getByText } = mount(1);

    pick([pdf("a.pdf"), pdf("b.pdf")]);

    await waitFor(() => getByText("At most 1 files"));
    expect(values.at(-1)).toHaveLength(1);
    expect(requests).toHaveLength(1);
  });
});

describe("FilesDropzoneInput — ended session", () => {
  function mountWithSignal() {
    const signal = createSessionEndedSignal();
    let notified = 0;
    signal.subscribe(() => {
      notified += 1;
    });
    const utils = render(
      <SessionEndedSignalProvider signal={signal}>
        <Harness onValue={() => {}} resetRef={{ current: () => {} }} />
      </SessionEndedSignalProvider>,
    );
    return { ...utils, notifiedCount: () => notified };
  }

  test("401 unauthenticated notifies the session-ended signal", async () => {
    const { notifiedCount } = mountWithSignal();
    nextReplies = [
      {
        status: 401,
        body: { error: "unauthenticated: sign in to upload files", code: "unauthenticated" },
      },
    ];

    pick([pdf("a.pdf")]);

    await waitFor(() => expect(notifiedCount()).toBe(1));
  });

  test("403 forbidden does not", async () => {
    const { container, notifiedCount } = mountWithSignal();
    nextReplies = [{ status: 403, body: { error: "forbidden: no access to this form" } }];

    pick([pdf("a.pdf")]);

    await waitFor(() => expect(container.querySelector("[data-testid=zone-row]")).not.toBeNull());
    expect(notifiedCount()).toBe(0);
  });
});
