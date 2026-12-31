import { isAuthorized, isPendingAuthorization } from "@/lib/bank-sync-status";

/** Chip tone of a connection's authorization status. */
export function connectionStatusTone(status: string): "danger" | "positive" | "warning" {
	if (isAuthorized(status)) return "positive";
	if (isPendingAuthorization(status)) return "warning";
	return "danger";
}
