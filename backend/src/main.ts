import { initialize } from "@zaimu/observability/sdk";
import { onShutdown } from "./shared/infra/shutdown";

initialize("api", "zaimu");
// Imported after the SDK starts, so the application modules are instrumented.
const api = import("./api");
onShutdown({
	// Standby workers flush their own telemetry before the API's exporters shut down.
	close: async () => (await import("./shared/infra/compute/standby-worker")).stopStandbyWorkers(),
	// Without arguments `stop` takes no new connections and resolves once the requests in flight are answered.
	drain: async () => (await api).server.stop(),
});
await api;
