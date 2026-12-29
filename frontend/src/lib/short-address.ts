/** Start and end of a public address: enough to recognize it, never to copy it from. */
export const shortAddress = (address: string) =>
	address.length > 14 ? `${address.slice(0, 6)}…${address.slice(-5)}` : address;
