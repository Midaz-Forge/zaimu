import Elysia from "elysia";
import { auth } from "./auth";
import { authSecondaryStorage } from "./secondary-storage";
import { getAuthSession } from "./session";

/** Global catalogs without user data: guests read them too, and no session failure may take them down. */
const publicCatalogs = new Set(["/tax-definitions", "/yield-calendar"]);

const isPublicRoute = ({ method, url }: Request) => {
	const { pathname } = new URL(url);
	return (
		pathname === "/health" ||
		pathname === "/telemetry/traces" ||
		pathname.startsWith("/api/auth/") ||
		(method === "GET" && publicCatalogs.has(pathname))
	);
};

export const AuthPlugin = new Elysia({ name: "AuthPlugin" })
	.mount(request =>
		request.method === "GET" && new URL(request.url).pathname === "/api/auth/get-session"
			? authSecondaryStorage.run(() => auth.handler(request))
			: authSecondaryStorage.mutate(() => auth.handler(request)),
	)
	.derive({ as: "global" }, async ({ request }) => ({
		authSession: isPublicRoute(request) ? null : await getAuthSession(request),
	}))
	.onBeforeHandle({ as: "global" }, ({ authSession, request, status }) => {
		if (isPublicRoute(request)) return;
		if (!authSession) return status(401, { error: "Não autenticado" });
	});
