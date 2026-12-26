import type {
  EditFieldsSection,
  EditSectionSpec,
  EditWriteFormSection,
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import {
  isExtensionEditSection,
  isFieldsEditSection,
  isWriteFormEditSection,
  normalizeEditField,
  sectionFieldSpecs,
  WRITE_FORM_SECTION_ENTITY,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { definedProps, translatedProps } from "./defined-props.ts";
import {
  type ComputeEditViewModelInput,
  computeFieldsSectionViewModel,
  type FieldsSectionContext,
} from "./edit-fields-section.ts";
import {
  buildExtensionSectionViewModel,
  computeChartSectionViewModel,
  computeRelatedListSectionViewModel,
  computeStepListSectionViewModel,
} from "./edit-record-sections.ts";
import type {
  EditSectionViewModel,
  EditViewModel,
  EditWriteFormSectionViewModel,
  Translate,
} from "./types.ts";

// A writeForm section resolves its own fieldDefs/fields through the same per-field
// pipeline as a plain fields section, by wrapping them as a throwaway entityEdit screen.
export function computeWriteFormSectionViewModel<TValues extends Readonly<Record<string, unknown>>>(
  sectionSpec: EditWriteFormSection,
  screenId: string,
  values: TValues,
  translate: Translate,
  featureName: string,
): EditWriteFormSectionViewModel {
  const innerEntity: EntityDefinition = { fields: sectionSpec.fieldDefs } as EntityDefinition;
  const innerScreen: EntityEditScreenDefinition = {
    id: `${screenId}:${sectionSpec.id ?? "write-form"}`,
    type: "entityEdit",
    entity: WRITE_FORM_SECTION_ENTITY,
    layout: {
      sections: [{ kind: "fields", fields: sectionSpec.fields, columns: sectionSpec.columns }],
    },
  };
  const inner = computeEditViewModel({
    screen: innerScreen,
    entity: innerEntity,
    values,
    translate,
    featureName,
  });
  const innerSection = inner.sections[0];
  const innerFields = innerSection?.kind === "fields" ? innerSection.fields : [];
  // A handler saving the file through the host entity's executor only binds uploads stored as that
  // entity's field, so the hints name it instead of the pseudo-entity.
  const { uploadEntity, uploadScreen } = sectionSpec;
  const fields = innerFields.map((field) => {
    if (field.entityType === undefined) return field;
    if (uploadScreen !== undefined) {
      const { entityType: _type, entityId: _id, ...unbound } = field;
      return { ...unbound, uploadActionForm: uploadScreen };
    }
    return uploadEntity === undefined ? field : { ...field, entityType: uploadEntity };
  });
  return {
    kind: "writeForm" as const,
    ...translatedProps(sectionSpec, ["title", "description", "descriptionNarrow"], translate),
    columns: sectionSpec.columns ?? 1,
    fields,
    ...definedProps(sectionSpec, ["icon"]),
    ...(sectionSpec.placement === "footer" && { placement: "footer" as const }),
    ...definedProps(sectionSpec, ["handler"]),
    ...translatedProps(sectionSpec, ["submitLabel"], translate),
    ...definedProps(sectionSpec, ["submitWith", "actions"]),
  };
}

// Pure transform from screen-def + entity-def + row-values to the flat
// section/field tree the renderer draws. FieldConditions are evaluated here
// so the renderer never re-runs them during React render.
export function computeEditViewModel<
  TValues extends Readonly<Record<string, unknown>> = Readonly<Record<string, unknown>>,
>(input: ComputeEditViewModelInput<TValues>): EditViewModel {
  const { screen, values, translate, mode } = input;
  const context: FieldsSectionContext = {
    ...input,
    excludedFields: new Set(mode === undefined ? [] : screen.writeExcludedFields?.[mode]),
    documentFieldNames: documentFieldNamesOf(screen),
  };
  const sections = screen.layout.sections.map((sectionSpec) =>
    withSectionPresentation(
      isFieldsEditSection(sectionSpec)
        ? computeFieldsSectionViewModel(sectionSpec, context)
        : computeNonFieldsSectionViewModel(sectionSpec, context),
      sectionSpec,
      translate,
    ),
  );
  const id = values["id"];
  return {
    screenId: screen.id,
    entityName: screen.entity,
    id: typeof id === "string" ? id : null,
    sections,
    ...(screen.slots && { slots: screen.slots }),
  };
}

function documentFieldNamesOf(screen: EntityEditScreenDefinition): ReadonlySet<string> {
  const documentFields = screen.layout.sections
    .filter(isFieldsEditSection)
    .flatMap((sectionSpec) => sectionFieldSpecs(sectionSpec).map(normalizeEditField))
    .filter((n) => n.editor === "document");
  return new Set(documentFields.map((n) => n.field));
}

function computeNonFieldsSectionViewModel(
  sectionSpec: Exclude<EditSectionSpec, EditFieldsSection>,
  { screen, values, translate, featureName }: FieldsSectionContext,
): EditSectionViewModel {
  if (isExtensionEditSection(sectionSpec)) {
    return buildExtensionSectionViewModel(sectionSpec, translate);
  }
  if (isWriteFormEditSection(sectionSpec)) {
    return computeWriteFormSectionViewModel(sectionSpec, screen.id, values, translate, featureName);
  }
  if (sectionSpec.kind === "stepList") {
    return computeStepListSectionViewModel(sectionSpec, values, translate);
  }
  if (sectionSpec.kind === "chart") {
    return computeChartSectionViewModel(sectionSpec, values, translate);
  }
  return computeRelatedListSectionViewModel(sectionSpec, translate, values);
}

function withSectionPresentation(
  section: EditSectionViewModel,
  spec: EditSectionSpec,
  translate: Translate,
): EditSectionViewModel {
  return {
    ...section,
    ...translatedProps(spec, ["tabLabel"], translate),
    ...definedProps(spec, ["after", "width"]),
    ...(spec.hideOnNarrow === true && { hideOnNarrow: true as const }),
    ...(spec.showOnNarrowOnly === true && { showOnNarrowOnly: true as const }),
    ...(spec.titleOnNarrow === false && { titleOnNarrow: false as const }),
    ...(spec.stackWithPrevious === true && { stackWithPrevious: true as const }),
  };
}
