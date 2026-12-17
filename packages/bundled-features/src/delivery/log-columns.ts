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
    hideOnNarrow: true,
  },
  {
    field: "type",
    label: i18nKey("delivery.log.col.type"),
    narrowInline: true,
    renderer: { react: { __component: DELIVERY_TYPE_CELL_COMPONENT } },
  },
  {
    field: "channel",
    label: i18nKey("delivery.log.col.channel"),
    narrowInline: true,
    renderer: { react: { __component: DELIVERY_CHANNEL_CELL_COMPONENT } },
  },
  {
    field: "recipientLabel",
    label: i18nKey("delivery.log.col.recipient"),
    narrowInline: true,
  },
  {
    field: "status",
    label: i18nKey("delivery.log.col.status"),
    renderer: { react: { __component: DELIVERY_STATUS_CELL_COMPONENT } },
  },
  {
    field: "error",
    label: i18nKey("delivery.log.col.error"),
    renderer: { react: { __component: DELIVERY_ERROR_CELL_COMPONENT } },
  },
] as const satisfies readonly ListColumnSpec[];

// Address history: the header names the person, so the recipient stays out.
export const DELIVERY_HISTORY_COLUMNS = [
  DELIVERY_LOG_COLUMNS[0],
  DELIVERY_LOG_COLUMNS[1],
  DELIVERY_LOG_COLUMNS[2],
  DELIVERY_LOG_COLUMNS[3],
  DELIVERY_LOG_COLUMNS[5],
  { ...DELIVERY_LOG_COLUMNS[6], multiline: true },
] as const satisfies readonly ListColumnSpec[];
