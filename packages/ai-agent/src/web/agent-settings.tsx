import {
  useAppFeatures,
  useDispatcher,
  useMutation,
  useNav,
  usePrimitives,
  useQuery,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { DetailList, StatusBadge } from "@cosmicdrift/kumiko-renderer/web";
import { useCallback, useState } from "react";
import { MY_PERMISSIONS_SCREEN_ID, PERMISSION_LIST_QN, SET_PERMISSION_QN } from "../constants.ts";
import { handlerLabel } from "../lib/handler-label.ts";
import { extractNextPermissionCursor, extractPermissionRows } from "../lib/permission-rows.ts";
import { useAgentState } from "./agent-provider.tsx";
import type { VoiceSettings } from "./use-voice-settings.ts";

// Upper bound on pages walked by reset-all, so a misbehaving cursor can never loop forever.
const MAX_RULE_PAGES = 100;

export function AgentSettings({ voiceSettings }: { readonly voiceSettings: VoiceSettings }) {
  const { sendAfterDictation, handsFree } = voiceSettings;
  const t = useTranslation();
  const nav = useNav();
  const features = useAppFeatures();
  const agent = useAgentState();
  const { Button, Field, Input, Link, Text } = usePrimitives();
  const { data, refetch } = useQuery(PERMISSION_LIST_QN, {});
  const dispatcher = useDispatcher();
  const resetRule = useMutation(SET_PERMISSION_QN);
  const rows = extractPermissionRows(data);
  const hasMoreRules = extractNextPermissionCursor(data) !== null;

  const [resetFailed, setResetFailed] = useState(false);

  // One mutation instance tracks one call at a time, so rules are reset one after the other.
  const resetRules = useCallback(
    async (handlerQns: readonly string[]) => {
      setResetFailed(false);
      for (const handlerQn of handlerQns) {
        const result = await resetRule.mutate({ handlerQn, decision: "ask" });
        if (!result.isSuccess) {
          setResetFailed(true);
          break;
        }
      }
      await refetch();
    },
    [resetRule, refetch],
  );

  const resetOne = useCallback(
    (handlerQn: string) => {
      void resetRules([handlerQn]);
    },
    [resetRules],
  );

  // The list shows only the first page, but "reset all" must revoke every standing
  // "always" rule, so it walks all pages before writing.
  const resetAll = useCallback(async () => {
    const handlerQns: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < MAX_RULE_PAGES; page++) {
      const result = await dispatcher.query<unknown>(
        PERMISSION_LIST_QN,
        cursor === null ? {} : { cursor },
      );
      if (!result.isSuccess) {
        setResetFailed(true);
        return;
      }
      handlerQns.push(...extractPermissionRows(result.data).map((row) => row.handlerQn));
      cursor = extractNextPermissionCursor(result.data);
      if (cursor === null) break;
    }
    await resetRules(handlerQns);
  }, [dispatcher, resetRules]);

  return (
    <div data-testid="ai-agent-settings" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <Field id="ai-agent-read-only" label={t("ai-agent:ui.readOnlyToggle")} layout="inline">
          <Input
            kind="boolean"
            id="ai-agent-read-only"
            name="ai-agent-read-only"
            value={agent.readOnly}
            onChange={agent.setReadOnly}
          />
        </Field>
        <span className="text-xs text-muted-foreground">{t("ai-agent:ui.readOnlyHint")}</span>
      </div>
      {rows.length > 0 ? (
        <div className="flex flex-col gap-2 border-t pt-4">
          <span className="text-sm font-medium">{t("ai-agent:ui.settingsRulesHeading")}</span>
          <span className="text-xs text-muted-foreground">
            {t("ai-agent:ui.settingsRulesHint")}
          </span>
          <DetailList
            testId="ai-agent-settings-rules"
            rows={rows.map((row) => ({
              id: row.handlerQn,
              label: handlerLabel(features, row.handlerQn, t),
              value: (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => resetOne(row.handlerQn)}
                  disabled={resetRule.pending}
                  testId={`ai-agent-settings-rule-delete-${row.handlerQn}`}
                >
                  {t("ai-agent:ui.settingsRuleDelete")}
                </Button>
              ),
            }))}
          />
        </div>
      ) : null}
      {hasMoreRules ? (
        <Text testId="ai-agent-settings-rules-more">{t("ai-agent:ui.settingsRulesMore")}</Text>
      ) : null}
      <div className="flex flex-wrap items-center gap-3 empty:hidden">
        {rows.length > 1 || hasMoreRules ? (
          <Button
            type="button"
            variant="secondary"
            onClick={() => void resetAll()}
            disabled={resetRule.pending}
            testId="ai-agent-settings-reset-all"
          >
            {t("ai-agent:ui.settingsResetAll")}
          </Button>
        ) : null}
        {resetFailed ? (
          <StatusBadge tone="bad" testId="ai-agent-settings-reset-failed">
            {t("ai-agent:ui.settingsResetFailed")}
          </StatusBadge>
        ) : null}
        {hasMoreRules ? (
          <Link href={nav.hrefFor({ screenId: MY_PERMISSIONS_SCREEN_ID })}>
            {t("ai-agent:nav.myPermissions")}
          </Link>
        ) : null}
      </div>
      <div className="flex flex-col gap-4 border-t pt-4">
        <span className="text-sm font-medium">{t("ai-agent:ui.settingsVoiceHeading")}</span>
        <Field
          id="ai-agent-send-after-dictation"
          label={t("ai-agent:ui.sendAfterDictationToggle")}
          layout="inline"
        >
          <Input
            kind="boolean"
            id="ai-agent-send-after-dictation"
            name="ai-agent-send-after-dictation"
            value={sendAfterDictation.enabled}
            onChange={sendAfterDictation.setEnabled}
          />
        </Field>
        <Field
          id="ai-agent-hands-free-setting"
          label={t("ai-agent:ui.handsFreeSetting")}
          layout="inline"
        >
          <Input
            kind="boolean"
            id="ai-agent-hands-free-setting"
            name="ai-agent-hands-free-setting"
            value={handsFree.enabled}
            onChange={handsFree.setEnabled}
          />
        </Field>
      </div>
    </div>
  );
}
