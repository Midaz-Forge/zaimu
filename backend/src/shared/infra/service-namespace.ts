export function serviceNamespace() {
	return (
		process.env.SERVICE_NAMESPACE?.trim() ||
		(process.env.NODE_ENV === "production" ? "zaimu" : "zaimu_dev")
	);
}

export function cacheKey(suffix: string) {
	return `${serviceNamespace()}:${suffix}`;
}

export function brokerExchange(exchange: string) {
	return exchange.replace(/^zaimu\./, `${serviceNamespace()}.`);
}

export function brokerQueue(queue: string) {
	const namespace = serviceNamespace();
	// Preserve existing production queues and their pending messages.
	return namespace === "zaimu" ? queue : `${namespace}:${queue}`;
}

/**
 * Every environment bound to one database sees the same writes, so domain events also go to an exchange named after
 * the database: each environment binds its cache invalidation queue to it.
 */
export function sharedEventsExchange() {
	const database = new URL(process.env.DATABASE_URL ?? "postgresql://localhost").pathname.slice(1);
	return `${database || serviceNamespace()}.shared.events`;
}
