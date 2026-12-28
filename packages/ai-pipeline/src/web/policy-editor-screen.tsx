// @runtime client
// PolicyEditorScreen — the tenant-admin surface for step policies. Lists every
// AiStepSpec a consuming app mounted via `createAiPipelineFeature`, and lets
// a TenantAdmin flip `enabled` and edit `params`
// without a deploy.
//
// This package ships the screen, not the route: `ai-pipeline` is a
// reusable feature package, not an app. The consuming app registers it as a
// `type: "custom"` screen —
// `r.screen({ id: "...", type: "custom", renderer: { react: { __component:
// "PolicyEditorScreen" } } })` — so the package declares the query/write
// handlers and the app owns the screen registration.
//

import {
  useMutation,
  usePrimitives,
  useQuery,
  useTranslation,
  useUnsavedInputSource,
} from "@cosmicdrift/kumiko-renderer";
import type { ListColumnViewModel, ListRowViewModel } from "@cosmicdrift/kumiko-renderer/headless";
import type { ReactNode } from "react";
import { useState } from "react";
import type { PolicyRevisionStatus } from "../entity.ts";
import type { ParamsFieldDescriptor } from "../schema-introspect.ts";
import type { StepPolicy } from "../types.ts";
import {
  buildParams,
  buildSetPolicyPayload,
  draftFromPolicy,
  type ParamsError,
  type PolicyDraft,
} from "./lib/policy-draft.ts";

type PoliciesQueryResponse = {
  readonly steps: readonly {
    readonly stepKey: string;
    readonly policy: StepPolicy;
    readonly paramsSchema: readonly ParamsFieldDescriptor[] | null;
  }[];
};

type RevisionEntry = {
  readonly revision: number;
  readonly status: PolicyRevisionStatus;
  readonly enabled: boolean;
};

type RevisionsQueryResponse = {
  readonly items: readonly RevisionEntry[];
  readonly activeRevision: number | null;
};

// Draft/Activate/Rollback history for one step. "Activate" on an
// older revision IS the rollback — the backend's `rollback` write handler
// exists for API callers that want to express "go back N" explicitly, but
// the screen only needs one control: make this revision the active one.
function RevisionHistory({
  stepKey,
  unsavedInput,
  onActivated,
}: {
  readonly stepKey: string;
  readonly unsavedInput: boolean;
  readonly onActivated: () => void;
}): ReactNode {
  const { Banner, DataTable, Text } = usePrimitives();
  const t = useTranslation();
  const {
    data,
    refetch,
    error: loadError,
  } = useQuery<RevisionsQueryResponse>("ai-pipeline:query:revisions", { stepKey });
  const { mutate: activate, pending, error } = useMutation("ai-pipeline:write:activate");

  const loadBanner = loadError && <Banner variant="error">{loadError.message}</Banner>;
  if (!data || data.items.length < 1) return loadBanner;

  const rows: readonly ListRowViewModel[] = data.items.map((item) => ({
    id: String(item.revision),
    values: {
      revision: item.revision,
      status: item.status,
      isActive: item.revision === data.activeRevision,
    },
  }));

  async function onActivate(row: ListRowViewModel): Promise<void> {
    const result = await activate({ stepKey, revision: Number(row.id) });
    if (result.isSuccess) {
      await refetch();
      onActivated();
    }
  }

  const columns: readonly ListColumnViewModel[] = [
    {
      field: "revision",
      label: t("ai-pipeline:policy.history.column.revision"),
      type: "number",
      sortable: false,
    },
    {
      field: "status",
      label: t("ai-pipeline:policy.history.column.status"),
      type: "text",
      sortable: false,
    },
  ];

  return (
    <>
      <Text variant="small">{t("ai-pipeline:policy.history.title")}</Text>
      {loadBanner}
      {error && <Banner variant="error">{error.message}</Banner>}
      <DataTable
        columns={columns}
        rows={rows}
        rowActions={[
          {
            id: "activate",
            label: pending
              ? t("ai-pipeline:policy.history.activating")
              : t("ai-pipeline:policy.history.activate"),
            style: "secondary",
            // ponytail: hidden, not disabled; DataTableRowAction has no disabled flag.
            isVisible: (r) => !unsavedInput && r.values["isActive"] !== true,
            onTrigger: onActivate,
          },
        ]}
        rowActionMode="inline"
      />
      {unsavedInput ? (
        <Text variant="small">{t("ai-pipeline:policy.history.saveFirst")}</Text>
      ) : null}
    </>
  );
}

