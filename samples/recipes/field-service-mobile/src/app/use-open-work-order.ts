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

export function useOpenWorkOrder(): OpenWorkOrder | null {
  const { route } = useNav();
  const id = isOrderFileRoute(route?.screenId) ? route?.entityId : undefined;
  const { data } = useQuery<OpenWorkOrder>(Qn.workOrderFile, { id }, { enabled: id !== undefined });
  return id === undefined || data === undefined || data === null ? null : data;
}
