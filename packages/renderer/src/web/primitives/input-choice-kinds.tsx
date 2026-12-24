import type { ReactNode } from "react";
import { withEmptyOption } from "../../headless/with-empty-option.ts";
import { useTranslation } from "../../index.ts";
import { Checkbox } from "../ui/checkbox.tsx";
import { Switch } from "../ui/switch.tsx";
import { ComboboxInput } from "./combobox.tsx";
import {
  fieldLabelId,
  RadioListSelect,
  SegmentedSelect,
  withInlineDisabledHint,
  withoutSegmentedSelectPlaceholder,
} from "./field.tsx";
import { stateProps } from "./input-optional-props.ts";
import { resolveSelectPresentation } from "./input-select-presentation.ts";
import type { KindRenderer, PropsOfKind } from "./input-shared.ts";
import { SegmentedControl } from "./segmented-select.tsx";

// layout="inline" (checkbox lists like MultiSelectCheckboxes, the
// BooleanField widget) keeps the checkbox optics; the standard form
// field (render-field.tsx, layout="stacked") gets the switch.
// A settings row (layout="row") shows the flag as an Off/On segment, not a switch.
function BooleanSegment(props: PropsOfKind<"boolean">): ReactNode {
  const t = useTranslation();
  return (
    <SegmentedControl
      id={props.id}
      name={props.name}
      value={props.value ? "on" : "off"}
      onChange={(next) => props.onChange(next === "on")}
      options={[
        { value: "off", label: t("kumiko.config.cascade.off") },
        { value: "on", label: t("kumiko.config.cascade.on") },
      ]}
      disabled={props.disabled}
      required={props.required}
      hasError={props.hasError}
      labelProps={{ "aria-labelledby": fieldLabelId(props.id) }}
    />
  );
}

// Radix renders a hidden, absolutely positioned bubble input next to a toggle inside a <form>;
// the wrapper anchors it so it never stretches an ancestor scroll surface or the document.
function ToggleAnchor({ children }: { readonly children: ReactNode }): ReactNode {
  return <span className="relative inline-flex">{children}</span>;
}

export const renderBooleanKind: KindRenderer<"boolean"> = (props, { booleanLayout }) =>
  booleanLayout === "row" ? (
    <BooleanSegment {...props} />
  ) : booleanLayout === "inline" ? (
    <ToggleAnchor>
      <Checkbox
        id={props.id}
        name={props.name}
        disabled={props.disabled}
        aria-required={props.required}
        aria-invalid={props.hasError === true ? true : undefined}
        checked={props.indeterminate === true ? "indeterminate" : props.value}
        onCheckedChange={(checked) => props.onChange(checked === true)}
        // Outlined instead of filled: the tick reads as "partly".
        className="data-[state=indeterminate]:border-primary data-[state=indeterminate]:text-primary"
      />
    </ToggleAnchor>
  ) : (
    <ToggleAnchor>
      <Switch
        id={props.id}
        name={props.name}
        disabled={props.disabled}
        aria-required={props.required}
        aria-invalid={props.hasError === true ? true : undefined}
        checked={props.value}
        onCheckedChange={(checked) => props.onChange(checked === true)}
        className="aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40"
      />
    </ToggleAnchor>
  );

function normalizeSelectOptions(options: PropsOfKind<"select">["options"]) {
  return options.map((o) => (typeof o === "string" ? { value: o, label: o } : o));
}

// Visual consolidation: all selects go through ComboboxInput
// (cmdk + Radix popover). Before, there were two paths: Radix
// Select for `kind:"select"` and cmdk for `kind:"combobox"`. Three
// visually different variants (single select, combobox single, combobox
// multi) became unmanageable. With the merge the combobox is the only
// implementation: the search input is present even for 4-item status
// selects, a deliberately accepted UX consequence for style consistency.
// The clearing row is offered on a dropdown only: a radio group cannot show "nothing chosen" as a segment.
export const renderSelectKind: KindRenderer<"select"> = (props) => {
  const comboOptions = normalizeSelectOptions(props.options);
  // The radio group can't render the unselected placeholder as its own
  // segment, so it counts and renders on the real options only — the
  // dropdown below keeps comboOptions (placeholder included) since it
  // has a genuine "nothing selected" row.
  // An author who asks for `display: "radio"` explicitly declared the ""
  // option as a real choice (e.g. "Any"), so it stays a segment.
  const radioGroupOptions =
    props.display === "radio" ? comboOptions : withoutSegmentedSelectPlaceholder(comboOptions);
  const presentation = resolveSelectPresentation(props, radioGroupOptions);
  if (presentation === "radioList" && radioGroupOptions.length > 0) {
    return (
      <RadioListSelect
        id={props.id}
        name={props.name}
        value={props.value}
        onChange={props.onChange}
        options={radioGroupOptions}
        {...(props.radioVariant !== undefined && { variant: props.radioVariant })}
        {...(props.optionTones !== undefined && { tones: props.optionTones })}
        {...stateProps(props)}
      />
    );
  }
  if (presentation === "segmented" && radioGroupOptions.length > 0) {
    return (
      <SegmentedSelect
        id={props.id}
        name={props.name}
        value={props.value}
        onChange={props.onChange}
        options={radioGroupOptions}
        {...(props.optionTones !== undefined && { tones: props.optionTones })}
        {...stateProps(props)}
      />
    );
  }
  // The dropdown shows a disabled option's hint inline, so it stays readable in the trigger and search.
  return (
    <ComboboxInput
      id={props.id}
      name={props.name}
      value={props.value}
      onChange={props.onChange}
      options={withEmptyOption(comboOptions, props.emptyLabel, props.required).map((option) =>
        withInlineDisabledHint(option),
      )}
      {...(props.emptyLabel !== undefined && { placeholder: props.emptyLabel })}
      {...(props.searchable !== undefined && { searchable: props.searchable })}
      {...stateProps(props)}
    />
  );
};

function comboboxBaseProps(props: PropsOfKind<"combobox">) {
  return {
    id: props.id,
    name: props.name,
    options: props.options,
    ...stateProps(props),
    ...(props.placeholder !== undefined && { placeholder: props.placeholder }),
    ...(props.searchPlaceholder !== undefined && {
      searchPlaceholder: props.searchPlaceholder,
    }),
    ...(props.emptyText !== undefined && { emptyText: props.emptyText }),
    ...(props.onSearchChange !== undefined && { onSearchChange: props.onSearchChange }),
    ...(props.loading !== undefined && { loading: props.loading }),
    ...(props.onCreate !== undefined && { onCreate: props.onCreate }),
    ...(props.createLabel !== undefined && { createLabel: props.createLabel }),
  } as const;
}

// Discriminated union per `multiple`; we split
// TS-side into two branches so ComboboxInput's single/multi variants
// render with the right types.
export const renderComboboxKind: KindRenderer<"combobox"> = (props): ReactNode => {
  const baseProps = comboboxBaseProps(props);
  if (props.multiple === true) {
    return <ComboboxInput {...baseProps} multiple value={props.value} onChange={props.onChange} />;
  }
  return <ComboboxInput {...baseProps} value={props.value} onChange={props.onChange} />;
};
