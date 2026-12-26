import { ACTION_FORM_ENTITY } from "@cosmicdrift/kumiko-framework/ui-types";
import {
  dispatcherErrorTextWithFieldIssues,
  lastSegment,
  navigateToReturnOr,
  useDispatcher,
  useLocale,
  useNav,
  usePageHeaderSlotAvailable,
  usePrimitives,
  useQuery,
  useReturnTarget,
  useTranslation,
  useUnsavedInputSource,
} from "@cosmicdrift/kumiko-renderer";
import { fieldLabelKey, fieldOptionLabelKey } from "@cosmicdrift/kumiko-renderer/headless";
import { type ReactNode, useState } from "react";
import {
  PAT_FEATURE,
  PAT_MINT_SCREEN_ID,
  PAT_SCREEN_ID,
  PatHandlers,
  PatQueries,
} from "./constants.ts";
import type { PatCreateFormData, PatCreateFormScope } from "./create-form-data.ts";
import { patScopeOptionKey } from "./i18n.ts";
import type { PatLevel } from "./scopes.ts";
import { type CreatedToken, TokenCreated } from "./token-created.tsx";
import { TokenSummary } from "./token-summary.tsx";

const NO_ACCESS = "none";
const YEAR_IN_DAYS = 365;
const MS_PER_DAY = 86_400_000;
const fieldKey = (field: string): string => fieldLabelKey(PAT_FEATURE, ACTION_FORM_ENTITY, field);

export type ChosenLevels = Readonly<Record<string, PatLevel | typeof NO_ACCESS>>;

export function grantsOf(
  scopes: readonly PatCreateFormScope[],
  chosen: ChosenLevels,
): readonly string[] {
  return scopes.flatMap(({ name }) => {
    const level = chosen[name] ?? NO_ACCESS;
    return level === NO_ACCESS ? [] : [`${name}:${level}`];
  });
}

export function TokenCreateScreen(): ReactNode {
  const { Banner } = usePrimitives();
  const t = useTranslation();
  const { data, error } = useQuery<PatCreateFormData>(PatQueries.createForm, {});
  const nav = useNav();
  const returnTarget = useReturnTarget(PAT_MINT_SCREEN_ID);
  const [created, setCreated] = useState<CreatedToken>();
  const leave = (): void =>
    navigateToReturnOr(nav, returnTarget, () =>
      nav.navigate({ screenId: lastSegment(PAT_SCREEN_ID) }),
    );

  if (created !== undefined) return <TokenCreated created={created} onDone={leave} />;
  if (error) {
    return (
      <Banner padded variant="error">
        {dispatcherErrorTextWithFieldIssues(error, t)}
      </Banner>
    );
  }
  if (!data) {
    return (
      <Banner padded variant="loading">
        {t("kumiko.widget.loading")}
      </Banner>
    );
  }
  if (data.scopes.length === 0) {
    return (
      <Banner padded variant="info" testId="token-create-no-scopes">
        {t("pat.create.noScopes")}
      </Banner>
    );
  }
  return <TokenForm data={data} onCancel={leave} onCreated={setCreated} />;
}

function grantedSentences(
  scopes: readonly PatCreateFormScope[],
  chosen: ChosenLevels,
  t: ReturnType<typeof useTranslation>,
): readonly { readonly label: string; readonly sentence: string }[] {
  return scopes.flatMap((scope) => {
    const level = scope.levels.find((l) => l.level === chosen[scope.name]);
    if (level === undefined) return [];
    // Without an app sentence the query answers with the option label, which repeats the area name.
    const sentence =
      level.summaryKey === patScopeOptionKey(scope.name, level.level)
        ? t(`pat.create.level.${level.level}`)
        : t(level.summaryKey);
    return [{ label: t(scope.labelKey), sentence }];
  });
}