function StepParamsForm({
  stepKey,
  fields,
  draft,
  onChange,
}: {
  readonly stepKey: string;
  readonly fields: readonly ParamsFieldDescriptor[];
  readonly draft: PolicyDraft;
  readonly onChange: (name: string, value: string) => void;
}): ReactNode {
  const { Field, Input } = usePrimitives();
  return (
    <>
      {fields.map((field) => {
        const value = draft.params[field.name] ?? "";
        const id = `${stepKey}.params.${field.name}`;
        if (field.kind === "boolean") {
          return (
            <Field key={field.name} id={id} label={field.name} required={field.required}>
              <Input
                kind="boolean"
                id={id}
                name={id}
                value={value === "true"}
                onChange={(v) => onChange(field.name, String(v))}
              />
            </Field>
          );
        }
        if (field.kind === "enum") {
          return (
            <Field key={field.name} id={id} label={field.name} required={field.required}>
              <Input
                kind="select"
                id={id}
                name={id}
                value={value}
                options={field.options}
                onChange={(v) => onChange(field.name, v)}
              />
            </Field>
          );
        }
        if (field.kind === "number") {
          return (
            <Field key={field.name} id={id} label={field.name} required={field.required}>
              <Input
                kind="number"
                id={id}
                name={id}
                value={value === "" ? "" : Number(value)}
                onChange={(v) => onChange(field.name, v === undefined ? "" : String(v))}
              />
            </Field>
          );
        }
        if (field.kind === "json") {
          return (
            <Field key={field.name} id={id} label={field.name} required={field.required}>
              <Input
                kind="textarea"
                id={id}
                name={id}
                value={value}
                onChange={(v) => onChange(field.name, v)}
              />
            </Field>
          );
        }
        return (
          <Field key={field.name} id={id} label={field.name} required={field.required}>
            <Input
              kind="text"
              id={id}
              name={id}
              value={value}
              onChange={(v) => onChange(field.name, v)}
            />
          </Field>
        );
      })}
    </>
  );
}

