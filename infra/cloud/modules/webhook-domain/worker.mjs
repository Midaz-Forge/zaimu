/* global URL, fetch, Request */
// Forwards every request unchanged (method, headers, body) to the Lambda function URL, so the public hostname survives
// replacing the function. Lambda function URLs cannot take a custom domain themselves.
export default {
	async fetch(request, env) {
		const target = new URL(env.FUNCTION_URL);
		const url = new URL(request.url);
		url.protocol = target.protocol;
		url.host = target.host;
		return fetch(new Request(url, request));
	},
};
