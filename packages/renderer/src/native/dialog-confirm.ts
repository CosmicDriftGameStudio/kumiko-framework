import { useTranslation } from "../i18n.tsx";
import { useNativeToast } from "./toast.tsx";

export function useConfirmFailureToast(): (error: unknown) => void {
  const t = useTranslation();
  const toast = useNativeToast();
  return (error) =>
    toast({
      intent: "error",
      title: t("kumiko.rowAction.failed"),
      description: error instanceof Error ? error.message : String(error),
    });
}