function ScopeSection({
  scopes,
  chosen,
  onChange,
}: {
  readonly scopes: readonly PatCreateFormScope[];
  readonly chosen: ChosenLevels;
  readonly onChange: (next: ChosenLevels) => void;
}): ReactNode {
  const { Section, Grid, Field, Input } = usePrimitives();
  const t = useTranslation();
  return (
    <Section
      layout="settings-list"
      title={t(fieldKey("scopes"))}
      subtitle={t("pat.create.help.scopes")}
    >
      <Grid columns={1} list>
        {scopes.map((scope) => (
          <Field
            key={scope.name}
            id={`token-scope-${scope.name}`}
            testId={`token-scope-${scope.name}`}
            layout="row"
            label={t(scope.labelKey)}
            {...(scope.descriptionKey !== undefined && { description: t(scope.descriptionKey) })}
          >
            <Input
              kind="select"
              display="radio"
              id={`token-scope-${scope.name}`}
              name={scope.name}
              value={chosen[scope.name] ?? NO_ACCESS}
              onChange={(value) => {
                const level = scope.levels.find((l) => l.level === value)?.level;
                onChange({ ...chosen, [scope.name]: level ?? NO_ACCESS });
              }}
              options={[NO_ACCESS, ...scope.levels.map((l) => l.level)].map((value) => ({
                value,
                label: t(`pat.create.level.${value}`),
              }))}
            />
          </Field>
        ))}
      </Grid>
    </Section>
  );
}

const isWholeDays = (days: number | ""): days is number =>
  typeof days === "number" && Number.isInteger(days) && days >= 1;

function LifetimeField({
  days,
  defaultDays,
  maxDays,
  date,
  showIssue,
  onChange,
}: {
  readonly days: number | "";
  readonly defaultDays: number | undefined;
  readonly maxDays: number;
  // undefined while the input gives no valid expiry date.
  readonly date: string | undefined;
  readonly showIssue: boolean;
  readonly onChange: (days: number | "") => void;
}): ReactNode {
  const { Field, Input } = usePrimitives();
  const t = useTranslation();
  const issue =
    days === ""
      ? { i18nKey: "kumiko.validation.required" }
      : days < 1
        ? { i18nKey: "errors.validation.too_small", params: { minimum: 1 } }
        : { i18nKey: "errors.validation.too_big", params: { maximum: maxDays } };
  return (
    <Field
      id="token-days"
      label={t(fieldKey("expiresInDays"))}
      required
      description={[
        t("pat.create.help.expiresInDays", { defaultDays: defaultDays ?? "" }),
        maxDays >= YEAR_IN_DAYS ? t("pat.create.help.expiresInDays.year") : "",
      ]
        .filter(Boolean)
        .join(" ")}
      {...(date === undefined &&
        showIssue && { issues: [{ path: "expiresInDays", code: "invalid", ...issue }] })}
    >
      <Input
        kind="number"
        integer
        id="token-days"
        name="expiresInDays"
        value={days}
        onChange={(v) => onChange(v ?? "")}
        {...(date !== undefined && { suffix: t("pat.create.expiresInDays.until", { date }) })}
      />
    </Field>
  );
}

// A token that lives no longer than the reminder lead time gets no reminder.
function reminderDaysOf(
  { reminderDaysBefore = 0 }: PatCreateFormData,
  kind: PatCreateFormData["kinds"][number] | undefined,
  days: number | "",
): number | undefined {
  const isReminded = kind?.kind === "api" && isWholeDays(days) && days > reminderDaysBefore;
  return isReminded && reminderDaysBefore > 0 ? reminderDaysBefore : undefined;
}

