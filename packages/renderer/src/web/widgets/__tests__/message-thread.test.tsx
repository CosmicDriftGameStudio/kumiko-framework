// MessageThread with its rows, html bodies and folding, plus ClampedText and MessageReader.
import { describe, expect, mock, test } from "bun:test";
import { fireEvent, render, screen } from "../../__tests__/test-utils.tsx";
import { ClampedText } from "../clamped-text.tsx";
import { MessageReader } from "../message-reader.tsx";
import { MessageThread } from "../message-thread.tsx";
import type { ThreadMessage } from "../message-types.ts";
import { stubsRestoredAfterEach } from "./_widget-stage.tsx";

const annaFirst: ThreadMessage = {
  id: "m1",
  author: "Anna Schneider",
  address: "a.schneider@mieter.test",
  direction: "incoming",
  timeLabel: "Mo 08:14",
  body: {
    kind: "text",
    text: "Guten Tag,\n\nseit gestern Abend ist meine Heizung komplett kalt.\nBitte melden.",
  },
};
const reply: ThreadMessage = {
  id: "m2",
  author: "Du",
  direction: "outgoing",
  timeLabel: "Mo 09:02",
  body: { kind: "text", text: "Der Monteur kommt am Dienstag zwischen 8 und 10 Uhr." },
};
const annaLast: ThreadMessage = {
  id: "m3",
  author: "Anna Schneider",
  address: "a.schneider@mieter.test",
  direction: "incoming",
  timeLabel: "Heute 09:41",
  body: {
    kind: "text",
    text: [
      "Der Monteur ist nicht gekommen.",
      "",
      "Am 12.03.2026 um 09:02 schrieb Du:",
      "> Der Monteur kommt am Dienstag.",
      "> Zwischen 8 und 10 Uhr.",
    ].join("\n"),
  },
  attachments: [
    {
      id: "a1",
      name: "thermometer-kinderzimmer.jpg",
      meta: "Foto, 1,2 MB",
      kind: "image",
      onOpen: () => {},
    },
  ],
};

const conversation = [annaFirst, reply, annaLast];

const htmlMail = (html: string): ThreadMessage => ({ ...annaLast, body: { kind: "html", html } });
const htmlFrames = () => screen.getAllByTitle("Anna Schneider");
const srcdoc = () => htmlFrames()[0]?.getAttribute("srcdoc") ?? "";

const stubProperty = stubsRestoredAfterEach();
function stubBoxHeights(scrollHeight: number, clientHeight: number): void {
  stubProperty(HTMLElement.prototype, "scrollHeight", { get: () => scrollHeight });
  stubProperty(HTMLElement.prototype, "clientHeight", { get: () => clientHeight });
}

