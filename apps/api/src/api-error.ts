import { HttpException } from "@nestjs/common";
export class ApiError extends HttpException {
  /** Optional structured data returned with the error (never secrets of others). */
  details?: Record<string, unknown>;
  constructor(
    status: number,
    public readonly code: string,
    message: string,
    public readonly fields: string[] = [],
    public readonly retryAfterSeconds?: number,
  ) {
    super(message, status);
  }
  withDetails(details: Record<string, unknown>) {
    this.details = details;
    return this;
  }
}
