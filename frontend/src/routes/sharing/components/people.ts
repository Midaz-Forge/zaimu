import type { Contact, DataShare } from "@/lib/api/data-shares";

export interface AssociatedPerson {
	/** Absent only while a data share invitation, which also associates both people, waits for an answer. */
	contact?: Contact;
	email: string;
	id: string;
	/** What this person shares with the user. */
	incoming?: DataShare;
	name: string;
	/** What the user shares with this person. */
	outgoing?: DataShare;
}

export const peopleFilters = ["all", "outgoing", "incoming", "none"] as const;
export type PeopleFilter = (typeof peopleFilters)[number];
export const peopleFilterLabels: Record<PeopleFilter, string> = {
	all: "Todos",
	incoming: "Compartilham comigo",
	none: "Sem compartilhamento",
	outgoing: "Eu compartilho",
};

/** One entry per person, joining the association with the active shares in each direction. */
export function associatedPeople(
	contacts: readonly Contact[],
	shares: readonly DataShare[],
	userId: string | undefined,
): AssociatedPerson[] {
	const people = new Map<string, AssociatedPerson>();
	for (const contact of contacts)
		people.set(contact.personId, {
			contact,
			email: contact.email,
			id: contact.personId,
			name: contact.name,
		});
	for (const share of shares) {
		if (share.status !== "ACCEPTED" && share.status !== "PENDING") continue;
		const sent = share.ownerId === userId;
		const id = sent ? share.recipientId : share.ownerId;
		const person = people.get(id) ?? {
			email: sent ? share.recipientEmail : share.ownerEmail,
			id,
			name: sent ? share.recipientName : share.ownerName,
		};
		people.set(id, { ...person, [sent ? "outgoing" : "incoming"]: share });
	}
	const waitsForMe = (person: AssociatedPerson) =>
		person.incoming?.status === "PENDING" ||
		(person.contact?.status === "PENDING" && person.contact.direction === "RECEIVED");
	return [...people.values()].sort(
		(a, b) =>
			Number(waitsForMe(b)) - Number(waitsForMe(a)) ||
			a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" }) ||
			a.id.localeCompare(b.id),
	);
}

export function matchesPeopleFilter(person: AssociatedPerson, filter: PeopleFilter) {
	if (filter === "all") return true;
	if (filter === "none") return !person.incoming && !person.outgoing;
	return Boolean(person[filter]);
}
