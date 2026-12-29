import type { ChainExplorer, ChainNetwork, ChainPage } from "../../domain/explorer";
import { ExplorerHttp, type ExplorerHttpOptions } from "./http";

export interface FakeRequest {
	url: URL;
	query: Record<string, string>;
	// biome-ignore lint/suspicious/noExplicitAny: request bodies are asserted field by field
	body: any;
	headers: Headers;
}

/** Client whose answers come from `answer`; a Response is returned as is and anything else as JSON. */
export function fakeHttp(answer: (request: FakeRequest) => unknown, options: ExplorerHttpOptions = {}) {
	const requests: FakeRequest[] = [];
	const sleeps: number[] = [];
	const http = new ExplorerHttp({
		fetch: async (input, init) => {
			const url = new URL(input);
			const request = {
				body: init.body ? JSON.parse(String(init.body)) : null,
				headers: new Headers(init.headers),
				query: Object.fromEntries(url.searchParams),
				url,
			};
			requests.push(request);
			const result = answer(request);
			return result instanceof Response ? result : Response.json(result);
		},
		sleep: async ms => {
			sleeps.push(ms);
		},
		...options,
	});
	return { http, requests, sleeps };
}

export async function collect(
	explorer: ChainExplorer,
	network: ChainNetwork,
	address: string,
	cursor: string | null = null,
) {
	const pages: ChainPage[] = [];
	for await (const page of explorer.activity(network, address, cursor)) pages.push(page);
	return { activities: pages.flatMap(page => page.activities), cursor: pages.at(-1)?.cursor, pages };
}

/** Compact form of the movements, to compare in one line. */
export const summary = (activity: ChainPage["activities"][number] | undefined) =>
	activity?.movements.map(
		({ amount, counterparty, direction, token }) =>
			`${direction} ${amount} ${token.symbol} ${counterparty ?? "-"}`,
	);
