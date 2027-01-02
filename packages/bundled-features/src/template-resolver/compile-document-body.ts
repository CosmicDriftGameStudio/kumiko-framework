import type { TemplateVariableDef, TemplateVariables } from "@cosmicdrift/kumiko-framework/engine";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import type { Element as ScanElement } from "happy-dom";
import { isResourceImageContentType } from "../shared/index.ts";
import { applyDocumentPrintStyles } from "./compile-document-styles.ts";
import { applyMailInlineStyles, mailLinkStyle } from "./compile-mail-styles.ts";
import { rewriteStepsBlock } from "./compile-steps-block.ts";
import { conditionScopeElement, withParsedDocument } from "./document-sanitizer.ts";
import { readDocumentImageColumns } from "./web/document-images.ts";
import {
  DOCUMENT_CONDITION_ATTRIBUTE,
  type DocumentDateStyle,
  isAllowedDocumentUrlHref,
  isDocumentPlaceholderHref,
  isDocumentReferenceName,
  isDocumentResourceKey,
  readDocumentDateStyle,
} from "./web/document-schema.ts";

// Private-use characters mark where a Handlebars expression goes. Author text
// is scrubbed of them first and every `{`/`}` is entity-encoded before the
// markers are swapped for real expressions, so the only Handlebars syntax in
// the output is the syntax this module wrote.
const EXPRESSION_OPEN = "\uE000";
const EXPRESSION_CLOSE = "\uE001";
const MARKER_PATTERN = /\uE000(\d+)\uE001/g;

type RowScope = { readonly listName: string; readonly itemFields: TemplateVariables } | null;

type CompileState = {
  readonly variables: TemplateVariables;
  readonly expressions: string[];
  // richText spans that fill a whole block; their value brings its own paragraphs.
  readonly blockRichTextSpans: Set<ScanElement>;
};

function marker(state: CompileState, expression: string): string {
  state.expressions.push(expression);
  return `${EXPRESSION_OPEN}${state.expressions.length - 1}${EXPRESSION_CLOSE}`;
}

function ownVariable(variables: TemplateVariables, name: string): TemplateVariableDef | undefined {
  return Object.hasOwn(variables, name) ? variables[name] : undefined;
}

function itemFieldsOf(variables: TemplateVariables, listName: string): TemplateVariables | null {
  const def = ownVariable(variables, listName);
  return def?.type === "list" ? def.item : null;
}

function rowScopeOf(element: ScanElement, state: CompileState): RowScope {
  const listName = element.closest("tr[data-each]")?.getAttribute("data-each") ?? null;
  if (listName === null) return null;
  const itemFields = itemFieldsOf(state.variables, listName);
  return itemFields === null ? null : { listName, itemFields };
}

// A name a repeat row declares wins over a body variable of the same name.
function resolveReference(
  name: string,
  element: ScanElement,
  state: CompileState,
): { readonly path: string; readonly def: TemplateVariableDef | undefined } {
  const scope = rowScopeOf(element, state);
  if (scope !== null && ownVariable(scope.itemFields, name) !== undefined) {
    return { path: name, def: ownVariable(scope.itemFields, name) };
  }
  return {
    path: scope === null ? name : `@root.${name}`,
    def: ownVariable(state.variables, name),
  };
}

// The sanitized rich text value always consists of blocks; inside a line of
// other text it renders inline so no paragraph ends up inside a paragraph.
function valueExpression(
  path: string,
  def: TemplateVariableDef | undefined,
  isWholeBlock: boolean,
  dateStyle: DocumentDateStyle | null,
): string {
  switch (def?.type) {
    case "money":
      return `{{money ${path}}}`;
    case "date":
      return dateStyle === null ? `{{date ${path}}}` : `{{date ${path} dateStyle="${dateStyle}"}}`;
    case "percent":
      return `{{percent ${path}}}`;
    case "richText":
      return isWholeBlock ? `{{richText ${path}}}` : `{{richText ${path} inline=true}}`;
    default:
      return `{{${path}}}`;
  }
}

