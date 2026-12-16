const MAX_NAME_LENGTH = 200;
const STORE_NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;

/** A store name is one plain file name: no separators, no dot at the start (temporary files start with one). */
export function isValidStoreName(name: string): boolean {
  return name.length <= MAX_NAME_LENGTH && STORE_NAME.test(name);
}

export function assertValidStoreName(name: string): void {
  if (!isValidStoreName(name)) throw new Error(`Invalid file store name: ${JSON.stringify(name)}`);
}
