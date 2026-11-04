/**
 * Errors thrown by the Quorumz client and tools.
 *
 * Every error the API answers is an {@link APIError}. The two you are most
 * likely to handle have their own class:
 *
 * - {@link PaymentRequiredError} for HTTP 401 and 402: the call needs an API
 *   key or credits. Its message says how to get them, and that x402
 *   pay-per-call works over plain HTTP.
 * - {@link RateLimitError} for HTTP 429.
 *
 * Network failures (DNS, TLS, a reset connection) are thrown by `fetch`
 * unchanged.
 */

export const KEYS_URL = "https://sense.quorumz.com/agents/keys";
export const DOCS_URL = "https://sense.quorumz.com/agents/docs";

/** Base class for every error thrown by this package. */
export class QuorumzError extends Error {
  override name = "QuorumzError";
}

/** The API answered with an HTTP error status. */
export class APIError extends QuorumzError {
  override name = "APIError";
  /** The HTTP status code. */
  readonly status: number;
  /** The response body: parsed JSON when it was JSON, else the text. */
  readonly body: unknown;

  constructor(message: string, options: { status: number; body?: unknown }) {
    super(message);
    this.status = options.status;
    this.body = options.body;
  }
}

/**
 * HTTP 401 or 402: the call needs an API key or credits.
 *
 * `status` is 401 when the key was rejected and 402 when payment is
 * required (no key, or a key with no free calls or credits left).
 */
export class PaymentRequiredError extends APIError {
  override name = "PaymentRequiredError";
  /** The server's reason, e.g. `"invalid api key"`, `"no_credits"` or `"trial_over"`. */
  readonly reason: string | undefined;
  /** What the call costs in USD, when the server quoted it. */
  readonly priceUsd: number | undefined;
  /** The decoded x402 `PAYMENT-REQUIRED` challenge (402 only), with its `accepts` list. */
  readonly paymentRequired: Record<string, unknown> | undefined;
  /** Where to get an API key or buy credits. */
  readonly keysUrl: string;

  constructor(
    message: string,
    options: {
      status: number;
      body?: unknown;
      reason?: string | undefined;
      priceUsd?: number | undefined;
      paymentRequired?: Record<string, unknown> | undefined;
      keysUrl?: string | undefined;
    },
  ) {
    super(message, options);
    this.reason = options.reason;
    this.priceUsd = options.priceUsd;
    this.paymentRequired = options.paymentRequired;
    this.keysUrl = options.keysUrl ?? KEYS_URL;
  }
}

/** HTTP 429: too many requests. `retryAfter` is in seconds, when the server sent it. */
export class RateLimitError extends APIError {
  override name = "RateLimitError";
  readonly retryAfter: number | undefined;

  constructor(message: string, options: { body?: unknown; retryAfter?: number | undefined }) {
    super(message, { status: 429, body: options.body });
    this.retryAfter = options.retryAfter;
  }
}

/** HTTP 404: no quorum or article with that id. A 404 is never charged. */
export class NotFoundError extends APIError {
  override name = "NotFoundError";
}