// Never interpolated as text: its value is a list of file ids or stage keys.
function isBlockOnlyVariable(def: TemplateVariableDef | undefined): boolean {
  return def?.type === "images" || def?.type === "steps";
}

function variableExpression(element: ScanElement, state: CompileState): string {
  const name = element.getAttribute("data-variable") ?? "";
  if (!isDocumentReferenceName(name)) return "";
  const { path, def } = resolveReference(name, element, state);
  if (isBlockOnlyVariable(def)) return "";
  const isWholeBlock = state.blockRichTextSpans.has(element);
  return marker(state, valueExpression(path, def, isWholeBlock, readDocumentDateStyle(element)));
}

function rewriteVariable(element: ScanElement, state: CompileState): void {
  element.replaceWith(element.ownerDocument.createTextNode(variableExpression(element, state)));
}

function surround(
  element: ScanElement,
  state: CompileState,
  { open, close }: { readonly open: string; readonly close: string },
): void {
  const document = element.ownerDocument;
  element.before(document.createTextNode(marker(state, open)));
  element.after(document.createTextNode(marker(state, close)));
}

// includeZero keeps an amount of 0.
function surroundWithCondition(element: ScanElement, state: CompileState, path: string): void {
  surround(element, state, { open: `{{#if ${path} includeZero=true}}`, close: "{{/if}}" });
}

const VARIABLE_ONLY_BLOCK_SELECTOR = "p, h1, h2, h3, h4";

function soleVariableName(block: ScanElement): string | null {
  const names = new Set(
    Array.from(block.querySelectorAll("span[data-variable]")).map(
      (span) => span.getAttribute("data-variable") ?? "",
    ),
  );
  const [name] = [...names];
  if (names.size !== 1 || name === undefined || !isDocumentReferenceName(name)) return null;
  const withoutVariables = block.cloneNode(true);
  for (const span of Array.from(withoutVariables.querySelectorAll("span[data-variable]"))) {
    span.remove();
  }
  const hasStaticContent =
    (withoutVariables.textContent ?? "").trim() !== "" ||
    withoutVariables.querySelector("img") !== null;
  return hasStaticContent ? null : name;
}

// A line that holds nothing but one optional placeholder would otherwise leave
// an empty paragraph (a visible gap) when the value is missing.
function wrapVariableOnlyBlock(block: ScanElement, state: CompileState): void {
  const name = soleVariableName(block);
  // skip: a line with static content or several placeholders stays as it is
  if (name === null) return;
  const { path, def } = resolveReference(name, block, state);
  // skip: only its own block renders it
  if (isBlockOnlyVariable(def)) return;
  const host =
    def?.type === "richText" && block.tagName === "P" ? richTextBlockHost(block, state) : block;
  surroundWithCondition(host, state, path);
}

// A paragraph cannot hold the paragraphs of a rich text value, a div can; it
// keeps the paragraph's attributes so alignment and size still apply.
function richTextBlockHost(paragraph: ScanElement, state: CompileState): ScanElement {
  const host = paragraph.ownerDocument.createElement("div");
  for (const attribute of Array.from(paragraph.attributes)) {
    host.setAttribute(attribute.name, attribute.value ?? "");
  }
  for (const span of Array.from(paragraph.querySelectorAll("span[data-variable]"))) {
    state.blockRichTextSpans.add(span);
  }
  host.append(...Array.from(paragraph.childNodes));
  paragraph.replaceWith(host);
  return host;
}

function placeholderHref(name: string, element: ScanElement, state: CompileState): string {
  if (!isDocumentReferenceName(name)) return "#";
  const { path, def } = resolveReference(name, element, state);
  return isBlockOnlyVariable(def) ? "#" : marker(state, `{{link ${path}}}`);
}

function rewriteLink(element: ScanElement, state: CompileState): void {
  const href = element.getAttribute("href") ?? "";
  if (isDocumentPlaceholderHref(href)) {
    element.setAttribute("href", placeholderHref(href.slice(2, -2), element, state));
  } else if (!isAllowedDocumentUrlHref(href)) {
    element.setAttribute("href", "#");
  }
}

