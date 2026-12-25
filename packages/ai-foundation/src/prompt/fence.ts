function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Wraps untrusted text in `<tag>` and neutralises any tag of the same name inside it, so the text cannot close the fence early. */
export function fenceAsData(content: string, tag: string): string {
  const tagPattern = new RegExp(`<(?=\\s*/?\\s*${escapeRegExp(tag)}(?![\\w-]))`, "gi");
  return `<${tag}>\n${content.replace(tagPattern, "&lt;")}\n</${tag}>`;
}
