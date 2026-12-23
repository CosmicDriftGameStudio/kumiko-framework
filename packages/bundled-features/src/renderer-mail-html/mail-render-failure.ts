import { RendererError } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import { describeError } from "./document-kit.ts";

export function renderFailure(what: string, e: unknown): RendererError {
  return new RendererError(`renderer-mail-html: ${what} — ${describeError(e)}`, "other");
}

export function rendering<T>(what: string, work: () => T): T {
  try {
    return work();
  } catch (e) {
    throw renderFailure(what, e);
  }
}

export async function resolving<T>(what: string, work: () => T | Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    throw renderFailure(what, e);
  }
}
