import { expect, test } from "@playwright/test";

const SHOTS = process.env.ADMIN_USERS_SCREENSHOTS;

interface User {
	createdAt: string;
	email: string;
	emailVerified: boolean;
	id: string;
	name: string;
	role: string;
}

const seedUsers = (): User[] => [
	{
		createdAt: "2026-01-10T12:00:00.000Z",
		email: "dona@exemplo.com",
		emailVerified: true,
		id: "u-owner",
		name: "Dona do Sistema",
		role: "OWNER",
	},
	{
		createdAt: "2026-02-15T12:00:00.000Z",
		email: "admin@exemplo.com",
		emailVerified: true,
		id: "u-admin",
		name: "Ana Admin",
		role: "ADMIN",
	},
	{
		createdAt: "2026-03-20T12:00:00.000Z",
		email: "alice@exemplo.com",
		emailVerified: false,
		id: "u-alice",
		name: "Alice Usuária",
		role: "USER",
	},
];

for (const width of [1280, 390])
	test(`users are listed, filtered and managed by the owner at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ height: 1000, width });
		const users = seedUsers();
		const calls: { method: string; path: string }[] = [];
		await page.route("**/*", route => {
			const request = route.request();
			const url = new URL(request.url());
			if (url.port !== "55452") return route.continue();
			if (url.pathname.endsWith("/admin/access")) return route.fulfill({ json: { role: "OWNER" } });
			if (url.pathname.endsWith("/admin/users") && request.method() === "GET") {
				const search = (url.searchParams.get("search") ?? "").toLocaleLowerCase();
				const role = url.searchParams.get("role");
				const matched = users.filter(
					user =>
						(!role || user.role === role) &&
						(!search ||
							user.email.toLocaleLowerCase().includes(search) ||
							user.name.toLocaleLowerCase().includes(search)),
				);
				return route.fulfill({
					json: { hasMore: false, items: matched, nextCursor: null },
				});
			}
			const match = url.pathname.match(/\/admin\/users\/([^/]+)\/(promote|demote)$/);
			if (match && request.method() === "POST") {
				calls.push({ method: request.method(), path: url.pathname });
				const user = users.find(item => item.id === match[1]);
				if (user) user.role = match[2] === "promote" ? "ADMIN" : "USER";
				return route.fulfill({ json: { success: true } });
			}
			return route.fulfill({ json: [] });
		});
		const shot = async (name: string) => {
			if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${width}.png` });
		};
		await page.goto("/tests/browser/fixtures/admin-users.html", { waitUntil: "domcontentloaded" });
		await expect(page.getByText("3 usuários")).toBeVisible();
		await expect(page.getByText("dona@exemplo.com")).toBeVisible();
		await expect(page.getByText("admin@exemplo.com")).toBeVisible();
		await expect(page.getByText("alice@exemplo.com")).toBeVisible();
		await expect(page.getByText("Proprietário")).toBeVisible();
		await expect(page.getByText("Administrador")).toBeVisible();
		await expect(page.getByText("Usuário", { exact: true })).toBeVisible();
		await expect(page.getByText("E-mail verificado")).toHaveCount(2);
		await expect(page.getByText("E-mail não verificado")).toBeVisible();
		await shot("list");

		const ownerRow = page.locator("article", { hasText: "dona@exemplo.com" });
		await expect(ownerRow.getByRole("button")).toHaveCount(0);

		const aliceRow = page.locator("article", { hasText: "alice@exemplo.com" });
		await aliceRow.getByRole("button", { name: "Conceder admin" }).click();
		await expect(aliceRow.getByText("Administrador")).toBeVisible();
		expect(calls.at(-1)?.path).toBe("/admin/users/u-alice/promote");

		const adminRow = page.locator("article", { hasText: "admin@exemplo.com" });
		await adminRow.getByRole("button", { name: "Remover admin" }).click();
		await expect(adminRow.getByText("Usuário", { exact: true })).toBeVisible();
		expect(calls.at(-1)?.path).toBe("/admin/users/u-admin/demote");
		await shot("managed");

		await page.getByRole("textbox", { name: "Buscar por nome ou e-mail" }).fill("alice");
		await expect(page.getByText("alice@exemplo.com")).toBeVisible();
		await expect(page.getByText("dona@exemplo.com")).toBeHidden();
		await page.getByRole("combobox", { name: "Papel" }).click();
		await page.getByRole("option", { name: "Administradores" }).click();
		await expect(page.getByText("alice@exemplo.com")).toBeVisible();
		await expect(page.getByText("dona@exemplo.com")).toBeHidden();
		await shot("filters");
	});

test("administrators list users without role management controls", async ({ page }) => {
	await page.setViewportSize({ height: 1000, width: 1280 });
	const users = seedUsers();
	await page.route("**/*", route => {
		const request = route.request();
		const url = new URL(request.url());
		if (url.port !== "55452") return route.continue();
		if (url.pathname.endsWith("/admin/access")) return route.fulfill({ json: { role: "ADMIN" } });
		if (url.pathname.endsWith("/admin/users") && request.method() === "GET")
			return route.fulfill({ json: { hasMore: false, items: users, nextCursor: null } });
		return route.fulfill({ json: [] });
	});
	await page.goto("/tests/browser/fixtures/admin-users.html", { waitUntil: "domcontentloaded" });
	await expect(page.getByText("3 usuários")).toBeVisible();
	await expect(page.getByRole("button", { name: /admin/i })).toHaveCount(0);
});