function rewriteRepeatRow(row: ScanElement, state: CompileState): void {
  const listName = row.getAttribute("data-each") ?? "";
  if (itemFieldsOf(state.variables, listName) === null || !isDocumentReferenceName(listName)) {
    row.remove();
    // skip: a repeat over something that is not a declared list renders no row
    return;
  }
  surround(row, state, { open: `{{#each ${listName}}}`, close: "{{/each}}" });
  row.removeAttribute("data-each");
  row.removeAttribute("data-repeat-header");
}

function rewriteConditionalBlock(block: ScanElement, state: CompileState): void {
  const name = block.getAttribute(DOCUMENT_CONDITION_ATTRIBUTE) ?? "";
  block.removeAttribute(DOCUMENT_CONDITION_ATTRIBUTE);
  if (!isDocumentReferenceName(name)) {
    block.remove();
    // skip: a condition on a name that cannot be a variable never shows
    return;
  }
  const { path } = resolveReference(name, conditionScopeElement(block), state);
  surroundWithCondition(block, state, path);
}

function stripActiveContent(element: ScanElement): void {
  for (const attribute of Array.from(element.attributes)) {
    if (/^on/i.test(attribute.name)) element.removeAttribute(attribute.name);
  }
}

function neutralizeBraces(html: string): string {
  return html.replace(/[{}]/g, (brace) => (brace === "{" ? "&#123;" : "&#125;"));
}

// One entry of an images variable: a bare fileRefId or an object with an optional caption.
export type DocumentImageEntry = { readonly fileRefId: string; readonly caption?: string };

export type DocumentImageValue = string | DocumentImageEntry;

export type DocumentRecordImage = { readonly src: string; readonly caption?: string };

const MAX_IMAGE_CAPTION_LENGTH = 200;
const DEFAULT_IMAGE_COLUMNS = "2";

function imageEntryOf(value: unknown): DocumentImageEntry | null {
  if (typeof value === "string") return { fileRefId: value };
  if (!isPlainObject(value) || typeof value["fileRefId"] !== "string") return null;
  const caption = value["caption"];
  return typeof caption === "string" && caption.trim() !== ""
    ? { fileRefId: value["fileRefId"], caption }
    : { fileRefId: value["fileRefId"] };
}

// Invalid entries drop silently; a single string value stays valid.
export function documentImageEntriesOf(value: unknown): readonly DocumentImageEntry[] {
  const entries = Array.isArray(value) ? value : [value];
  return entries.flatMap((entry) => {
    const parsed = imageEntryOf(entry);
    return parsed === null ? [] : [parsed];
  });
}

export type CompileDocumentBodyOptions = {
  // Returns the src for an `img[data-resource]` key; undefined drops the image.
  readonly resourceSrc?: (key: string) => string | undefined;
  // Mail clients ignore document CSS, so a full-width logo needs an inline width cap.
  readonly resourceImageMaxWidthPx?: number;
  // Keeps a square logo in a mail header from growing to the full width cap.
  readonly resourceImageMaxHeightPx?: number;
  // Mail clients ignore document CSS, so mail turns data-align into an inline style.
  readonly alignmentAsInlineStyle?: boolean;
  // Same reason: a[data-button] only looks like a button through editor/print CSS.
  readonly buttonAsInlineStyle?: boolean;
  // Same reason: cell padding and table width only exist in editor/print CSS, so without
  // inline styles a mail table renders its cells flush against each other.
  readonly tableAsInlineStyle?: boolean;
  // Replaces the default button look; only values from the layout appearance belong here.
  readonly buttonInlineStyle?: string;
  // Plain links in a mail would show the client default blue; this brand color is written inline.
  readonly linkColor?: string;
  // Mail clients ignore document CSS, so headings get their size and weight inline.
  readonly headingAsInlineStyle?: boolean;
  // Bar color of reached stages in a steps block; ignored unless it is a #rrggbb hex.
  readonly stepsColor?: string;
  // Data URIs of the record's images for the images block bound to `variable`.
  readonly recordImagesSrc?: (variable: string) => readonly DocumentRecordImage[];
  // Previews and drafts never read the record's files; each images block shows one neutral box.
  readonly recordImagesPlaceholder?: boolean;
};