function TokenForm({
  data,
  onCancel,
  onCreated,
}: {
  readonly data: PatCreateFormData;
  readonly onCancel: () => void;
  readonly onCreated: (created: CreatedToken) => void;
}): ReactNode {
  const { Form, Section, Field, Input, Text, Button, Banner, PageHeader } = usePrimitives();
  const t = useTranslation();
  const locale = useLocale().locale();
  const dispatcher = useDispatcher();
  const pageHeaderSlotAvailable = usePageHeaderSlotAvailable();
  const [name, setName] = useState("");
  const [kindChoice, setKindChoice] = useState<string>();
  // undefined = untouched, so the default follows the chosen kind.
  const [daysInput, setDaysInput] = useState<number | "">();
  const [chosen, setChosen] = useState<ChosenLevels>({});
  const [attempted, setAttempted] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [submitting, setSubmitting] = useState(false);

  const kind = data.kinds.find((k) => k.kind === kindChoice) ?? data.kinds[0];
  const days = daysInput ?? kind?.defaultDays ?? "";
  const maxDays = kind?.maxDays ?? 0;
  const date =
    isWholeDays(days) && days <= maxDays
      ? new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(
          new Date(Date.now() + days * MS_PER_DAY),
        )
      : undefined;
  const grants = grantsOf(data.scopes, chosen);
  const nameMissing = name.trim() === "";

  useUnsavedInputSource(() => name !== "" || grants.length > 0);

  const submit = async (): Promise<void> => {
    setAttempted(true);
    setFailure(undefined);
    if (submitting || kind === undefined || nameMissing || date === undefined) return;
    if (grants.length === 0) return;
    setSubmitting(true);
    const result = await dispatcher.write<Omit<CreatedToken, "kind">>(PatHandlers.create, {
      name: name.trim(),
      scopes: grants,
      kind: kind.kind,
      expiresInDays: days,
    });
    setSubmitting(false);
    if (!result.isSuccess) {
      setFailure(dispatcherErrorTextWithFieldIssues(result.error, t));
      return;
    }
    const exampleQuery = data.scopes.find(
      (scope) => (chosen[scope.name] ?? NO_ACCESS) !== NO_ACCESS && scope.exampleQuery,
    )?.exampleQuery;
    onCreated({
      ...result.data,
      kind: kind.kind,
      ...(data.guideUrl !== undefined && { guideUrl: data.guideUrl }),
      ...(exampleQuery !== undefined && { exampleQuery }),
    });
  };

  const title = t("screen:api-token-create.title");
  const kindKeys = data.kinds.map((k) => k.kind);
  const description = kindKeys.length > 1 ? "both" : (kindKeys[0] ?? "api");
  const errorText =
    failure ?? (attempted && grants.length === 0 ? t("pat.create.error.chooseAccess") : undefined);

  return (
    <>
      {pageHeaderSlotAvailable && <PageHeader title={title} />}
      <Form
        testId="token-create-form"
        {...(!pageHeaderSlotAvailable && { title })}
        onSubmit={() => void submit()}
        screenForm
        fillHeight
        stickyActions
        {...(errorText !== undefined && {
          errorBanner: (
            <Banner variant="error" testId="token-create-error">
              {errorText}
            </Banner>
          ),
        })}
        actions={
          <Button type="submit" variant="primary" loading={submitting} testId="token-create-submit">
            {t("pat.create.submit")}
          </Button>
        }
        secondaryActions={
          <Button variant="secondary" onClick={onCancel}>
            {t("kumiko.actions.cancel")}
          </Button>
        }
        sidebar={
          <TokenSummary
            name={name.trim()}
            date={date}
            granted={grantedSentences(data.scopes, chosen, t)}
            withoutAccess={data.scopes
              .filter((scope) => (chosen[scope.name] ?? NO_ACCESS) === NO_ACCESS)
              .map((scope) => t(scope.labelKey))}
            blockedExamples={
              data.blockedExamples === undefined ? undefined : t(data.blockedExamples)
            }
            reminderDaysBefore={reminderDaysOf(data, kind, days)}
          />
        }
      >
        <Text variant="muted">
          {t(`pat.create.description.${description}`)} {t("pat.create.allRequired")}
        </Text>
        <Section>
          <Field
            id="token-name"
            label={t(fieldKey("name"))}
            required
            description={t("pat.create.help.name")}
            {...(attempted &&
              nameMissing && {
                issues: [{ path: "name", code: "required", i18nKey: "kumiko.validation.required" }],
              })}
          >
            <Input kind="text" id="token-name" name="name" value={name} onChange={setName} />
          </Field>
          {data.kinds.length > 1 && (
            <Field
              id="token-kind"
              label={t(fieldKey("kind"))}
              description={t("pat.create.help.kind")}
            >
              <Input
                kind="select"
                display="radio"
                id="token-kind"
                name="kind"
                value={kind?.kind ?? ""}
                onChange={setKindChoice}
                options={data.kinds.map((k) => ({
                  value: k.kind,
                  label: t(fieldOptionLabelKey(PAT_FEATURE, ACTION_FORM_ENTITY, "kind", k.kind)),
                }))}
              />
            </Field>
          )}
          <LifetimeField
            days={days}
            defaultDays={kind?.defaultDays}
            maxDays={maxDays}
            date={date}
            showIssue={attempted || daysInput !== undefined}
            onChange={setDaysInput}
          />
        </Section>
        <ScopeSection scopes={data.scopes} chosen={chosen} onChange={setChosen} />
        <Text variant="small">{t("pat.create.reauthNote")}</Text>
      </Form>
    </>
  );
}
