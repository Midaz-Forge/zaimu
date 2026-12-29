import { markOperationFailed, operation } from "@zaimu/observability";
import { closeDatabase } from "sql";
import { handleBankSyncSignal } from "./modules/bank-sync/application/signals";
import { handleBankSyncSync, recoverBankSyncRuns } from "./modules/bank-sync/application/sync";
import { enqueueDueChainSyncs } from "./modules/chain-sync/application/addresses";
import { handleChainSync } from "./modules/chain-sync/application/sync-address";
import { listCryptoAssets } from "./modules/crypto-assets/application/crypto-assets";
import { refreshHeldAssetQuotes } from "./modules/financial-history/application/asset-quote-refresh";
import { handleCurrencyHistoryCommand } from "./modules/financial-history/application/currency-history-jobs";
import { recoverHistoryCollections } from "./modules/financial-history/application/history-collections";
import { syncNetworkCatalog } from "./modules/networks/application/sync-network-catalog";
import { deliverNotifications } from "./modules/notifications/notification-deliveries";
import { enqueueDailyAccountYieldRecalculations } from "./modules/reference-rates/application/daily-account-yield-jobs";
import {
	enqueueDailyReferenceRateFetches,
	ensureReferenceRateBootstrapJobs,
	handleAccountYieldRecalculationCommand,
	handleReferenceRateFetchCommand,
} from "./modules/reference-rates/application/reference-rate-jobs";
import { settleCashback } from "./modules/rewards/application/settle-cashback";
import { handleImportFile, recoverImportFiles } from "./modules/transaction-imports/application/jobs";
import { webhookHandlers } from "./modules/webhooks/infra/handlers";
import { sqsWebhookQueue, WebhookQueueConsumer } from "./modules/webhooks/infra/WebhookQueueConsumer";
import { publishScheduleMaterialization } from "./shared/application/schedule-materialization-command";
import { handleScopedScheduleMaterialization } from "./shared/application/scoped-schedule-materialization";
import { RabbitMqBroker } from "./shared/infra/broker";
import { CacheInvalidationConsumer, DistributedCache, RedisCache } from "./shared/infra/cache";
import {
	runAccountYieldRecalculation,
	runReferenceRateWrite,
} from "./shared/infra/cache/worker-cache-commands";
import { OutboxPublisher } from "./shared/infra/outbox";
import { onShutdown, shutdownSignal } from "./shared/infra/shutdown";

const broker = new RabbitMqBroker();
const publisher = new OutboxPublisher(broker);
const cacheInvalidation = new CacheInvalidationConsumer(new DistributedCache(new RedisCache()));
const webhookQueue = process.env.WEBHOOK_QUEUE_URL
	? new WebhookQueueConsumer(sqsWebhookQueue(process.env.WEBHOOK_QUEUE_URL), webhookHandlers)
	: null;
const scheduleIntervalMs = Number(process.env.SCHEDULE_MATERIALIZATION_INTERVAL_MS ?? 60_000);
let scheduleTimer: ReturnType<typeof setInterval> | undefined;
const ticks = new Set<Promise<unknown>>();

onShutdown({
	close: async () => {
		await broker.close();
		await closeDatabase();
	},
	drain: async () => {
		clearInterval(scheduleTimer);
		await Promise.all([
			webhookQueue?.stop(),
			broker.drain(),
			publisher.stop(),
			Promise.allSettled(ticks),
		]);
		// Handled events may still wait in the invalidation window.
		await cacheInvalidation.flush();
	},
});

// Amounts of administrator-created assets need their stored precision; retried on every tick.
await listCryptoAssets().catch(error => console.error("Crypto asset precision unavailable", error));
await broker.start();
await broker.consume("cache-invalidation", event => cacheInvalidation.handle(event));
await broker.consume("bank-sync-sync", handleBankSyncSync);
await broker.consume("bank-sync-signal", handleBankSyncSignal);
await broker.consume("chain-sync", handleChainSync);
await broker.consume("import-file", () => handleImportFile());
await broker.consume("currency-rate-history-fetch", handleCurrencyHistoryCommand);
await broker.consume("schedule-materialization", handleScopedScheduleMaterialization);
await broker.consume("reference-rate-fetch", event =>
	runReferenceRateWrite(event, () => handleReferenceRateFetchCommand(event)),
);
await broker.consume("account-yield-recalculation", event =>
	runAccountYieldRecalculation(event, () => handleAccountYieldRecalculationCommand(event)),
);
await publishScheduleMaterialization(broker);
await ensureReferenceRateBootstrapJobs();
await enqueueDailyReferenceRateFetches();
await enqueueDailyAccountYieldRecalculations();
await deliverNotifications();
// Retried on every tick: a failure here (a migration still running, for example) must not keep the worker down.
void settleCashback().catch(error => console.error("Cashback settlement failed", error));
await recoverBankSyncRuns();
await enqueueDueChainSyncs();
await recoverImportFiles();
await recoverHistoryCollections();
void refreshHeldAssetQuotes().catch(() => console.warn("Held asset quote refresh unavailable"));
const refreshNetworkCatalog = () =>
	syncNetworkCatalog().catch(error => console.warn("Crypto network catalog sync failed", error));
void refreshNetworkCatalog();
scheduleTimer = setInterval(
	/* @otel-ignore */ () => {
		if (shutdownSignal.aborted) return;
		const tick = operation("schedule.tick", async () => {
			await Promise.all([
				listCryptoAssets(),
				deliverNotifications(),
				settleCashback(),
				publishScheduleMaterialization(broker),
				recoverBankSyncRuns(),
				enqueueDueChainSyncs(),
				recoverImportFiles(),
				recoverHistoryCollections(),
				refreshHeldAssetQuotes(),
				refreshNetworkCatalog(),
				ensureReferenceRateBootstrapJobs(),
				enqueueDailyReferenceRateFetches(),
				enqueueDailyAccountYieldRecalculations(),
			]).catch(error => {
				markOperationFailed();
				console.error("Failed to publish scheduled commands", error);
			});
		});
		ticks.add(tick);
		void tick.finally(() => ticks.delete(tick));
	},
	scheduleIntervalMs,
);
void webhookQueue?.run();
console.log("Zaimu worker running");
await publisher.run();
