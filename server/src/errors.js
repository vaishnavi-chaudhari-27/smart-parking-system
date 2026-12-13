// An error with an HTTP status and a short machine-readable code.
export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message || code);
    this.status = status;
    this.code = code;
    if (details) this.details = details; // extra data for the client (e.g. the clashing window)
  }
}