describe("MessageThread", () => {
  test("older messages start as one-line rows, the last is open, and a click expands a row", () => {
    render(<MessageThread messages={conversation} />);
    const row = screen.getByTestId("message-row-m1");
    expect(row.textContent).toContain("Anna Schneider");
    expect(row.textContent).toContain(
      "Guten Tag, seit gestern Abend ist meine Heizung komplett kalt. Bitte melden.",
    );
    expect(row.textContent).not.toContain("\n");
    expect(row.textContent).toContain("Mo 08:14");
    screen.getByTestId("message-open-m3");
    expect(screen.queryByTestId("message-open-m1")).toBeNull();

    fireEvent.click(row);
    screen.getByTestId("message-open-m1");
    expect(screen.queryByTestId("message-row-m1")).toBeNull();
  });

  test("outgoing rows say Du with the reply icon, incoming rows carry no icon", () => {
    render(<MessageThread messages={conversation} />);
    const outgoingIcon = '[data-testid="message-outgoing-icon"]';
    const own = screen.getByTestId("message-row-m2");
    expect(own.textContent).toContain("Du");
    expect(own.querySelector(outgoingIcon)).not.toBeNull();
    expect(screen.getByTestId("message-row-m1").querySelector(outgoingIcon)).toBeNull();
  });

  test.each(["m1", "m2"])("the collapsed row %s is a button with a chevron and opens", (id) => {
    render(<MessageThread messages={conversation} />);
    const row = screen.getByTestId(`message-row-${id}`);
    expect(row.tagName).toBe("BUTTON");
    expect(row.querySelector('[data-testid="message-row-chevron"]')).not.toBeNull();
    fireEvent.click(row);
    screen.getByTestId(`message-open-${id}`);
  });

  test("quoted text is folded behind a button with the line count and toggles", () => {
    render(<MessageThread messages={[annaLast]} />);
    expect(screen.queryByTestId("message-quoted")).toBeNull();
    fireEvent.click(screen.getByText("Show quoted text (3 lines)"));
    expect(screen.getByTestId("message-quoted").textContent).toContain(
      "Der Monteur kommt am Dienstag.",
    );
    fireEvent.click(screen.getByText("Hide quoted text"));
    expect(screen.queryByTestId("message-quoted")).toBeNull();
  });

  test("shows author, address, time and attachment chips on the open message", () => {
    render(<MessageThread messages={[annaLast]} />);
    const open = screen.getByTestId("message-open-m3");
    expect(open.textContent).toContain("a.schneider@mieter.test");
    expect(open.textContent).toContain("Heute 09:41");
    screen.getByText("thermometer-kinderzimmer.jpg");
    screen.getByText("Foto, 1,2 MB");
  });

  test("showHeaders false drops author, address and time but keeps body and attachments", () => {
    render(<MessageThread messages={[annaLast]} showHeaders={false} />);
    expect(screen.queryByTestId("message-header-m3")).toBeNull();
    const open = screen.getByTestId("message-open-m3");
    expect(open.textContent).not.toContain("a.schneider@mieter.test");
    expect(open.textContent).toContain("Der Monteur ist nicht gekommen.");
    screen.getByText("thermometer-kinderzimmer.jpg");
  });

  describe("html bodies", () => {
    const htmlMessage = htmlMail(
      "<p>Der Monteur ist <b>nicht</b> gekommen.</p>" +
        '<img src="https://tracker.example/pixel.png">' +
        '<blockquote type="cite"><p>Der Monteur kommt am Dienstag.</p></blockquote>',
    );

    test("a sandboxed iframe without scripts, its CSP blocks https images", () => {
      render(<MessageThread messages={[htmlMessage]} />);
      const [frame] = htmlFrames();
      expect(frame?.tagName).toBe("IFRAME");
      const sandbox = frame?.getAttribute("sandbox") ?? "";
      expect(sandbox.split(" ").sort()).toEqual([
        "allow-popups",
        "allow-popups-to-escape-sandbox",
        "allow-same-origin",
      ]);
      expect(sandbox).not.toContain("allow-scripts");
      expect(srcdoc()).toContain("default-src 'none'; style-src 'unsafe-inline'; img-src data:");
      expect(srcdoc()).not.toContain('https:"');
      expect(srcdoc()).not.toMatch(/img-src[^"]*https:/);
      expect(srcdoc()).toContain('<base target="_blank">');
      expect(srcdoc()).toContain("nicht");
      expect(srcdoc()).not.toContain("blockquote");
    });

    test("'Load images' reloads the frame with https images allowed", () => {
      render(<MessageThread messages={[htmlMessage]} />);
      const notice = screen.getByTestId("message-images-bar");
      expect(notice.textContent).toContain("HTML mail, shown sanitized. External images blocked.");
      const action = screen.getByText("Load images");
      expect(action.tagName).toBe("BUTTON");
      expect(action.className).toContain("text-primary");
      expect(action.className).toContain("underline");
      fireEvent.click(action);
      expect(srcdoc()).toContain("img-src data: https: http:");
      expect(screen.queryByTestId("message-images-bar")).toBeNull();
    });

    test("blocked images are hidden instead of a broken frame; allowed images are not", () => {
      const { unmount } = render(<MessageThread messages={[htmlMessage]} />);
      expect(srcdoc()).toContain('img:not([src^="data:"]){display:none}');
      unmount();
      render(<MessageThread messages={[htmlMessage]} remoteImages="allowed" />);
      expect(srcdoc()).not.toContain("display:none");
    });

    test("sanitized tables have no outer border and thin row dividers", () => {
      const table = '<table border="1"><tr><td>Heizung</td><td>468,00</td></tr></table>';
      render(<MessageThread messages={[htmlMail(table)]} />);
      expect(srcdoc()).toContain("table{border-collapse:collapse;border:0}");
      expect(srcdoc()).toContain("td,th{border:0;border-top:1px solid color-mix");
    });

    test("remoteImages=allowed skips the bar", () => {
      render(<MessageThread messages={[htmlMessage]} remoteImages="allowed" />);
      expect(screen.queryByTestId("message-images-bar")).toBeNull();
      expect(srcdoc()).toContain("img-src data: https: http:");
    });

    test("no bar when the html has no external images", () => {
      render(<MessageThread messages={[htmlMail("<p>Nur Text</p>")]} />);
      expect(screen.queryByTestId("message-images-bar")).toBeNull();
    });

    test("the html quote sits behind its own toggle", () => {
      render(<MessageThread messages={[htmlMessage]} />);
      expect(htmlFrames()).toHaveLength(1);
      fireEvent.click(screen.getByText("Show quoted text (1 lines)"));
      expect(htmlFrames()).toHaveLength(2);
    });

    // Bodies as the inbound sanitizer leaves them: only the quote markers survive.
    test.each([
      [
        "Gmail",
        '<div>Danke!</div><div class="gmail_quote"><div>Am Mo schrieb Du:</div>' +
          '<blockquote class="gmail_quote"><p>Der Monteur kommt.</p></blockquote></div>',
      ],
      [
        "Apple Mail",
        '<div>Danke!</div><blockquote type="cite"><div>Am 12.03. schrieb Du:</div>' +
          "<div>Der Monteur kommt.</div></blockquote>",
      ],
      [
        "Outlook",
        '<div>Danke!</div><div id="appendonsend"></div>' +
          '<div id="divRplyFwdMsg">Von: Du</div><p>Der Monteur kommt.</p>',
      ],
    ])("folds the quote of a sanitized %s body", (_client, html) => {
      render(<MessageThread messages={[htmlMail(html)]} />);
      expect(htmlFrames()).toHaveLength(1);
      screen.getByText(/^Show quoted text \(\d+ lines\)$/);
    });

    test("the folded main part ends at the signature, no separator break or margin", () => {
      const html =
        '<div dir="ltr"><p>Danke!</p><p>Anna</p></div>\n<br><div class="gmail_quote">' +
        '<blockquote class="gmail_quote"><p>Der Monteur kommt.</p></blockquote></div>';
      render(<MessageThread messages={[htmlMail(html)]} />);
      expect(htmlFrames()).toHaveLength(1);
      expect(srcdoc()).toContain("<p>Anna</p></div></body>");
      expect(srcdoc()).toContain("body>:last-child,body>:last-child>:last-child{margin-bottom:0}");
    });
  });
});

describe("ClampedText", () => {
  test("shows the toggle only when the content overflows, and toggles", () => {
    stubBoxHeights(400, 200);
    render(<ClampedText lines={4}>lange Nachricht</ClampedText>);
    fireEvent.click(screen.getByText("Show more"));
    screen.getByText("Show less");
    fireEvent.click(screen.getByText("Show less"));
    screen.getByText("Show more");
  });

  test("a folded thread offers the whole mail, a plain thread keeps show more", () => {
    stubBoxHeights(400, 200);
    const { rerender } = render(
      <MessageThread messages={[reply, annaLast]} clampLines={4} foldOlderTogether />,
    );
    screen.getByText("Read the whole mail");
    rerender(<MessageThread messages={[reply, annaLast]} clampLines={4} />);
    screen.getByText("Show more");
  });

  test("a folded thread cuts an html mail short by height, a plain thread shows it whole", () => {
    stubBoxHeights(400, 90);
    const htmlLast = htmlMail("<p>Der Monteur ist <b>nicht</b> gekommen.</p>");
    const { rerender } = render(
      <MessageThread messages={[reply, htmlLast]} clampLines={4} foldOlderTogether />,
    );
    fireEvent.click(screen.getByText("Read the whole mail"));
    screen.getByText("Show less");
    rerender(<MessageThread messages={[reply, htmlLast]} clampLines={4} />);
    expect(screen.queryByText("Read the whole mail")).toBeNull();
    expect(screen.queryByText("Show more")).toBeNull();
  });

  test("short content gets no toggle", () => {
    stubBoxHeights(60, 60);
    render(<ClampedText lines={4}>kurz</ClampedText>);
    expect(screen.queryByText("Show more")).toBeNull();
  });
});

describe("MessageThread teaser on a folded thread", () => {
  const htmlWithTeaser: ThreadMessage = {
    ...htmlMail("<p>Der Monteur ist nicht gekommen.</p>"),
    teaser: "Der Monteur ist nicht gekommen, bitte melden.",
  };

  test("the teaser and a whole-mail button replace the html body until a click", () => {
    const { container } = render(
      <MessageThread messages={[reply, htmlWithTeaser]} clampLines={4} foldOlderTogether />,
    );
    expect(screen.getByTestId("message-teaser").textContent).toBe(
      "Der Monteur ist nicht gekommen, bitte melden.",
    );
    expect(container.querySelector("iframe")).toBeNull();
    fireEvent.click(screen.getByText("Read the whole mail"));
    expect(container.querySelector("iframe")).not.toBeNull();
    expect(screen.queryByTestId("message-teaser")).toBeNull();
    expect(screen.queryByText("Read the whole mail")).toBeNull();
  });

  test("without a teaser, or with an empty one, the body behaves as before", () => {
    const { container, rerender } = render(
      <MessageThread
        messages={[reply, { ...htmlWithTeaser, teaser: undefined }]}
        clampLines={4}
        foldOlderTogether
      />,
    );
    expect(screen.queryByTestId("message-teaser")).toBeNull();
    expect(container.querySelector("iframe")).not.toBeNull();
    rerender(
      <MessageThread
        messages={[reply, { ...htmlWithTeaser, teaser: "" }]}
        clampLines={4}
        foldOlderTogether
      />,
    );
    expect(screen.queryByTestId("message-teaser")).toBeNull();
  });

  test("a plain thread ignores the teaser", () => {
    const { container } = render(<MessageThread messages={[reply, htmlWithTeaser]} />);
    expect(screen.queryByTestId("message-teaser")).toBeNull();
    expect(container.querySelector("iframe")).not.toBeNull();
  });
});

describe("MessageReader", () => {
  const tabs = [
    { id: "att1", label: "Anhang 1: Vertrag.pdf", render: () => <p>PDF-Vorschau Vertrag</p> },
  ];

  test("without attachment tabs there is no tab bar", () => {
    render(<MessageReader thread={{ messages: [annaLast] }} />);
    expect(screen.queryByRole("tablist")).toBeNull();
    screen.getByTestId("message-thread");
  });

  test("with tabs it starts on the mail and switches uncontrolled", () => {
    const onTabChange = mock(() => {});
    render(
      <MessageReader
        thread={{ messages: [annaLast] }}
        attachmentTabs={tabs}
        onTabChange={onTabChange}
      />,
    );
    screen.getByRole("tablist");
    screen.getByTestId("message-thread");
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Anhang 1: Vertrag.pdf" }));
    fireEvent.click(screen.getByRole("tab", { name: "Anhang 1: Vertrag.pdf" }));
    screen.getByText("PDF-Vorschau Vertrag");
    expect(screen.queryByTestId("message-thread")).toBeNull();
    expect(onTabChange).toHaveBeenCalledWith("att1");
  });

  test("activeTabId controls the shown tab", () => {
    render(
      <MessageReader thread={{ messages: [annaLast] }} attachmentTabs={tabs} activeTabId="att1" />,
    );
    screen.getByText("PDF-Vorschau Vertrag");
  });
});

describe("MessageThread layout details", () => {
  test("the open message header keeps name, email and date on one non-wrapping line", () => {
    render(<MessageThread messages={[annaLast]} />);
    const header = screen.getByTestId("message-header-m3");
    expect(header.className).not.toContain("flex-wrap");
    expect(header.children[0]?.className).toContain("whitespace-nowrap");
    expect(header.textContent).toBe("Anna Schneidera.schneider@mieter.testHeute 09:41");
  });

  test("reader attachment tabs show icon and detail text, counts stay plain", () => {
    render(
      <MessageReader
        thread={{ messages: [annaLast] }}
        attachmentTabs={[
          {
            id: "att1",
            label: "Mietvertrag.pdf",
            detail: "4 Seiten",
            icon: <svg data-testid="pdf-icon" />,
            render: () => <p>PDF</p>,
          },
        ]}
      />,
    );
    const tab = screen.getByRole("tab", { name: /Mietvertrag\.pdf/ });
    expect(tab.textContent).toContain("4 Seiten");
    expect(tab.querySelector('[data-testid="pdf-icon"]')).not.toBeNull();
    expect(screen.getByRole("tablist").className).toContain("h-10");
  });
});

describe("MessageThread folded older messages", () => {
  test("foldOlderTogether: one toggle for the older messages, a click lists them", () => {
    render(<MessageThread messages={conversation} foldOlderTogether />);
    expect(screen.queryByTestId("message-row-m1")).toBeNull();
    expect(screen.queryByTestId("message-row-m2")).toBeNull();
    screen.getByTestId("message-open-m3");
    fireEvent.click(screen.getByText("2 earlier mails"));
    screen.getByTestId("message-row-m1");
    screen.getByTestId("message-row-m2");
    expect(screen.queryByTestId("message-thread-earlier")).toBeNull();
  });

  test("one older message gets the singular toggle, a single message none", () => {
    const { rerender } = render(<MessageThread messages={[reply, annaLast]} foldOlderTogether />);
    screen.getByText("1 earlier mail");
    rerender(<MessageThread messages={[annaLast]} foldOlderTogether />);
    expect(screen.queryByTestId("message-thread-earlier")).toBeNull();
  });
});

describe("MessageThread attachments on a folded thread", () => {
  const withThumbnail: ThreadMessage = {
    ...annaLast,
    attachments: [
      {
        id: "a1",
        name: "vertrag.pdf",
        meta: "PDF, 4 Seiten",
        kind: "pdf",
        href: "/files/vertrag.pdf",
        thumbnailUrl: "/thumbs/vertrag.png",
      },
    ],
  };

  test("foldOlderTogether shows the last mail's attachments as cards after the frame", () => {
    render(<MessageThread messages={[reply, withThumbnail]} foldOlderTogether />);
    const attachments = screen.getByTestId("message-thread-attachments");
    expect(attachments.textContent).toContain("vertrag.pdf");
    expect(attachments.textContent).toContain("View original");
    expect(screen.getByTestId("message-thread").contains(attachments)).toBe(false);
    expect(screen.getByTestId("message-open-m3").textContent).not.toContain("vertrag.pdf");
  });

  test("without foldOlderTogether the attachments stay chips inside the sheet", () => {
    render(<MessageThread messages={[reply, withThumbnail]} />);
    expect(screen.queryByTestId("message-thread-attachments")).toBeNull();
    expect(screen.getByTestId("message-open-m3").textContent).toContain("vertrag.pdf");
    expect(screen.queryByText("View original")).toBeNull();
  });
});