function StepPolicyEditor({
  stepKey,
  policy,
  paramsSchema,
  onSaved,
}: {
  readonly stepKey: string;
  readonly policy: StepPolicy;
  readonly paramsSchema: readonly ParamsFieldDescriptor[] | null;
  readonly onSaved: () => void;
}): ReactNode {
  const { Banner, Button, Card, Field, Input, Text } = usePrimitives();
  const t = useTranslation();
  const [draft, setDraft] = useState<PolicyDraft>(() => draftFromPolicy(policy, paramsSchema));
  // A new policy (save, activate) replaces the draft only when nothing was typed since it was
  // stored; the fields stay editable while a write and its refetch are under way.
  const [storedDraft, setStoredDraft] = useState<PolicyDraft>(draft);
  const unsavedInput = JSON.stringify(draft) !== JSON.stringify(storedDraft);
  useUnsavedInputSource(() => unsavedInput);
  const policyJson = JSON.stringify(policy);
  const [syncedPolicyJson, setSyncedPolicyJson] = useState(policyJson);
  if (policyJson !== syncedPolicyJson) {
    const next = draftFromPolicy(policy, paramsSchema);
    setSyncedPolicyJson(policyJson);
    setStoredDraft(next);
    if (!unsavedInput) setDraft(next);
  }
  const [paramsError, setParamsError] = useState<ParamsError | null>(null);
  const [historyKey, setHistoryKey] = useState(0);
  const { mutate, pending, error } = useMutation("ai-pipeline:write:set-policy");
  const {
    mutate: mutateDraft,
    pending: draftPending,
    error: draftError,
  } = useMutation("ai-pipeline:write:draft");

  function setParam(name: string, value: string): void {
    setDraft((d) => ({ ...d, params: { ...d.params, [name]: value } }));
  }

  function buildPayloadOrReportError(): ReturnType<typeof buildSetPolicyPayload> | null {
    setParamsError(null);
    const built = buildParams(paramsSchema, draft);
    if (!built.ok) {
      setParamsError(built.error);
      return null;
    }
    return buildSetPolicyPayload(stepKey, draft, built.params);
  }

  async function onSave(): Promise<void> {
    const payload = buildPayloadOrReportError();
    if (!payload) return;
    const result = await mutate(payload);
    if (result.isSuccess) {
      setStoredDraft(draft);
      onSaved();
      setHistoryKey((k) => k + 1);
    }
  }

  // Appends a draft revision — never read by `resolveStepPolicy`, so this
  // has no live effect until someone activates it via RevisionHistory.
  async function onSaveDraft(): Promise<void> {
    const payload = buildPayloadOrReportError();
    if (!payload) return;
    const result = await mutateDraft(payload);
    if (result.isSuccess) {
      setStoredDraft(draft);
      setHistoryKey((k) => k + 1);
    }
  }

  return (
    <Card>
      <Text variant="body">{stepKey}</Text>
      {error && <Banner variant="error">{error.message}</Banner>}
      {draftError && <Banner variant="error">{draftError.message}</Banner>}
      {paramsError && (
        <Banner variant="error">{t(paramsError.key, { field: paramsError.field ?? "" })}</Banner>
      )}
      <Text variant="small">{t("ai-pipeline:policy.modelHint")}</Text>
      <Field
        id={`${stepKey}.enabled`}
        label={t("ai-pipeline:policy.field.enabled")}
        layout="inline"
      >
        <Input
          kind="boolean"
          id={`${stepKey}.enabled`}
          name={`${stepKey}.enabled`}
          value={draft.enabled}
          onChange={(v) => setDraft((d) => ({ ...d, enabled: v }))}
        />
      </Field>
      {paramsSchema ? (
        <StepParamsForm stepKey={stepKey} fields={paramsSchema} draft={draft} onChange={setParam} />
      ) : (
        <Field id={`${stepKey}.params`} label={t("ai-pipeline:policy.field.params")}>
          <Input
            kind="textarea"
            id={`${stepKey}.params`}
            name={`${stepKey}.params`}
            value={draft.rawParamsJson}
            onChange={(v) => setDraft((d) => ({ ...d, rawParamsJson: v }))}
          />
        </Field>
      )}
      <Button type="button" onClick={onSave} disabled={pending} loading={pending}>
        {t("ai-pipeline:policy.action.save")}
      </Button>
      <Button
        type="button"
        variant="secondary"
        onClick={onSaveDraft}
        disabled={draftPending}
        loading={draftPending}
      >
        {t("ai-pipeline:policy.action.saveDraft")}
      </Button>
      <RevisionHistory
        key={historyKey}
        stepKey={stepKey}
        unsavedInput={unsavedInput}
        onActivated={() => {
          onSaved();
          setHistoryKey((k) => k + 1);
        }}
      />
    </Card>
  );
}

export function PolicyEditorScreen(): ReactNode {
  const { Banner } = usePrimitives();
  const t = useTranslation();
  const { data, loading, error, refetch } = useQuery<PoliciesQueryResponse>(
    "ai-pipeline:query:policies",
    {},
  );

  if (loading && !data) {
    return <Banner variant="loading">{t("ai-pipeline:policy.loading")}</Banner>;
  }
  // A failed refetch keeps the cards mounted, so their typed input survives.
  if (error && !data) return <Banner variant="error">{error.message}</Banner>;
  if (!data || data.steps.length === 0) {
    return <Banner variant="info">{t("ai-pipeline:policy.empty")}</Banner>;
  }

  return (
    <>
      {error && <Banner variant="error">{error.message}</Banner>}
      {data.steps.map((entry) => (
        <StepPolicyEditor
          key={entry.stepKey}
          stepKey={entry.stepKey}
          policy={entry.policy}
          paramsSchema={entry.paramsSchema}
          onSaved={() => void refetch()}
        />
      ))}
    </>
  );
}
