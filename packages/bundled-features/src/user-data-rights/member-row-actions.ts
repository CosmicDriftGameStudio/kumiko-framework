import { i18nKey, type RowAction } from "@cosmicdrift/kumiko-framework/engine";
import { USER_STATUS } from "../user/index.ts";
import { UserDataRightsHandlers } from "./web/constants.ts";

const ACTIVE_MEMBER_ROW = { field: "status", eq: "active" } as const;
const ACTIVE_USER_ON_ACTIVE_MEMBER_ROW = {
  all: [ACTIVE_MEMBER_ROW, { field: "userStatus", eq: USER_STATUS.Active }],
} as const;
const RESTRICTED_USER_ON_ACTIVE_MEMBER_ROW = {
  all: [ACTIVE_MEMBER_ROW, { field: "userStatus", eq: USER_STATUS.Restricted }],
} as const;

export const DATA_RIGHTS_MEMBER_ROW_ACTIONS: readonly RowAction[] = [
  {
    kind: "writeHandler",
    id: "export-member-data",
    label: i18nKey("userDataRights.members.export.label"),
    handler: UserDataRightsHandlers.requestExportForUser,
    payload: { map: { userId: "userId" } },
    confirm: i18nKey("userDataRights.members.export.confirm"),
    confirmLabel: i18nKey("userDataRights.members.export.confirmLabel"),
    visible: ACTIVE_MEMBER_ROW,
  },
  {
    kind: "writeHandler",
    id: "restrict-member-account",
    label: i18nKey("userDataRights.members.restrict.label"),
    handler: UserDataRightsHandlers.restrictAccount,
    payload: { map: { userId: "userId" } },
    confirm: i18nKey("userDataRights.members.restrict.confirm"),
    confirmLabel: i18nKey("userDataRights.members.restrict.confirmLabel"),
    visible: ACTIVE_USER_ON_ACTIVE_MEMBER_ROW,
  },
  {
    kind: "writeHandler",
    id: "lift-member-restriction",
    label: i18nKey("userDataRights.members.lift.label"),
    handler: UserDataRightsHandlers.liftRestriction,
    payload: { map: { userId: "userId" } },
    confirm: i18nKey("userDataRights.members.lift.confirm"),
    confirmLabel: i18nKey("userDataRights.members.lift.confirmLabel"),
    visible: RESTRICTED_USER_ON_ACTIVE_MEMBER_ROW,
  },
  {
    kind: "writeHandler",
    id: "delete-member-account",
    label: i18nKey("userDataRights.members.delete.label"),
    handler: UserDataRightsHandlers.requestDeletionForUser,
    payload: { map: { userId: "userId" } },
    confirm: i18nKey("userDataRights.members.delete.confirm"),
    confirmLabel: i18nKey("userDataRights.members.delete.confirmLabel"),
    style: "danger",
    visible: ACTIVE_USER_ON_ACTIVE_MEMBER_ROW,
  },
];
