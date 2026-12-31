import { cn, EditorToolbarPill } from "@cosmicdrift/kumiko-renderer/web";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import {
  Bold as BoldIcon,
  Italic as ItalicIcon,
  Link as LinkIcon,
  List,
  ListOrdered,
  MoveVertical,
  Underline as UnderlineIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { DOCUMENT_FONT_LABELS, DOCUMENT_FONTS } from "./document-fonts.ts";
import {
  CELL_PADDING_MM_RANGE,
  DIVIDER_WEIGHT_PT_RANGE,
  DOCUMENT_TABLE_ALIGNMENTS,
  TABLE_WIDTH_MM_RANGE,
} from "./document-print-attributes.ts";
import type { DocumentRowLine } from "./document-style-css.ts";
import type { TiptapContext } from "./document-tiptap-context.ts";
import {
  addPlainRowBelow,
  DEFAULT_ROW_LINE,
  FONT_SIZES_PT,
  LINE_HEIGHTS,
  PARAGRAPH_SPACES_PT,
  type PrintTableState,
  setPrintBlockStyle,
  setPrintTextStyle,
  setRowLine,
  setTableAttributes,
  toggleTableBorders,
} from "./document-tiptap-helpers.ts";

export function Separator({ compact = false }: { readonly compact?: boolean }): ReactNode {
  return (
    <span aria-hidden="true" className={cn("h-5 w-px bg-border", compact ? "mx-0.5" : "mx-2")} />
  );
}

// Canvas chrome is one flat row: unframed ghost buttons, glyph plus text for the longer names.
export function iconButton(
  c: TiptapContext,
  label: string,
  icon: ReactNode,
  isActive: boolean,
  onClick: () => void,
  text?: string,
): ReactNode {
  const { Button, canvas, readOnly } = c;
  const filledVariant = isActive ? "primary" : "secondary";
  return (
    <Button
      type="button"
      variant={canvas ? "ghost" : filledVariant}
      size={canvas ? "sm" : "icon"}
      pressed={isActive}
      disabled={readOnly}
      onClick={onClick}
      ariaLabel={label}
      title={label}
    >
      {icon}
      {canvas && text}
    </Button>
  );
}

function markContent(
  canvas: boolean,
  letter: string,
  icon: ReactNode,
  className: string,
): ReactNode {
  return canvas ? <span className={className}>{letter}</span> : icon;
}

function FlatSelectBox({
  flat,
  widthClass,
  testId,
  children,
}: {
  readonly flat: boolean;
  readonly widthClass: string;
  readonly testId?: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div
      data-testid={testId}
      // biome-ignore lint/plugin: the toolbar selects sit flush in the editor toolbar; ComboboxInput has no flat trigger variant
      className={cn(
        !flat && widthClass,
        flat &&
          "w-auto shrink-0 [&_button[aria-haspopup=listbox]]:border-transparent [&_button[aria-haspopup=listbox]]:bg-transparent [&_button[aria-haspopup=listbox]]:shadow-none",
      )}
    >
      {children}
    </div>
  );
}

export function renderParagraphStyleSelect(c: TiptapContext): ReactNode {
  const { t, Field, Input, id, canvas, compact, readOnly, activeState } = c;
  const paragraphStyleLabel = t("template-resolver.documentEditor.paragraphStyle");
  const styleOptions = [
    { value: "paragraph", label: t("template-resolver.documentEditor.paragraph") },
    { value: "1", label: t("kumiko.contentEditor.heading1") },
    { value: "2", label: t("kumiko.contentEditor.heading2") },
    { value: "3", label: t("template-resolver.documentEditor.heading3") },
  ];
  return (
    <FlatSelectBox flat={canvas} widthClass={compact ? "w-24" : "w-40"}>
      <Field id={`${id}-paragraph-style`} label={paragraphStyleLabel} hideLabel>
        <Input
          kind="select"
          id={`${id}-paragraph-style`}
          name="paragraph-style"
          value={activeState?.blockStyle ?? "paragraph"}
          onChange={c.setBlockStyle}
          options={styleOptions}
          display="dropdown"
          disabled={readOnly}
        />
      </Field>
    </FlatSelectBox>
  );
}

export function renderBoldItalicButtons(c: TiptapContext): ReactNode {
  const { t, editor, canvas, activeState } = c;
  return (
    <>
      {iconButton(
        c,
        t("kumiko.contentEditor.bold"),
        markContent(canvas, "B", <BoldIcon size={16} />, "font-bold"),
        activeState?.bold ?? false,
        () => editor.chain().focus().toggleBold().run(),
      )}
      {iconButton(
        c,
        t("kumiko.contentEditor.italic"),
        markContent(canvas, "I", <ItalicIcon size={16} />, "italic"),
        activeState?.italic ?? false,
        () => editor.chain().focus().toggleItalic().run(),
      )}
    </>
  );
}

export function renderUnderlineButton(c: TiptapContext): ReactNode {
  const { t, editor, canvas, activeState } = c;
  return iconButton(
    c,
    t("template-resolver.documentEditor.underline"),
    markContent(canvas, "U", <UnderlineIcon size={16} />, "underline"),
    activeState?.underline ?? false,
    () => editor.chain().focus().toggleUnderline().run(),
  );
}

export function renderListButtons(c: TiptapContext): ReactNode {
  const { t, editor, activeState } = c;
  return (
    <>
      {iconButton(
        c,
        t("kumiko.contentEditor.bulletList"),
        <List size={16} />,
        activeState?.bulletList ?? false,
        () => editor.chain().focus().toggleBulletList().run(),
      )}
      {iconButton(
        c,
        t("kumiko.contentEditor.orderedList"),
        <ListOrdered size={16} />,
        activeState?.orderedList ?? false,
        () => editor.chain().focus().toggleOrderedList().run(),
      )}
    </>
  );
}

export function renderLinkButton(c: TiptapContext): ReactNode {
  return iconButton(
    c,
    c.t("template-resolver.documentEditor.link"),
    <LinkIcon size={16} />,
    c.activeState?.link ?? false,
    () => c.togglePanel("link"),
  );
}

const DEFAULT_OPTION_VALUE = "";
const FALLBACK_COLOR = "#000000";

function parseOptionNumber(value: string): number | null {
  return value === DEFAULT_OPTION_VALUE ? null : Number(value);
}

type PrintSelectSpec = {
  readonly key: string;
  readonly leading?: ReactNode;
  readonly label: string;
  readonly value: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly onChange: (value: string) => void;
};

function printSelect(c: TiptapContext, spec: PrintSelectSpec): ReactNode {
  const { Field, Input, id, readOnly } = c;
  const fieldId = `${id}-${spec.key}`;
  return (
    <EditorToolbarPill key={spec.key}>
      {spec.leading}
      <FlatSelectBox flat widthClass="" testId={`document-toolbar-${spec.key}`}>
        <Field id={fieldId} label={spec.label} hideLabel>
          <Input
            kind="select"
            id={fieldId}
            name={spec.key}
            value={spec.value}
            onChange={spec.onChange}
            options={spec.options}
            display="dropdown"
            disabled={readOnly}
          />
        </Field>
      </FlatSelectBox>
    </EditorToolbarPill>
  );
}

function numberSelect(
  c: TiptapContext,
  spec: Pick<PrintSelectSpec, "key" | "leading" | "label"> & {
    readonly values: readonly number[];
    readonly current: number | null;
    readonly defaultLabel: string;
    readonly format: (value: number) => string;
    readonly onPick: (value: number | null) => void;
  },
): ReactNode {
  const { values, current, defaultLabel, format, onPick, ...select } = spec;
  // A stored value outside the presets stays selectable.
  const all =
    current === null || values.includes(current)
      ? values
      : [...values, current].sort((a, b) => a - b);
  return printSelect(c, {
    ...select,
    value: current === null ? DEFAULT_OPTION_VALUE : String(current),
    options: [
      { value: DEFAULT_OPTION_VALUE, label: defaultLabel },
      ...all.map((value) => ({ value: String(value), label: format(value) })),
    ],
    onChange: (value) => onPick(parseOptionNumber(value)),
  });
}

export function colorPicker(
  c: TiptapContext,
  testId: string,
  label: string,
  value: string | null,
  onPick: (color: string | null) => void,
): ReactNode {
  return (
    <EditorToolbarPill>
      {/* biome-ignore lint/plugin: no color primitive exists and this toolbar is web-only; the native picker needs no extra widget */}
      <input
        type="color"
        data-testid={testId}
        aria-label={label}
        title={label}
        disabled={c.readOnly}
        value={value ?? FALLBACK_COLOR}
        onChange={(event) => onPick(event.target.value)}
        className="ml-1.5 h-5 w-5 cursor-pointer rounded border border-input bg-transparent p-0"
      />
      <span className="pr-2 pl-1.5 text-xs text-muted-foreground">{label}</span>
      {value !== null && (
        <c.Button
          type="button"
          variant="ghost"
          size="sm"
          ariaLabel={c.t("documentDesigner.editor.colorReset")}
          title={c.t("documentDesigner.editor.colorReset")}
          testId={`${testId}-reset`}
          onClick={() => onPick(null)}
        >
          ×
        </c.Button>
      )}
    </EditorToolbarPill>
  );
}

function renderCharacterStyleControls(c: TiptapContext): ReactNode {
  const { t, editor } = c;
  const text = c.activeState?.textStyle ?? { font: null, sizePt: null, color: null };
  const defaults = c.printDefaults;
  return (
    <>
      {printSelect(c, {
        key: "font",
        label: t("documentDesigner.editor.font"),
        value: text.font ?? DEFAULT_OPTION_VALUE,
        options: [
          { value: DEFAULT_OPTION_VALUE, label: defaults.font },
          ...DOCUMENT_FONTS.map((font) => ({ value: font, label: DOCUMENT_FONT_LABELS[font] })),
        ],
        onChange: (value) =>
          setPrintTextStyle(editor, { font: isOneOf(DOCUMENT_FONTS, value) ? value : null }),
      })}
      {numberSelect(c, {
        key: "size",
        label: t("documentDesigner.editor.fontSize"),
        values: FONT_SIZES_PT,
        current: text.sizePt,
        defaultLabel: defaults.size,
        format: defaults.formatSize,
        onPick: (sizePt) => setPrintTextStyle(editor, { sizePt }),
      })}
      {colorPicker(
        c,
        "document-toolbar-color",
        t("documentDesigner.editor.textColor"),
        text.color,
        (color) => setPrintTextStyle(editor, { color }),
      )}
    </>
  );
}

function renderParagraphSpacingControls(c: TiptapContext): ReactNode {
  const { t, editor } = c;
  const block = c.activeState?.paragraphStyle ?? {
    lineHeight: null,
    spaceBeforePt: null,
    spaceAfterPt: null,
  };
  const defaults = c.printDefaults;
  return (
    <>
      {numberSelect(c, {
        key: "line-height",
        leading: (
          <MoveVertical
            size={14}
            aria-hidden="true"
            className="ml-2 shrink-0 text-muted-foreground"
          />
        ),
        label: t("documentDesigner.editor.lineHeight"),
        values: LINE_HEIGHTS,
        current: block.lineHeight,
        defaultLabel: defaults.lineHeight,
        format: defaults.formatLineHeight,
        onPick: (lineHeight) => setPrintBlockStyle(editor, { lineHeight }),
      })}
      {block.spaceBeforePt !== null &&
        numberSelect(c, {
          key: "space-before",
          label: t("documentDesigner.editor.spaceBefore"),
          values: PARAGRAPH_SPACES_PT,
          current: block.spaceBeforePt,
          defaultLabel: defaults.spaceBefore,
          format: defaults.formatSpaceBefore,
          onPick: (spaceBeforePt) => setPrintBlockStyle(editor, { spaceBeforePt }),
        })}
      {numberSelect(c, {
        key: "space-after",
        label: t("documentDesigner.editor.spaceAfter"),
        values: PARAGRAPH_SPACES_PT,
        current: block.spaceAfterPt,
        defaultLabel: defaults.spaceAfter,
        format: defaults.formatSpaceAfter,
        onPick: (spaceAfterPt) => setPrintBlockStyle(editor, { spaceAfterPt }),
      })}
    </>
  );
}

export function renderPrintTextStyleGroup(c: TiptapContext): ReactNode {
  return (
    <>
      {renderCharacterStyleControls(c)}
      <Separator compact={c.canvas} />
      {renderParagraphSpacingControls(c)}
    </>
  );
}

const NUMBER_FIELD_CLASS = "w-16 [&_input]:h-5 [&_input]:px-1 [&_input]:text-[10px]";

export function renderNumberField(
  c: TiptapContext,
  spec: {
    readonly id: string;
    readonly label: string;
    readonly value: number | null;
    readonly range: { readonly min: number; readonly max: number };
    readonly onChange: (value: number | null) => void;
  },
): ReactNode {
  const { Field, Input } = c;
  return (
    <span className="inline-flex items-center gap-1" data-testid={`${spec.id}-field`}>
      <span className="whitespace-nowrap text-xs text-muted-foreground">{spec.label}</span>
      <span className={NUMBER_FIELD_CLASS}>
        <Field id={`${c.id}-${spec.id}`} label={spec.label} hideLabel>
          <Input
            kind="number"
            id={`${c.id}-${spec.id}`}
            name={spec.id}
            value={spec.value ?? ""}
            onChange={(value) =>
              spec.onChange(
                value === null || value === undefined
                  ? null
                  : Math.min(spec.range.max, Math.max(spec.range.min, value)),
              )
            }
            disabled={c.readOnly}
            testId={spec.id}
          />
        </Field>
      </span>
    </span>
  );
}

function textButton(
  c: TiptapContext,
  spec: {
    readonly testId: string;
    readonly label: string;
    readonly onClick: () => void;
    readonly pressed?: boolean;
    readonly disabled?: boolean;
  },
): ReactNode {
  return (
    <c.Button
      key={spec.testId}
      type="button"
      variant="ghost"
      size="sm"
      pressed={spec.pressed}
      disabled={spec.disabled ?? c.readOnly}
      testId={spec.testId}
      onClick={spec.onClick}
    >
      {spec.label}
    </c.Button>
  );
}

function renderRowLineControls(
  c: TiptapContext,
  edge: "lineAbove" | "lineBelow",
  line: DocumentRowLine | null,
): ReactNode {
  const { t, editor } = c;
  const id = edge === "lineAbove" ? "document-row-line-above" : "document-row-line-below";
  const label = t(`documentDesigner.editor.table.${edge}`);
  return (
    <>
      <EditorToolbarPill>
        {textButton(c, {
          testId: id,
          label,
          pressed: line !== null,
          onClick: () => setRowLine(editor, edge, line === null ? DEFAULT_ROW_LINE : null),
        })}
      </EditorToolbarPill>
      {line !== null && (
        <>
          {colorPicker(c, `${id}-color`, label, line.color, (color) =>
            setRowLine(editor, edge, { ...line, color: color ?? line.color }),
          )}
          {renderNumberField(c, {
            id: `${id}-weight`,
            label: t("documentDesigner.editor.table.lineWeight"),
            value: line.weightPt,
            range: DIVIDER_WEIGHT_PT_RANGE,
            onChange: (weightPt) =>
              setRowLine(editor, edge, { ...line, weightPt: weightPt ?? line.weightPt }),
          })}
        </>
      )}
    </>
  );
}

function renderTableLayoutControls(c: TiptapContext, table: PrintTableState): ReactNode {
  const { t, editor } = c;
  return (
    <EditorToolbarPill>
      {renderNumberField(c, {
        id: "document-table-padding",
        label: t("documentDesigner.editor.table.cellPadding"),
        value: table.cellPaddingMm,
        range: CELL_PADDING_MM_RANGE,
        onChange: (cellPaddingMm) => setTableAttributes(editor, { cellPaddingMm }),
      })}
      {renderNumberField(c, {
        id: "document-table-width",
        label: t("documentDesigner.editor.table.width"),
        value: table.widthMm,
        range: TABLE_WIDTH_MM_RANGE,
        onChange: (widthMm) => setTableAttributes(editor, { widthMm }),
      })}
      {DOCUMENT_TABLE_ALIGNMENTS.map((align) =>
        textButton(c, {
          testId: `document-table-align-${align}`,
          label: t(`documentDesigner.editor.imageAlign.${align}`),
          pressed: table.align === align,
          onClick: () =>
            setTableAttributes(editor, { align: table.align === align ? null : align }),
        }),
      )}
    </EditorToolbarPill>
  );
}

export function renderPrintTableGroup(c: TiptapContext): ReactNode {
  const { t, editor } = c;
  const table = c.activeState?.printTable ?? null;
  if (table === null) return null;
  return (
    <>
      <EditorToolbarPill>
        {textButton(c, {
          testId: "document-table-borders",
          label: t("documentDesigner.editor.tableBorders"),
          pressed: !table.bordersOff,
          onClick: () => toggleTableBorders(editor),
        })}
      </EditorToolbarPill>
      {renderTableLayoutControls(c, table)}
      {renderRowLineControls(c, "lineAbove", table.lineAbove)}
      {renderRowLineControls(c, "lineBelow", table.lineBelow)}
      {colorPicker(
        c,
        "document-cell-color",
        t("documentDesigner.editor.cellColor"),
        table.cellBackground,
        (color) => editor.chain().focus().setCellAttribute("background", color).run(),
      )}
      <EditorToolbarPill>
        {textButton(c, {
          testId: "document-table-add-row",
          label: t("documentDesigner.editor.table.addRow"),
          onClick: () => addPlainRowBelow(editor),
        })}
      </EditorToolbarPill>
      <EditorToolbarPill>
        {textButton(c, {
          testId: "document-table-remove-row",
          label: t("documentDesigner.editor.table.removeRow"),
          disabled: c.readOnly || !table.rowRemovable,
          onClick: () => editor.chain().focus().deleteRow().run(),
        })}
      </EditorToolbarPill>
      <EditorToolbarPill>
        {textButton(c, {
          testId: "document-table-add-column",
          label: t("documentDesigner.editor.table.addColumn"),
          onClick: () => editor.chain().focus().addColumnAfter().run(),
        })}
      </EditorToolbarPill>
      <EditorToolbarPill>
        {textButton(c, {
          testId: "document-table-remove-column",
          label: t("documentDesigner.editor.table.removeColumn"),
          onClick: () => editor.chain().focus().deleteColumn().run(),
        })}
      </EditorToolbarPill>
    </>
  );
}
