import { describe, expect, test } from "bun:test";
import type { Contact, DataShare } from "@/lib/api/data-shares";
import { associatedPeople, matchesPeopleFilter, type PeopleFilter } from "./people";

const contact = (personId: string, extra: Partial<Contact> = {}): Contact => ({
	accountName: personId,
	createdAt: "2026-01-01",
	debtConnection: null,
	direction: "SENT",
	email: `${personId}@x`,
	id: `contact-${personId}`,
	image: null,
	name: personId,
	personId,
	status: "ACCEPTED",
	...extra,
});
const share = (ownerId: string, recipientId: string, status: DataShare["status"]): DataShare => ({
	contactId: `contact-${ownerId}-${recipientId}`,
	createdAt: "2026-01-01",
	id: `${ownerId}-${recipientId}`,
	ownerEmail: `${ownerId}@x`,
	ownerId,
	ownerName: ownerId,
	recipientColor: null,
	recipientEmail: `${recipientId}@x`,
	recipientId,
	recipientName: recipientId,
	respondedAt: null,
	revokedAt: null,
	rules: [],
	status,
});

describe("associated people", () => {
	const people = associatedPeople(
		[contact("bia"), contact("Ana"), contact("caio", { direction: "RECEIVED", status: "PENDING" })],
		[
			share("me", "bia", "ACCEPTED"),
			share("bia", "me", "ACCEPTED"),
			share("me", "Ana", "REVOKED"),
			share("me", "duda", "PENDING"),
		],
		"me",
	);

	test("joins both share directions, drops ended shares and puts pending answers first", () => {
		expect(people.map(person => person.id)).toEqual(["caio", "Ana", "bia", "duda"]);
		expect(people[2]).toMatchObject({ incoming: { ownerId: "bia" }, outgoing: { recipientId: "bia" } });
		expect(people[1]?.outgoing).toBeUndefined();
		expect(people[3]?.contact).toBeUndefined();
	});

	test("filters by who shares with whom", () => {
		const ids = (filter: PeopleFilter) =>
			people.filter(person => matchesPeopleFilter(person, filter)).map(person => person.id);
		expect(ids("all")).toHaveLength(4);
		expect(ids("outgoing")).toEqual(["bia", "duda"]);
		expect(ids("incoming")).toEqual(["bia"]);
		expect(ids("none")).toEqual(["caio", "Ana"]);
	});
});
