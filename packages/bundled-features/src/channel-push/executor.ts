import { createEntityExecutor } from "@cosmicdrift/kumiko-framework/engine";
import { pushDeviceEntity } from "./entity.ts";

export const { executor: pushDeviceExecutor, table: pushDeviceTable } =
  createEntityExecutor(pushDeviceEntity);
