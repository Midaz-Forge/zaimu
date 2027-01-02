import { useQuery } from "@tanstack/react-query";
import { getCryptoNetworks } from "@/lib/api";
import { useAuthStore } from "@/stores/auth";

/** Approved networks can hold asset quote rules; pending and rejected ones cannot. */
export function useApprovedCryptoNetworks() {
	const userId = useAuthStore(state => state.user?.id);
	return useQuery({
		queryFn: () => getCryptoNetworks({}).then(result => result.data),
		queryKey: ["admin-network-catalog", userId],
		select: networks =>
			networks
				.filter(network => network.status === "APPROVED")
				.toSorted((a, b) => a.name.localeCompare(b.name, "pt-BR")),
	});
}
