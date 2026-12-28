import { useQuery } from "@tanstack/react-query";
import { useCacheIdentity } from "@/lib/query-cache";
import {
	getFinancialInstitutionsReserved,
	type GetFinancialInstitutionsReservedResponse,
} from "./generated/api";

/** Institution discovered by bank sync: it awaits supervision and its `null` rules follow the defaults. */
export type ReservedInstitution = GetFinancialInstitutionsReservedResponse[number];

/**
 * Reserved institutions, hidden from selectors but listed where users and admins review or merge them.
 * Keyed under the suggestion catalog so institution mutations refresh it with the other catalogs.
 */
export function useReservedInstitutions({ enabled = true }: { enabled?: boolean } = {}) {
	const identity = useCacheIdentity();
	return useQuery({
		enabled,
		queryFn: () => getFinancialInstitutionsReserved({}).then(result => result.data),
		queryKey: ["identity", identity, "suggestion-institutions", "reserved"],
	});
}
