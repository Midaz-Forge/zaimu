import { useMutation, useQuery } from "@tanstack/react-query";
import { type Contact, contacts } from "@/lib/api/data-shares";
import { IDLE_POLL_MS } from "@/lib/poll-interval";
import { useCacheIdentity } from "@/lib/query-cache";
import { everyDomainOperations } from "@/lib/realtime-operations";
import { useAuthStore } from "@/stores/auth";
import { dataSharesKey } from "./use-data-shares";

/** People associated with the signed-in user, invitations included; guests have none. */
export function useContacts() {
	const identity = useCacheIdentity();
	const authenticated = useAuthStore(state => state.isAuthenticated);
	return useQuery({
		enabled: authenticated,
		queryFn: ({ signal }) => contacts.list(signal),
		// Under the shares key: every event or action that refreshes shares refreshes the associations too.
		queryKey: [...dataSharesKey(identity), "contacts"],
		refetchInterval: IDLE_POLL_MS,
		retry: false,
	});
}

/** People that can be the other side of a transfer. */
export function useAcceptedContacts(): Contact[] {
	return (useContacts().data ?? []).filter(contact => contact.status === "ACCEPTED");
}

type Action =
	| { kind: "accept" | "decline" | "remove"; id: string }
	| { kind: "invite"; email: string }
	| { kind: "rename"; id: string; name: null | string };

export function useContactAction() {
	return useMutation({
		// Ending an association also ends the shares between both people, which changes what the user sees.
		meta: { cacheOperations: ["dataShare", "debt", ...everyDomainOperations] },
		mutationFn: (action: Action) => {
			if (action.kind === "invite") return contacts.invite(action.email);
			if (action.kind === "rename") return contacts.rename(action.id, action.name);
			return contacts[action.kind](action.id);
		},
	});
}
