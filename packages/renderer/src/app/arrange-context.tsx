import type { EntityListArrange } from "@cosmicdrift/kumiko-framework/ui-types";
import { createContext, type ReactNode, useCallback, useContext, useMemo } from "react";
import { useOptionalDispatcher } from "../context/dispatcher-context.tsx";
import { useTranslation } from "../i18n.tsx";
import { type ArrangePosition, isSameArrangePosition } from "./arrange-model.ts";
import { useClientActionRuntime } from "./client-actions.tsx";
import { dispatcherErrorText } from "./write-failed-error.ts";

export type ArrangeMove = {
  readonly id: string;
  /** What the row shows as its title. */
  readonly label: string;
  readonly from: ArrangePosition;
  readonly to: ArrangePosition;
  /** Title of the new parent row; only named when the row changes its parent. */
  readonly parentLabel?: string;
};

export type ArrangeApi = {
  readonly hint: string | undefined;
  /** Resolves once the outer list shows the new order, open sub-lists reload on their own;
   *  false: nothing was stored. */
  readonly move: (move: ArrangeMove) => Promise<boolean>;
};

const ArrangeContext = createContext<ArrangeApi | undefined>(undefined);
const ArrangeParentContext = createContext<string | null>(null);

/** Undefined where the rows cannot be arranged. */
export function useArrange(): ArrangeApi | undefined {
  return useContext(ArrangeContext);
}

/** Id of the row whose sub-rows this list shows; null in the outer list. */
export function useArrangeParentId(): string | null {
  return useContext(ArrangeParentContext);
}

export function ArrangeProvider({
  api,
  parentId = null,
  children,
}: {
  readonly api: ArrangeApi | undefined;
  readonly parentId?: string | null;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <ArrangeContext.Provider value={api}>
      <ArrangeParentContext.Provider value={parentId}>{children}</ArrangeParentContext.Provider>
    </ArrangeContext.Provider>
  );
}

export function useArrangeApi(
  arrange: EntityListArrange | undefined,
  refresh: () => Promise<void>,
): ArrangeApi | undefined {
  const dispatcher = useOptionalDispatcher();
  const { notify } = useClientActionRuntime();
  const t = useTranslation();
  const handler = arrange?.handler;

  const store = useCallback(
    async (id: string, position: ArrangePosition): Promise<boolean> => {
      if (handler === undefined || dispatcher === undefined) return false;
      const result = await dispatcher.write(handler, { id, ...position });
      if (!result.isSuccess)
        notify?.({ tone: "error", text: dispatcherErrorText(result.error, t) });
      // Also after a failure: someone else may have changed the order meanwhile.
      await refresh();
      return result.isSuccess;
    },
    [dispatcher, handler, notify, refresh, t],
  );

  const move = useCallback(
    async ({ id, label, from, to, parentLabel }: ArrangeMove): Promise<boolean> => {
      if (isSameArrangePosition(from, to)) return false;
      if (!(await store(id, to))) return false;
      const joined = from.parentId !== to.parentId && parentLabel !== undefined;
      notify?.({
        tone: "success",
        text: joined
          ? t("kumiko.list.arrange.joined", { label, parent: parentLabel })
          : t("kumiko.list.arrange.moved", { label }),
        action: { label: t("kumiko.rowAction.undo"), onPress: () => void store(id, from) },
      });
      return true;
    },
    [notify, store, t],
  );

  const hint = arrange?.hint === undefined ? undefined : t(arrange.hint);
  return useMemo(
    () => (handler === undefined || dispatcher === undefined ? undefined : { hint, move }),
    [handler, dispatcher, hint, move],
  );
}
