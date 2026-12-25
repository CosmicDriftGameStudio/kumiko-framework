/** A provider's model listing answered with an HTTP error; the status lets callers tell a rejected key from an outage. */
export class ModelListingHttpError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`model listing failed with HTTP ${status}`);
    this.name = "ModelListingHttpError";
    this.status = status;
  }
}
