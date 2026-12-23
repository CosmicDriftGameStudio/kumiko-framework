import type { TreeNode } from "@cosmicdrift/kumiko-framework/engine";
import { useEffect, useMemo, useRef, useState } from "react";
import type { NavNode } from "../../headless/index.ts";
import { createLiveRefetchScheduler } from "../../hooks/live-refetch-scheduler.ts";
import { useRefetchEvents } from "../../hooks/use-refetch-events.ts";
import { useTranslation } from "../../i18n.tsx";
import { useNavEntities, useNavProviders } from "../app/nav-providers-context.tsx";

// A stable empty-list reference prevents a new `[]` on every render from
// destabilizing the SSE subscription's useEffect dependencies.
const EMPTY_ENTITY_LIST: readonly string[] = [];

// Adapts provider-emitted TreeNodes to renderable NavNodes. Synthetic QNs use
// the parent QN and index label, remaining stable as long as emit order is
// stable. Static children are converted recursively. ponytail: a
// TreeChildrenSubscribe-Function supplied as children is treated as a leaf;
// nested dynamic providers have no consumer today. The upgrade path is to
// register synthetic QNs when such a provider emits them.
function treeNodeToNavNode(tn: TreeNode, parentQn: string, idx: number): NavNode {
  const qualifiedName = `${parentQn}/${idx}-${tn.label}`;
  const children = Array.isArray(tn.children)
    ? tn.children.map((c, i) => treeNodeToNavNode(c, qualifiedName, i))
    : [];
  return {
    qualifiedName,
    label: tn.label,
    ...(tn.labelKey !== undefined && { labelKey: tn.labelKey }),
    order: idx,
    children,
    ...(tn.icon !== undefined && { icon: tn.icon }),
    ...(tn.target !== undefined && { target: tn.target }),
    ...(tn.actions !== undefined && { actions: tn.actions }),
    ...(tn.createAction !== undefined && { createAction: tn.createAction }),
  };
}

// Lazy provider children with SSE live refresh for a `provider: true` node.
// Subscription starts only when the node is expanded (enabled). The
// treeEntities list, keyed by QN, re-fires the provider on entity events so
// newly created nodes appear live. The logic mirrors VisualTree.ProviderBranch.
export function useNavProviderChildren(
  qn: string,
  enabled: boolean,
): { readonly nodes: readonly NavNode[] | null; readonly error: string | null } {
  const providers = useNavProviders();
  const entitiesMap = useNavEntities();
  const subscribeLive = useRefetchEvents();
  const t = useTranslation();
  const provider = providers.get(qn);
  const entities = entitiesMap.get(qn) ?? EMPTY_ENTITY_LIST;
  const [raw, setRaw] = useState<readonly TreeNode[] | null>(null);
  const [failure, setFailure] = useState<{ readonly message: string | undefined } | null>(null);
  const [attempt, setAttempt] = useState(0);
  // A live refresh keeps the current nodes on screen instead of blanking them.
  const keepNodesOnRefire = useRef(false);

  useEffect(() => {
    if (!enabled || entities.length === 0) return;
    const scheduler = createLiveRefetchScheduler(() => {
      keepNodesOnRefire.current = true;
      setAttempt((n) => n + 1);
    });
    const unsubs = entities.map((e) => subscribeLive(e, scheduler.trigger));
    return () => {
      for (const u of unsubs) u();
      scheduler.dispose();
    };
  }, [enabled, entities, subscribeLive]);

  // `attempt` triggers an SSE refresh and a new subscription, although Biome
  // cannot see its use in the body; semantically, it is the refire trigger.
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt = re-fire trigger
  useEffect(() => {
    if (!enabled) {
      setRaw(null);
      setFailure(null);
      return;
    }
    if (provider === undefined) {
      setFailure({ message: undefined });
      return;
    }
    setFailure(null);
    if (!keepNodesOnRefire.current) setRaw(null);
    keepNodesOnRefire.current = false;
    try {
      const subscribe = provider();
      try {
        return subscribe(setRaw, (e) =>
          setFailure({ message: e instanceof Error ? e.message : String(e) }),
        );
      } catch (e) {
        setFailure({ message: e instanceof Error ? e.message : undefined });
      }
    } catch (e) {
      setFailure({ message: e instanceof Error ? e.message : undefined });
    }
    return undefined;
  }, [enabled, provider, attempt]);

  const nodes = useMemo(
    () => (raw === null ? null : raw.map((tn, i) => treeNodeToNavNode(tn, qn, i))),
    [raw, qn],
  );
  const error = failure === null ? null : (failure.message ?? t("kumiko.nav.provider-error"));
  return { nodes, error };
}
