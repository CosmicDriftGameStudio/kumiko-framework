import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, renderHook } from "@testing-library/react";
import { HANDBOOK_LINK_PREFIX } from "../constants.ts";
import { useHandbookHashLinks } from "../use-handbook-hash-links.ts";

const scrollIntoView = mock(() => {});

beforeEach(() => {
  scrollIntoView.mockClear();
  window.location.hash = "";
  document.body.innerHTML = '<h2 id="section"></h2>';
  const heading = document.getElementById("section");
  if (heading) heading.scrollIntoView = scrollIntoView;
});

afterEach(() => {
  document.body.innerHTML = "";
});

async function clickLink(href: string): Promise<void> {
  await act(async () => {
    window.location.hash = href;
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("useHandbookHashLinks", () => {
  test("the same anchor link of the open page scrolls every time it is clicked", async () => {
    renderHook(() =>
      useHandbookHashLinks({
        currentGuideId: "guide-a",
        loadedGuideId: "guide-a",
        openGuide: () => {},
      }),
    );
    const link = `${HANDBOOK_LINK_PREFIX}guide-a/section`;

    await clickLink(link);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    await clickLink(link);
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
  });
});
