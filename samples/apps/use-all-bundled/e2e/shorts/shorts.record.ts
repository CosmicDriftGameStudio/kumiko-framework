// @runtime test
import { runShorts } from "@cosmicdrift/kumiko-testing/video";
import { SHORT_LIST } from "./index.ts";

runShorts(SHORT_LIST, import.meta.dir);
