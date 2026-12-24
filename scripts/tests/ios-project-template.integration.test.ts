import { expect, test } from "bun:test";
import { resolve } from "node:path";

// Guards against reflowing: the Tauri CLI renders this Handlebars file into XcodeGen YAML.
test("iOS project template renders to valid YAML with the APNs environments", async () => {
	const template = await Bun.file(
		resolve(import.meta.dir, "../../frontend/src-tauri/ios-project.yml.hbs"),
	).text();
	const rendered = template.replace(/\{\{~?[#/][^}]*\}\}/g, "").replace(/\{\{[^}]*\}\}/g, "value");
	const project = Bun.YAML.parse(rendered) as {
		name: string;
		settingGroups: {
			app: { base: Record<string, string>; configs: { release: Record<string, string> } };
		};
		targets: Record<string, { entitlements: { properties: Record<string, string> } }>;
	};

	expect(project.name).toBe("value");
	expect(project.settingGroups.app.base.ZAIMU_APNS_ENVIRONMENT).toBe("development");
	expect(project.settingGroups.app.configs.release.ZAIMU_APNS_ENVIRONMENT).toBe("production");
	expect(project.targets.value_iOS.entitlements.properties["aps-environment"]).toBe(
		"$(ZAIMU_APNS_ENVIRONMENT)",
	);
});
