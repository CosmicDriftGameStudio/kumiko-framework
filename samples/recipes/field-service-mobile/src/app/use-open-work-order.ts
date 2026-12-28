import { useNav, useQuery } from "@cosmicdrift/kumiko-renderer";
import { Qn } from "../constants.ts";

export type OpenWorkOrder = {
  readonly id: string;
  readonly number: string;
  readonly title: string;
  readonly canStart: boolean;
  readonly canComplete: boolean;
  readonly notesCount: number;
};

const FILE_SCREEN_ID = "work-order-file";
const TODAY_SCREEN_ID = "today";

export const isTodayRoute = (screenId: string | undefined): boolean =>
  screenId === TODAY_SCREEN_ID || screenId === Qn.todayScreen;

export function isOrderFileRoute(screenId: string | undefined): boolean {
  return screenId === FILE_SCREEN_ID || screenId === Qn.workOrderFileScreen;
}

// From the route, so it is known before the record has loaded or when loading it failed.
export function useOpenWorkOrderId(): string | undefined {
  const { route } = useNav();
  return isOrderFileRoute(route?.screenId) ? route?.entityId : undefined;
}

export function useOpenWorkOrder(): OpenWorkOrder | null {
  const id = useOpenWorkOrderId();
  const { data } = useQuery<OpenWorkOrder>(Qn.workOrderFile, { id }, { enabled: id !== undefined });
  return id === undefined || data === undefined || data === null ? null : data;
}