const IMAGES_PLACEHOLDER_STYLE = "height:96px;margin:8px 0;border-radius:4px;background:#e5e7eb";

function collectUniqueValidAttributes(
  html: string,
  selector: string,
  attribute: string,
  isValid: (value: string) => boolean,
): readonly string[] {
  return withParsedDocument(html, (root) => {
    const values = Array.from(
      root.querySelectorAll(selector),
      (element) => element.getAttribute(attribute) ?? "",
    );
    return [...new Set(values.filter(isValid))];
  });
}

// Unique valid resource keys in document order.
export function collectDocumentResourceKeys(html: string): readonly string[] {
  return collectUniqueValidAttributes(
    html,
    "img[data-resource]",
    "data-resource",
    isDocumentResourceKey,
  );
}

// Unique valid names of the images blocks in document order.
export function collectDocumentImageVariables(html: string): readonly string[] {
  return collectUniqueValidAttributes(
    html,
    "div[data-images]",
    "data-images",
    isDocumentReferenceName,
  );
}

function showImagesPlaceholder(element: ScanElement, columns: string | null): void {
  element.setAttribute("class", "kumiko-doc-image-placeholder");
  const widthStyle = `;width:${Math.floor(100 / Number(columns ?? DEFAULT_IMAGE_COLUMNS))}%`;
  element.setAttribute("style", `${IMAGES_PLACEHOLDER_STYLE}${widthStyle}`);
}

function recordImageElement(
  container: ScanElement,
  { src, caption }: DocumentRecordImage,
): ScanElement {
  const document = container.ownerDocument;
  const image = document.createElement("img");
  image.setAttribute("src", src);
  const text = caption?.trim().slice(0, MAX_IMAGE_CAPTION_LENGTH) ?? "";
  image.setAttribute("alt", text);
  if (text === "") return image;
  const figure = document.createElement("figure");
  figure.setAttribute("class", "kumiko-doc-image");
  const figcaption = document.createElement("figcaption");
  figcaption.append(document.createTextNode(text));
  figure.append(image, figcaption);
  return figure;
}

function rewriteImagesBlock(
  element: ScanElement,
  state: CompileState,
  options: CompileDocumentBodyOptions,
): void {
  const name = element.getAttribute("data-images") ?? "";
  const declared =
    isDocumentReferenceName(name) && ownVariable(state.variables, name)?.type === "images";
  if (!declared) {
    element.remove();
    // skip: an images block bound to anything but a declared images variable renders nothing
    return;
  }
  const columns = readDocumentImageColumns(element.getAttribute("data-image-columns"));
  element.removeAttribute("data-images");
  element.removeAttribute("data-image-columns");
  if (options.recordImagesPlaceholder === true) {
    showImagesPlaceholder(element, columns);
    // skip: preview and drafts never resolve record images
    return;
  }
  element.setAttribute("class", "kumiko-doc-images");
  if (columns !== null) {
    element.setAttribute("style", `grid-template-columns:repeat(${columns},1fr)`);
  }
  for (const image of options.recordImagesSrc?.(name) ?? []) {
    element.append(recordImageElement(element, image));
  }
}

export function toResourceDataUri(contentType: string, bytes: Uint8Array): string {
  if (!isResourceImageContentType(contentType)) {
    throw new Error(`resource content type "${contentType}" cannot be embedded as an image`);
  }
  return `data:${contentType};base64,${Buffer.from(bytes).toString("base64")}`;
}

