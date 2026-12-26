import { expect, test } from "@playwright/test";

const SHOTS = process.env.LOANS_SCREENSHOTS;
const loan = (id: string, lender: string, paidInstallments: number) => ({
	amortization: "PRICE",
	currency: "BRL",
	dueDay: 10,
	firstDueDate: "2026-03-10",
	id,
	installmentAmount: 100,
	institutionId: id,
	interestRate: 0.018,
	lender,
	paidInstallments,
	principalAmount: 1000,
	remainingInstallments: 12 - paidInstallments,
	remainingTotal: (12 - paidInstallments) * 100,
	startDate: "2026-02-10",
	totalInstallments: 12,
	totalPaid: paidInstallments * 100,
	userId: "owner",
});

test("Settled loans stay in their own collapsible section, without filters", async ({
	page,
	baseURL,
}, info) => {
	const errors: string[] = [];
	page.on("pageerror", error => errors.push(error.message));
	let loans = [
		loan("active", "Banco ativo", 2),
		loan("settled-b", "Banco quitado B", 12),
		loan("settled-a", "Banco quitado A", 12),
	];
	await page.routeWebSocket("**", socket => socket.close());
	await page.route("**/*", async route => {
		const request = route.request();
		const url = new URL(request.url());
		const path = url.pathname.replace(/^\/api(?=\/)/, "").replace(/(?<=.)\/$/, "");
		if (url.origin === baseURL) return route.continue();
		if (
			!["127.0.0.1", "localhost"].includes(url.hostname) &&
			!["fetch", "xhr"].includes(request.resourceType())
		)
			return route.abort();
		let data: unknown = [];
		if (path.includes("/auth/get-session"))
			data = {
				session: { expiresAt: "2099-01-01T00:00:00Z", id: "test-session", userId: "owner" },
				user: {
					createdAt: "2026-01-01",
					email: "owner@example.test",
					emailVerified: true,
					id: "owner",
					name: "Owner",
					updatedAt: "2026-01-01",
				},
			};
		else if (path === "/bank-sync") data = { connections: [], country: "BR", providers: [] };
		else if (path === "/country-preferences") data = { preferredCountry: "BR" };
		else if (path === "/yield-calendar") data = { countries: [], coverage: [] };
		else if (path === "/loans") data = loans;
		return route.fulfill({ body: JSON.stringify(data), contentType: "application/json", status: 200 });
	});
	const shot = async (name: string) => {
		if (SHOTS)
			await page.screenshot({ fullPage: true, path: `${SHOTS}/${name}-${info.project.name}.png` });
	};

	await page.goto(`${baseURL}/loans`, { waitUntil: "commit" });
	await expect(page.getByText("Banco ativo")).toBeVisible();
	await expect(page.getByText("Filtros")).toHaveCount(0);
	await expect(page.getByText("2 empréstimos", { exact: true })).toBeVisible();
	await expect(page.getByText(/Banco quitado/)).toHaveCount(0);
	await shot("collapsed");

	await page.getByRole("button", { name: "Expandir empréstimos quitados" }).click();
	await expect(page.getByText(/Banco quitado/)).toHaveText(["Banco quitado A", "Banco quitado B"]);
	await expect(page.getByText("Total pago")).toHaveCount(2);
	await expect(page.getByText("Banco ativo")).toBeVisible();
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
	await page.waitForTimeout(400);
	await shot("expanded");
	await page.getByRole("button", { name: "Minimizar empréstimos quitados" }).click();
	await expect(page.getByText(/Banco quitado/)).toHaveCount(0);

	loans = loans.slice(1);
	await page.reload({ waitUntil: "commit" });
	await expect(page.getByText("Nenhum empréstimo ativo.")).toBeVisible();
	await shot("only-settled");
	expect(errors).toEqual([]);
});
