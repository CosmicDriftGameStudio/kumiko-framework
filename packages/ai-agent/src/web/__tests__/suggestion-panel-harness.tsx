import { mock } from "bun:test";
import {
  AppFeaturesProvider,
  createStaticLocaleResolver,
  DispatcherProvider,
  type FeatureSchema,
  kumikoDefaultTranslations,
  LocaleProvider,
  NavProvider,
  PrimitivesProvider,
  translationsByLocaleFromKeys,
  UserRolesProvider,
} from "@cosmicdrift/kumiko-renderer";
import type { Dispatcher, DispatcherStatus } from "@cosmicdrift/kumiko-renderer/headless";
import { createStore } from "@cosmicdrift/kumiko-renderer/headless";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { ATTACHMENT_POLICY_QN } from "../../attachments.ts";
import {
  CAPABILITY_AVAILABILITY_QN,
  SLASH_COMMANDS_QN,
  SPEECH_POLICY_QN,
  TRANSCRIBE_POLICY_QN,
} from "../../constants.ts";
import { AI_AGENT_I18N } from "../../i18n/index.ts";
import { AgentLayer } from "../agent-layer.tsx";
import { AgentProvider } from "../agent-provider.tsx";
import { AgentTrigger } from "../agent-trigger.tsx";

export const TRANSLATIONS = translationsByLocaleFromKeys({ ...AI_AGENT_I18N });
export const GENERIC_TEXT = "Tell me about this view";

const FEATURES: readonly FeatureSchema[] = [
  {
    featureName: "app",
    entities: {},
    screens: ["alpha-list", "beta-list", "gamma-list"].map((id) => ({
      id,
      type: "entityList" as const,
      entity: "thing",
      columns: ["name"],
    })),
  },
];

const dispatcher = {
  write: async () => ({ isSuccess: true, data: {} }),
  query: async (type: string) => {
    if (type === ATTACHMENT_POLICY_QN) {
      return {
        isSuccess: true,
        data: {
          enabled: false,
          types: [],
          maxAttachmentsPerConversation: 0,
          maxBytesPerConversation: 0,
        },
      };
    }
    if (type === SPEECH_POLICY_QN) return { isSuccess: true, data: { enabled: false } };
    if (type === TRANSCRIBE_POLICY_QN) {
      return { isSuccess: true, data: { enabled: false, streaming: false } };
    }
    if (type === CAPABILITY_AVAILABILITY_QN) {
      return { isSuccess: true, data: { capabilities: { text: { available: true } } } };
    }
    if (type === SLASH_COMMANDS_QN) return { isSuccess: true, data: { commands: [] } };
    if (type === "config:query:values") return { isSuccess: true, data: {} };
    return { isSuccess: true, data: { rows: [], turns: [] } };
  },
  batch: async () => ({ isSuccess: true, results: [] }),
  statusStore: createStore<DispatcherStatus>("online"),
  stream: () => (async function* () {})(),
  pendingWrites: () => [],
  pendingFiles: () => [],
  // @cast-boundary test-stub — only the members above are exercised by AgentProvider/AgentLayer.
} as unknown as Dispatcher;

export function renderPanel(screenContent: ReactNode) {
  const nav = {
    route: { screenId: "inbox" },
    navigate: mock(),
    replace: mock(),
    hrefFor: () => "/",
    searchParams: {},
    setSearchParams: mock(),
  };
  const wrapper = ({ children }: { readonly children: ReactNode }): ReactNode => (
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[kumikoDefaultTranslations, TRANSLATIONS]}
    >
      <PrimitivesProvider value={defaultPrimitives}>
        <DispatcherProvider dispatcher={dispatcher}>
          <AppFeaturesProvider features={FEATURES}>
            <UserRolesProvider roles={undefined}>
              <NavProvider value={nav}>
                <AgentProvider>{children}</AgentProvider>
              </NavProvider>
            </UserRolesProvider>
          </AppFeaturesProvider>
        </DispatcherProvider>
      </PrimitivesProvider>
    </LocaleProvider>
  );
  const view = render(
    <>
      <AgentTrigger />
      {screenContent}
      <AgentLayer defaultMode="floating" />
    </>,
    { wrapper },
  );
  fireEvent.click(screen.getByTestId("ai-agent-trigger"));
  return view;
}

export function chipTexts(): readonly (string | null)[] {
  return screen.queryAllByTestId(/^ai-agent-suggestion-/).map((chip) => chip.textContent);
}
