import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getCurrentCacheIdentity, invalidateCacheOperation } from "@/lib/query-cache";
import { catalogRetry } from "@/lib/query-retry";
import { fetchYieldCalendar } from "@/lib/yield-calendar";
import { useAuthStore } from "@/stores";

/** Keeps the holiday calendar loaded in the background; a failure never blocks the app. */
export function YieldCalendarLifecycle() {
	const enabled = useAuthStore(
		state => state.isInitialized && (state.isAuthenticated || state.isGuestMode),
	);
	const client = useQueryClient();
	useQuery({
		enabled,
		queryFn: async () => {
			const calendar = await fetchYieldCalendar();
			// Read after the request: a retry may outlive the identity that started it.
			const identity = getCurrentCacheIdentity();
			if (identity) await invalidateCacheOperation(client, identity, "holiday");
			return calendar;
		},
		queryKey: ["yield-calendar"],
		staleTime: 60000,
		...catalogRetry,
	});
	return null;
}
