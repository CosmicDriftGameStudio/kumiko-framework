import {
  useAgentState,
  useTextAssistantAvailable,
  useTurnSendContext,
} from "@cosmicdrift/kumiko-ai-agent/web";
import { useMutation } from "@cosmicdrift/kumiko-renderer";
import { type NoteSource, Qn } from "../constants.ts";
import { type OpenWorkOrder, useOpenWorkOrder, useOpenWorkOrderId } from "./use-open-work-order.ts";

export type NoteOrPlan = {
  readonly order: OpenWorkOrder | null;
  readonly assistantReady: boolean;
  readonly pending: boolean;
  readonly saveNote: (text: string, source: NoteSource, photo?: string) => Promise<boolean>;
  readonly submitText: (text: string, source: NoteSource) => Promise<boolean>;
};

// Without a text provider the assistant cannot plan, so typed or spoken text becomes a plain note.
export function useNoteOrPlan(): NoteOrPlan {
  const createNote = useMutation(Qn.fieldNoteCreate);
  const order = useOpenWorkOrder();
  const workOrderId = useOpenWorkOrderId();
  const agent = useAgentState();
  const sendContext = useTurnSendContext();
  const assistantReady = useTextAssistantAvailable();

  const saveNote = async (text: string, source: NoteSource, photo?: string): Promise<boolean> => {
    const result = await createNote.mutate({
      text,
      source,
      ...(workOrderId !== undefined && { workOrderId }),
      ...(photo !== undefined && { photo }),
    });
    return result.isSuccess;
  };
  const askForPlan = async (text: string): Promise<boolean> => {
    agent.setOpen(true);
    void agent.send(text, sendContext);
    return true;
  };
  const submitText = (text: string, source: NoteSource): Promise<boolean> =>
    assistantReady ? askForPlan(text) : saveNote(text, source);

  return { order, assistantReady, pending: createNote.pending, saveNote, submitText };
}