function rewriteResourceImage(element: ScanElement, options: CompileDocumentBodyOptions): void {
  const key = element.getAttribute("data-resource") ?? "";
  const src = isDocumentResourceKey(key) ? options.resourceSrc?.(key) : undefined;
  if (src === undefined) {
    element.remove();
    // skip: an unresolved resource key drops the image
    return;
  }
  element.setAttribute("src", src);
  element.removeAttribute("data-resource");
  const { resourceImageMaxWidthPx: maxWidthPx, resourceImageMaxHeightPx: maxHeightPx } = options;
  const caps = [
    ...(maxWidthPx === undefined ? [] : [`max-width:${maxWidthPx}px`]),
    ...(maxHeightPx === undefined ? [] : [`max-height:${maxHeightPx}px;width:auto`]),
  ];
  if (caps.length > 0) element.setAttribute("style", `${caps.join(";")};height:auto`);
}

function forEachMatch(
  root: ScanElement,
  selector: string,
  rewrite: (element: ScanElement) => void,
): void {
  for (const element of Array.from(root.querySelectorAll(selector))) rewrite(element);
}

function stripScriptsAndActiveContent(
  root: ScanElement,
  options: CompileDocumentBodyOptions,
): void {
  forEachMatch(root, "script", (script) => script.remove());
  forEachMatch(root, "img[data-resource]", (image) => rewriteResourceImage(image, options));
  forEachMatch(root, "*", stripActiveContent);
}

// A mail button never links nowhere, and rows saved before the model kept the button's paragraph
// hold a bare anchor without block spacing.
function finishMailButton(link: ScanElement, href: string, state: CompileState): void {
  if (link.closest("p") === null) {
    const paragraph = link.ownerDocument.createElement("p");
    link.replaceWith(paragraph);
    paragraph.appendChild(link);
  }
  if (!isDocumentPlaceholderHref(href)) return;
  const name = href.slice(2, -2);
  if (!isDocumentReferenceName(name)) return;
  surroundWithCondition(link, state, resolveReference(name, link, state).path);
}

function rewriteLinks(
  root: ScanElement,
  state: CompileState,
  options: CompileDocumentBodyOptions,
): void {
  forEachMatch(root, "a[href]", (link) => {
    const href = link.getAttribute("href") ?? "";
    rewriteLink(link, state);
    if (options.buttonAsInlineStyle !== true) return;
    link.setAttribute("style", mailLinkStyle(link, options));
    if (link.hasAttribute("data-button")) finishMailButton(link, href, state);
  });
}

// Turns a sanitized document body into Handlebars source. Rows and links are
// rewritten in document order; list rows last so their placeholders still see
// the `tr[data-each]` ancestor.
export function compileDocumentBodyToHandlebars(
  html: string,
  variables: TemplateVariables,
  options: CompileDocumentBodyOptions = {},
): string {
  const state: CompileState = { variables, expressions: [], blockRichTextSpans: new Set() };
  const scrubbed = html.replaceAll(EXPRESSION_OPEN, "").replaceAll(EXPRESSION_CLOSE, "");
  const compiled = withParsedDocument(scrubbed, (root) => {
    stripScriptsAndActiveContent(root, options);
    applyDocumentPrintStyles(root);
    applyMailInlineStyles(root, options);
    forEachMatch(root, "div[data-steps]", (element) =>
      rewriteStepsBlock(element, {
        expression: (source) => marker(state, source),
        pathOf: (name, at) => resolveReference(name, at, state).path,
        color: options.stepsColor,
      }),
    );
    forEachMatch(root, "div[data-images]", (element) =>
      rewriteImagesBlock(element, state, options),
    );
    // Order matters: the conditional wraps first so the row's #each lands inside the #if (evaluated once per list).
    forEachMatch(root, `[${DOCUMENT_CONDITION_ATTRIBUTE}]`, (block) =>
      rewriteConditionalBlock(block, state),
    );
    forEachMatch(root, VARIABLE_ONLY_BLOCK_SELECTOR, (block) =>
      wrapVariableOnlyBlock(block, state),
    );
    forEachMatch(root, "span[data-variable]", (element) => rewriteVariable(element, state));
    rewriteLinks(root, state, options);
    forEachMatch(root, "tr[data-each]", (element) => rewriteRepeatRow(element, state));
    return root.innerHTML;
  });
  return neutralizeBraces(compiled).replace(
    MARKER_PATTERN,
    (_match, index: string) => state.expressions[Number(index)] ?? "",
  );
}
