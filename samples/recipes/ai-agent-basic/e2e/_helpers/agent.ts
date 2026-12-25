import type { Page } from "@playwright/test";

export const CLOSE_TOOL = "service_desk_ticket_close";
export const REPLY_TOOL = "service_desk_ticket_reply";
export const READ_TOOL = "get_ticket";

export async function openAgent(page: Page): Promise<void> {
  await page.getByTestId("ai-agent-trigger").click();
  await page.getByTestId("ai-agent-layer").waitFor({ state: "visible" });
}

const INPUT_PLACEHOLDER = {
  de: "Frag oder sag, was zu tun ist",
  en: "Ask or say what needs doing",
} as const;

export async function sendPromptIn(
  page: Page,
  locale: keyof typeof INPUT_PLACEHOLDER,
  prompt: string,
): Promise<void> {
  await page.getByPlaceholder(INPUT_PLACEHOLDER[locale]).fill(prompt);
  await page.getByTestId("ai-agent-send").click();
}

export async function sendPrompt(page: Page, prompt: string): Promise<void> {
  await page.getByPlaceholder(INPUT_PLACEHOLDER.en).fill(prompt);
  await page.getByTestId("ai-agent-send").click();
}
