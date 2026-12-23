// TagManager — the shared tag-catalog UI, GitLab-labels style. Built ONCE,
// mounted twice:
//   - standalone:  <TagManager />                       → the Tags admin screen
//                  (see all labels + create/recolor/re-scope/delete, no select).
//   - in a picker: <TagManager entityType selection />  → adds a select toggle
//                  per (scope-matching) tag and reports the chosen ids back.
//
// Catalog edits (create/update/delete) are immediate writes against the
// per-tenant catalog. Selection is buffered by the caller (TagPicker) and only
// applied on confirm — managing labels and picking them are separate concerns.

import {
  useDispatcher,
  usePrimitives,
  useQuery,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { pluralKey } from "@cosmicdrift/kumiko-renderer/headless";
import { isListAggregateResult } from "@cosmicdrift/kumiko-types/list-aggregate-types";
import { type ReactNode, useState } from "react";
import { useDispatchedWrites } from "../../shared/web/index.ts";
import { TAG_CATALOG_QUERY, TagsHandlers, TagsQueries } from "./constants.ts";
import { TagChip } from "./tag-chip.tsx";

type TagRow = {
  readonly id: string;
  readonly name: string;
  readonly color?: string | null;
  readonly scope?: string | null;
  readonly version: number;
};

// Counted on the server, capped at 200 groups like the catalog.
const TAG_USAGE_QUERY = { aggregate: { groupBy: "tagId", measures: [] } } as const;

// A small fixed palette so labels stay visually distinct without a color-wheel
// dependency; the hex field below still accepts any custom value.
const PRESET_COLORS = [
  "#ef4444",
  "#f97316",
  "#eab308",
  "#22c55e",
  "#14b8a6",
  "#3b82f6",
  "#6366f1",
  "#a855f7",
  "#ec4899",
  "#6b7280",
] as const;

type Selection = {
  readonly value: readonly string[];
  readonly onChange: (next: readonly string[]) => void;
};

function ColorPicker({
  value,
  onChange,
  idPrefix,
}: {
  readonly value: string;
  readonly onChange: (next: string) => void;
  readonly idPrefix: string;
}): ReactNode {
  const { Input } = usePrimitives();
  return (
    <div className="flex items-center gap-2">
      <div className="flex flex-wrap gap-1">
        {PRESET_COLORS.map((c) => (
          // biome-ignore lint/plugin: color swatch needs a raw colored button — Button is variant-styled.
          <button
            key={c}
            type="button"
            aria-label={c}
            data-testid={`${idPrefix}-swatch-${c}`}
            onClick={() => onChange(c)}
            // biome-ignore lint/style/noInlineStyles: Preset swatch color is user-defined (hex), no finite token palette possible
            style={{
              width: 22,
              height: 22,
              borderRadius: 4,
              backgroundColor: c,
              border: value.toLowerCase() === c ? "2px solid #111827" : "1px solid #d1d5db",
            }}
          />
        ))}
      </div>
      <div className="w-28">
        <Input
          kind="text"
          id={`${idPrefix}-hex`}
          name={`${idPrefix}-hex`}
          value={value}
          onChange={onChange}
          // kumiko-lint-ignore i18n-ui-strings Hex color value as an example placeholder, not UI text
          placeholder="#22cc88"
        />
      </div>
    </div>
  );
}

type TagDraft = {
  readonly name: string;
  readonly color: string;
  readonly scope: string;
};

// Tag id -> number of assignments.
function usageByTagId(aggregate: unknown): ReadonlyMap<string, number> {
  const groups = isListAggregateResult(aggregate) ? aggregate.groups : [];
  return new Map(
    groups.flatMap((group) =>
      typeof group.key === "string" ? [[group.key, group.count] as const] : [],
    ),
  );
}

export function TagManager({
  entityType,
  selection,
}: {
  readonly entityType?: string;
  readonly selection?: Selection;
}): ReactNode {
  const { Banner, Button, Dialog, Field, Input, Text } = usePrimitives();
  const t = useTranslation();
  const dispatcher = useDispatcher();

  const catalog = useQuery<{ rows: readonly TagRow[] }>(TagsQueries.tagList, TAG_CATALOG_QUERY, {
    live: true,
    batch: true,
  });
  const assignments = useQuery<unknown>(TagsQueries.assignmentList, TAG_USAGE_QUERY, {
    live: true,
    batch: true,
  });

  const [newTag, setNewTag] = useState<TagDraft>({ name: "", color: "", scope: entityType ?? "" });
  const [editing, setEditing] = useState<(TagDraft & { readonly id: string }) | null>(null);
  const [deleting, setDeleting] = useState<TagRow | null>(null);
  const refetch = async (): Promise<void> => {
    await Promise.all([catalog.refetch(), assignments.refetch()]);
  };
  const { busy, errorKey, setErrorKey, writeOk, apply } = useDispatchedWrites(refetch);

  if (catalog.loading && catalog.data === null) {
    return (
      <Banner variant="loading" testId="tag-manager-loading">
        <Text>{t("tags.section.loading")}</Text>
      </Banner>
    );
  }
  const queryError = catalog.error ?? assignments.error;
  if (queryError) {
    return (
      <Banner variant="error" testId="tag-manager-error">
        <Text>{t(queryError.i18nKey, queryError.i18nParams)}</Text>
      </Banner>
    );
  }

  const usage = usageByTagId(assignments.data);
  const deletingUsage = usage.get(deleting?.id ?? "") ?? 0;
  const selecting = selection !== undefined;
  const allTags = catalog.data?.rows ?? [];
  const tags = selecting
    ? allTags.filter((tag) => {
        const scope = tag.scope ?? "";
        return scope === "" || scope === entityType;
      })
    : allTags;

  // Both build on the latest state: a late keystroke must not undo a reset or reopen a closed row.
  const changeNewTag = (change: Partial<TagDraft>): void =>
    setNewTag((current) => ({ ...current, ...change }));
  const changeEditing = (change: Partial<TagDraft>): void =>
    setEditing((current) => current && { ...current, ...change });

  const createTag = (): void => {
    const name = newTag.name.trim();
    if (name === "") return;
    void apply(async () => {
      const created = await dispatcher.write<{ id: string }>(TagsHandlers.createTag, {
        name,
        ...(newTag.color.trim() !== "" && { color: newTag.color.trim() }),
        ...(newTag.scope.trim() !== "" && { scope: newTag.scope.trim() }),
      });
      if (!created.isSuccess) {
        setErrorKey(created.error.i18nKey);
        return false;
      }
      changeNewTag({ name: "", color: "" });
      if (selection !== undefined) selection.onChange([...selection.value, created.data.id]);
      return true;
    });
  };

  const startEdit = (tag: TagRow): void => {
    setEditing({ id: tag.id, name: tag.name, color: tag.color ?? "", scope: tag.scope ?? "" });
  };

  const saveEdit = (tag: TagRow, draft: TagDraft): void => {
    const name = draft.name.trim();
    if (name === "") return;
    void apply(async () => {
      const ok = await writeOk(TagsHandlers.updateTag, {
        id: tag.id,
        version: tag.version,
        changes: { name, color: draft.color.trim(), scope: draft.scope.trim() },
      });
      if (ok) setEditing(null);
      return ok;
    });
  };

  const confirmDelete = async (): Promise<void> => {
    const target = deleting;
    if (target === null) return;
    await apply(async () => {
      const ok = await writeOk(TagsHandlers.deleteTag, { id: target.id });
      if (ok && selection?.value.includes(target.id)) {
        selection.onChange(selection.value.filter((id) => id !== target.id));
      }
      return ok;
    });
    setDeleting(null);
  };

  const isSelected = (id: string): boolean => selection?.value.includes(id) ?? false;

  const toggle = (id: string): void => {
    if (selection === undefined) return;
    const has = isSelected(id);
    selection.onChange(has ? selection.value.filter((x) => x !== id) : [...selection.value, id]);
  };

  const createForm = (
    <div className="flex flex-col gap-2 rounded-md border p-3">
      <Field id="tag-manager-new-name" label={t("tags.manage.newLabel")}>
        <Input
          kind="text"
          id="tag-manager-new-name"
          name="newTagName"
          value={newTag.name}
          onChange={(name: string) => changeNewTag({ name })}
          placeholder={t("tags.manage.namePlaceholder")}
        />
      </Field>
      <ColorPicker
        value={newTag.color}
        onChange={(color) => changeNewTag({ color })}
        idPrefix="tag-manager-new-color"
      />
      {!selecting && (
        <Field id="tag-manager-new-scope" label={t("tags.manage.scopeLabel")}>
          <Input
            kind="text"
            id="tag-manager-new-scope"
            name="newTagScope"
            value={newTag.scope}
            onChange={(scope: string) => changeNewTag({ scope })}
            placeholder={t("tags.manage.scopePlaceholder")}
          />
        </Field>
      )}
      <div>
        <Button
          variant="primary"
          disabled={busy || newTag.name.trim() === ""}
          onClick={createTag}
          testId="tag-manager-create"
        >
          {busy ? t("tags.section.working") : t("tags.manage.create")}
        </Button>
      </div>
    </div>
  );

  const editRow = (tag: TagRow, draft: TagDraft): ReactNode => (
    <div
      key={tag.id}
      data-testid={`tag-manager-edit-${tag.id}`}
      className="flex flex-col gap-2 rounded-md border p-3"
    >
      <Input
        kind="text"
        id={`tag-edit-name-${tag.id}`}
        name="editName"
        value={draft.name}
        onChange={(name: string) => changeEditing({ name })}
      />
      <ColorPicker
        value={draft.color}
        onChange={(color) => changeEditing({ color })}
        idPrefix={`tag-edit-color-${tag.id}`}
      />
      <Input
        kind="text"
        id={`tag-edit-scope-${tag.id}`}
        name="editScope"
        value={draft.scope}
        onChange={(scope: string) => changeEditing({ scope })}
        placeholder={t("tags.manage.scopePlaceholder")}
      />
      <div className="flex gap-2">
        <Button
          variant="primary"
          disabled={busy || draft.name.trim() === ""}
          onClick={() => saveEdit(tag, draft)}
          testId={`tag-manager-save-${tag.id}`}
        >
          {t("tags.manage.save")}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={() => setEditing(null)}>
          {t("tags.manage.cancel")}
        </Button>
      </div>
    </div>
  );

  const viewRow = (tag: TagRow): ReactNode => (
    <div
      key={tag.id}
      data-testid={`tag-manager-row-${tag.id}`}
      className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-muted"
    >
      {selection && (
        <Button
          variant={isSelected(tag.id) ? "primary" : "secondary"}
          onClick={() => toggle(tag.id)}
          testId={`tag-manager-toggle-${tag.id}`}
        >
          {isSelected(tag.id) ? "✓" : "+"}
        </Button>
      )}
      <TagChip name={tag.name} color={tag.color} />
      {!selection && (tag.scope ?? "") !== "" && <Text variant="small">{`@${tag.scope}`}</Text>}
      <Text variant="small">{t("tags.manage.usage", { count: usage.get(tag.id) ?? 0 })}</Text>
      <div className="ml-auto flex gap-1">
        <Button
          variant="secondary"
          disabled={busy}
          onClick={() => startEdit(tag)}
          testId={`tag-manager-edit-btn-${tag.id}`}
        >
          {t("tags.manage.edit")}
        </Button>
        <Button
          variant="danger"
          disabled={busy}
          onClick={() => setDeleting(tag)}
          testId={`tag-manager-delete-btn-${tag.id}`}
        >
          {t("tags.manage.delete")}
        </Button>
      </div>
    </div>
  );

  return (
    <div data-testid="tag-manager" className="flex flex-col gap-4">
      {createForm}

      {/* Catalog list */}
      {tags.length === 0 ? (
        <Banner variant="info" testId="tag-manager-empty">
          <Text>{t("tags.section.empty")}</Text>
        </Banner>
      ) : (
        <div className="flex flex-col gap-1">
          {tags.map((tag) => (editing?.id === tag.id ? editRow(tag, editing) : viewRow(tag)))}
        </div>
      )}

      {errorKey !== null && (
        <Banner variant="error" testId="tag-manager-action-error">
          <Text>{t(errorKey)}</Text>
        </Banner>
      )}

      <Dialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={t("tags.manage.deleteConfirmTitle", { name: deleting?.name ?? "" })}
        description={t(pluralKey("tags.manage.deleteConfirmDesc", deletingUsage), {
          count: deletingUsage,
        })}
        confirmLabel={t("tags.manage.delete")}
        variant="danger"
        onConfirm={confirmDelete}
        testId="tag-manager-delete-dialog"
      />
    </div>
  );
}
