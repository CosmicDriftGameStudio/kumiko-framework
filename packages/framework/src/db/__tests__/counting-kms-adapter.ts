import { InMemoryKmsAdapter } from "../../crypto/in-memory-kms-adapter.ts";
import type { SubjectDek, SubjectId } from "../../crypto/kms-adapter.ts";

export class CountingKmsAdapter extends InMemoryKmsAdapter {
  keyLookups = 0;
  isNextLookupLost = false;

  override async getKey(subject: SubjectId): Promise<SubjectDek> {
    this.keyLookups += 1;
    if (this.isNextLookupLost) {
      this.isNextLookupLost = false;
      throw new Error("connection lost");
    }
    return super.getKey(subject);
  }
}
