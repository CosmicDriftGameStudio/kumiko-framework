import { useState } from "react";
import { rendererError } from "../dev-console.ts";

export type UseSubmitResult<TError> = {
  readonly submitting: boolean;
  readonly error: TError | null;
  readonly setError: (error: TError | null) => void;
  /** `work` returns the error to show, or null. A thrown error shows `unexpected`. */
  readonly submit: (work: () => Promise<TError | null>) => Promise<void>;
};

export function useSubmit<TError>(unexpected: TError): UseSubmitResult<TError> {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<TError | null>(null);

  const submit = async (work: () => Promise<TError | null>): Promise<void> => {
    setSubmitting(true);
    setError(null);
    try {
      const failure = await work();
      // null keeps what the work itself put there through setError.
      if (failure !== null) setError(() => failure);
    } catch (cause) {
      rendererError("[kumiko] submit failed", cause);
      setError(() => unexpected);
    } finally {
      setSubmitting(false);
    }
  };

  return { submitting, error, setError, submit };
}
