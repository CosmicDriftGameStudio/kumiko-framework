import type { ReactNode } from "react";

/** A document as a centred sheet of paper; prints without frame, shadow or padding. */
export function PaperSheet({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <article className="mx-auto flex w-full max-w-3xl flex-col gap-6 rounded-sm border bg-card p-6 text-sm shadow-sm sm:p-10 print:border-0 print:p-0 print:shadow-none">
      {children}
    </article>
  );
}
