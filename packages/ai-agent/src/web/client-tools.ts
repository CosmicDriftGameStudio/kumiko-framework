import {
  type ScreenTarget,
  useNav,
  useNavigateWithInitialValues,
} from "@cosmicdrift/kumiko-renderer";
import { useCallback } from "react";

export type AgentClientTools = {
  readonly navigate: (entity: string, id: string) => void;
  readonly recordHref: (entity: string, id: string) => string;
  readonly openForm: (
    screenId: string,
    values: Readonly<Record<string, unknown>>,
    entityId?: string,
  ) => void;
  readonly openScreen: (
    target: ScreenTarget,
    searchParams?: Readonly<Record<string, string>>,
  ) => void;
};

export function useAgentClientTools(): AgentClientTools {
  const nav = useNav();
  const navigateWithInitialValues = useNavigateWithInitialValues();

  const navigate = useCallback(
    (entity: string, id: string) => {
      nav.navigate({ entity, id });
    },
    [nav],
  );

  const recordHref = useCallback(
    (entity: string, id: string) => nav.hrefFor({ entity, id }),
    [nav],
  );

  // Values stay in memory: in the URL a crafted link could forge the prefill.
  const openForm = useCallback(
    (screenId: string, values: Readonly<Record<string, unknown>>, entityId?: string) => {
      navigateWithInitialValues(
        entityId === undefined ? { screenId } : { screenId, entityId },
        values,
      );
    },
    [navigateWithInitialValues],
  );

  const openScreen = useCallback(
    (target: ScreenTarget, searchParams?: Readonly<Record<string, string>>) => {
      nav.navigate(target, searchParams === undefined ? undefined : { searchParams });
    },
    [nav],
  );

  return { navigate, recordHref, openForm, openScreen };
}
