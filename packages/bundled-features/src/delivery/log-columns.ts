import { i18nKey } from "@cosmicdrift/kumiko-framework/engine";
import type { ListColumnSpec } from "@cosmicdrift/kumiko-framework/ui-types";
import {
  DELIVERY_CHANNEL_CELL_COMPONENT,
  DELIVERY_ERROR_CELL_COMPONENT,
  DELIVERY_STATUS_CELL_COMPONENT,
  DELIVERY_TIME_CELL_COMPONENT,
  DELIVERY_TYPE_CELL_COMPONENT,
} from "./constants.ts";

export const DELIVERY_LOG_COLUMNS = [
  {
    field: "createdAt",
    label: i18nKey("delivery.log.col.createdAt"),
    renderer: { react: { __component: DELIVERY_TIME_CELL_COMPONENT } },
  },
  {
    field: "tenantId",
    label: i18nKey("delivery.log.col.tenantId"),
    refEntity: "tenant:tenant",
    refLabelField: "name",
  },
  {
    field: "type",
    label: i18nKey("delivery.log.col.type"),
    renderer: { react: { __component: DELIVERY_TYPE_CELL_COMPONENT } },
  },
  {
    field: "channel",
    label: i18nKey("delivery.log.col.channel"),
    renderer: { react: { __component: DELIVERY_CHANNEL_CELL_COMPONENT } },
  },
  {
    field: "recipientLabel",
    label: i18nKey("delivery.log.col.recipient"),
    hideOnNarrow: true,
  },
  {
    field: "status",
    label: i18nKey("delivery.log.col.status"),
    hideOnNarrow: true,
    renderer: { react: { __component: DELIVERY_STATUS_CELL_COMPONENT } },
  },
  {
    field: "error",
    label: i18nKey("delivery.log.col.error"),
    hideOnNarrow: true,
    renderer: { react: { __component: DELIVERY_ERROR_CELL_COMPONENT } },
  },
] as const satisfies readonly ListColumnSpec[];
