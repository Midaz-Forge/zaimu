import { BlockList, isIP } from "node:net";

/** Carries the resolved address to better-auth; whatever a client sends under this name is overwritten. */
export const VERIFIED_IP_HEADER = "x-verified-client-ip";

interface PeerServer {
	requestIP(request: Request): { address: string } | null;
}

const family = (address: string) => (isIP(address) === 6 ? "ipv6" : "ipv4");
/** Dual-stack sockets report IPv4 peers as `::ffff:a.b.c.d`. */
const normalize = (address: string) => address.trim().replace(/^::ffff:(?=\d+\.)/i, "");

function parseProxies(value: string) {
	const proxies = new BlockList();
	for (const entry of value.split(",").map(item => item.trim())) {
		if (!entry) continue;
		const [address = "", prefix, ...rest] = entry.split("/");
		const bits = isIP(address) === 6 ? 128 : 32;
		const size = prefix === undefined ? bits : /^\d+$/.test(prefix) ? Number(prefix) : Number.NaN;
		if (!isIP(address) || rest.length || !(size <= bits))
			throw new Error(`Invalid TRUSTED_PROXIES entry: "${entry}" (expected an IP address or CIDR)`);
		proxies.addSubnet(address, size, family(address));
	}
	return proxies;
}

/**
 * Forwarding headers are client input: they count only when the socket peer is a trusted proxy. In `X-Forwarded-For`,
 * where each proxy appends the address it saw, the client is the first address from the right that is not a trusted
 * proxy; anything further left can be forged. Any other header must hold the single address the proxy itself sets.
 */
export function createClientIp({ header, trustedProxies }: { header: string; trustedProxies: string }) {
	const proxies = parseProxies(trustedProxies);
	const trusted = (address: string) => proxies.check(address, family(address));
	let warned = false;
	/** `undefined` only without a listening server, as in `server.handle(request)`. */
	return (request: Request, server: PeerServer | null | undefined): string | undefined => {
		const peer = server?.requestIP(request)?.address;
		if (!peer) return undefined;
		let client = normalize(peer);
		const forwarded = request.headers.get(header);
		if (!trusted(client)) {
			if (forwarded && !trustedProxies.trim() && !warned) {
				warned = true;
				console.error(
					`Ignoring ${header}: TRUSTED_PROXIES is empty. Behind a reverse proxy all clients share one rate limit until it is set.`,
				);
			}
			return client;
		}
		for (const hop of (forwarded ?? "").split(",").reverse().map(normalize)) {
			if (!isIP(hop)) break;
			client = hop;
			if (!trusted(hop)) break;
		}
		return client;
	};
}

export const clientIp = createClientIp({
	header: process.env.CLIENT_IP_HEADER || "x-forwarded-for",
	trustedProxies: process.env.TRUSTED_PROXIES || "",
});
