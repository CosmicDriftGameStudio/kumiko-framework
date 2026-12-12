const CONTRACT_BLOCK = /export type CorePrimitives = \{([\s\S]*?)\n\};/;
const CONTRACT_KEY = /^\s+readonly (\w+)\??:/gm;
const REGISTRY_BODY = /createNativePrimitives\([^)]*\)[^{]*\{\s*return \{([\s\S]*?)\n\s*\};/;
const PLACEHOLDER_CALL = /^createPlaceholder\s*(<[^>]*>)?\s*\(/;
const PLACEHOLDER_BINDING = /\b(?:const|let)\s+(\w+)\s*=\s*createPlaceholder\s*(?:<[^>]*>)?\s*\(/g;
const REGISTRY_ENTRY = /^\s+(\w+):\s*(\S.*?),?\s*$/gm;

export function contractNames(source: string): string[] {
  const block = CONTRACT_BLOCK.exec(source)?.[1] ?? "";
  return [...block.matchAll(CONTRACT_KEY)].flatMap((m) => (m[1] === undefined ? [] : [m[1]]));
}

export function nativeNames(source: string): Set<string> {
  const body = REGISTRY_BODY.exec(source)?.[1] ?? "";
  const bound = new Set<string>();
  const placeholderBindings = new Set(
    [...source.matchAll(PLACEHOLDER_BINDING)].flatMap((m) => (m[1] === undefined ? [] : [m[1]])),
  );
  for (const m of body.matchAll(REGISTRY_ENTRY)) {
    const [, name, value] = m;
    if (name === undefined || value === undefined) continue;
    if (PLACEHOLDER_CALL.test(value) || placeholderBindings.has(value)) continue;
    bound.add(name);
  }
  return bound;
}
