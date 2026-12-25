interface SuiteDatabaseActions {
	/** Creates `name`, empty or as a copy of `template`. */
	create: (name: string, template?: string) => Promise<void>;
	/** Runs the production migrations on an empty database. */
	migrate: (name: string) => Promise<void>;
}

/**
 * One disposable database per suite. The migrations run once, on a template created when the first suite
 * needs the full schema; every such suite gets its own copy of it.
 */
export function suiteDatabases(templateName: string, { create, migrate }: SuiteDatabaseActions) {
	let template: Promise<string> | undefined;
	const migratedTemplate = async () => {
		await create(templateName);
		await migrate(templateName);
		return templateName;
	};
	return async (name: string, migrated: boolean) => {
		if (!migrated) return create(name);
		template ??= migratedTemplate();
		await create(name, await template);
	};
}
