const TRANSIENT_STATUSES = new Set([502, 503, 504]);

/**
 * Global catalogs load in the background and nothing asks the user to retry them: keep trying, whatever the
 * failure, until one attempt succeeds.
 */
export const catalogRetry = {
	retry: true,
	retryDelay: (failureCount: number) => Math.min(1000 * 2 ** failureCount, 30_000),
};
/** A request that never settles would otherwise prevent every retry. */
export const CATALOG_TIMEOUT_MS = 15_000;

/**
 * Default query retry policy. A response from the server (4xx, 5xx) is never retried
 * except transient gateway failures, which get one retry; 404/403/429 would only repeat the
 * same answer and multiply load on a struggling backend. Network failures retry once.
 */
export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
	if (failureCount >= 1) return false;
	if (typeof error === "object" && error !== null && "status" in error && typeof error.status === "number")
		return TRANSIENT_STATUSES.has(error.status);
	return true;
}
