/* global URL, fetch, Request */
// Forwards every request (method, headers, body, query) to the Lambda function URL, so the public hostname survives
// replacing the function. The public path is just the source (`/polp`); the Lambda serves `/webhooks/<source>` like the API, so the
// prefix is added here (once: an already prefixed path is kept). Lambda function URLs cannot take a custom domain themselves.
export default {
	async fetch(request, env) {
		const target = new URL(env.FUNCTION_URL);
		const url = new URL(request.url);
		url.protocol = target.protocol;
		url.host = target.host;
		if (url.pathname !== "/webhooks" && !url.pathname.startsWith("/webhooks/")) {
			url.pathname = `/webhooks${url.pathname === "/" ? "" : url.pathname}`;
		}
		return fetch(new Request(url, request));
	},
};
