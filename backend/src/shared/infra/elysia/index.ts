import cors from "@elysiajs/cors";
import { clientGateway } from "@zaimu/observability/gateway";
import Elysia from "elysia";
import { AuthPlugin } from "~/modules/auth";
import { clientIp, VERIFIED_IP_HEADER } from "./client-ip";
import { DataConsistencyPlugin } from "./data-consistency";
import { GlobalPlugin } from "./global";
import { OpenAPI } from "./openapi";

const trustedOrigins = [
	process.env.APP_URL ?? "http://localhost:5173",
	"tauri://localhost",
	"http://tauri.localhost",
	"https://tauri.localhost",
	"https://com.midazforge.zaimu",
	"https://com.midazforge.zaimu.dev",
];

const receiveTelemetry = clientGateway("zaimu", trustedOrigins);

export const app = new Elysia()
	// better-auth reads the address of its rate limits and sessions from here, so a client can never supply it.
	.onRequest(({ request, server }) => {
		const ip = clientIp(request, server);
		if (ip) request.headers.set(VERIFIED_IP_HEADER, ip);
		else request.headers.delete(VERIFIED_IP_HEADER);
	})
	.use(cors({ credentials: true, exposeHeaders: ["set-auth-token"], origin: trustedOrigins }))
	.post(
		"/telemetry/traces",
		({ request, server }) => receiveTelemetry(request, clientIp(request, server)),
		{ detail: { hide: true }, parse: "none" },
	)
	.use(GlobalPlugin)
	.use(AuthPlugin)
	.use(DataConsistencyPlugin)
	.use(OpenAPI)
	.get("/health", () => ({ status: "ok" }));
