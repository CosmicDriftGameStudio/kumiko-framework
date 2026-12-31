import type { LocaleResolver } from "../headless/index.ts";

export function createSwitchableLocaleResolver(
  initial: string,
): LocaleResolver & { setLocale(locale: string): void } {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    translate: (key: string) => key,
    locale: () => current,
    timeZone: () => "UTC",
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setLocale: (next: string) => {
      current = next;
      for (const listener of listeners) listener();
    },
  };
}
