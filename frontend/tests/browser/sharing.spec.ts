import { expect, test } from "@playwright/test";

const SHOTS = process.env.SHARING_SCREENSHOTS;

const share = {
	contactId: "contact",
	createdAt: "2026-12-01T12:00:00.000Z",
	id: "share",
	ownerEmail: "ana@exemplo.com",
	ownerId: "ana",
	ownerName: "Ana Souza",
	recipientColor: null,
	recipientEmail: "eu@exemplo.com",
	recipientId: "me",
	recipientName: "Eu",
	respondedAt: "2026-12-02T12:00:00.000Z",
	revokedAt: null as null | string,
	rules: [
		{
			entityId: null,
			entityType: null,
			id: "rule",
			institutionId: null,
			label: null,
			permission: "EDIT",
			resourceType: null,
			scope: "ALL",
			tag: null,
		},
	],
	status: "ACCEPTED",
};

const contact = {
	accountName: "Ana Souza",
	createdAt: "2026-12-01T12:00:00.000Z",
	debtConnection: null,
	direction: "RECEIVED",
	email: "ana@exemplo.com",
	id: "contact",
	image: null,
	name: "Ana Souza",
	personId: "ana",
	status: "ACCEPTED",
};

for (const width of [761, 390])
	test(`a share ends at once and the person stays associated at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ height: 900, width });
		let ended = false;
		await page.route("**/*", route => {
			const request = route.request();
			const url = new URL(request.url());
			if (url.port !== "55452") return route.continue();
			if (url.pathname.endsWith("/shares/share/revoke") && request.method() === "POST") {
				ended = true;
				return route.fulfill({
					json: { ...share, revokedAt: "2026-12-03T12:00:00.000Z", status: "REVOKED" },
				});
			}
			if (url.pathname.endsWith("/shares/contacts")) return route.fulfill({ json: [contact] });
			if (url.pathname.endsWith("/shares")) return route.fulfill({ json: ended ? [] : [share] });
			return route.fulfill({ json: [] });
		});
		const shot = async (name: string) => {
			if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${width}.png` });
		};
		await page.goto("/tests/browser/fixtures/sharing.html", { waitUntil: "domcontentloaded" });
		await expect(page.getByText("Ana Souza", { exact: true })).toBeVisible();
		await shot("active");
		await page.getByRole("button", { name: "Deixar de receber" }).click();
		await page.getByRole("button", { name: /confirmar/i }).click();
		await expect(page.getByText("Nada", { exact: true }).nth(1)).toBeVisible();
		await expect(page.getByRole("button", { name: "Deixar de receber" })).toHaveCount(0);
		await expect(page.getByText("Ana Souza", { exact: true })).toBeVisible();
		await shot("ended");
	});

for (const width of [761, 390])
	test(`a received shared-debt invitation is answered from the contact at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ height: 900, width });
		let accepted = false;
		const writes: string[] = [];
		const pendingContact = {
			...contact,
			debtConnection: { direction: "RECEIVED", id: "debt", status: "PENDING" },
		};
		const acceptedContact = {
			...contact,
			debtConnection: { direction: "RECEIVED", id: "debt", status: "ACCEPTED" },
		};
		await page.route("**/*", route => {
			const request = route.request();
			const url = new URL(request.url());
			if (url.port !== "55452") return route.continue();
			if (request.method() === "POST") {
				writes.push(url.pathname);
				if (url.pathname.endsWith("/debts/invitations/debt/accept")) accepted = true;
				return route.fulfill({ json: { success: true } });
			}
			if (url.pathname.endsWith("/shares/contacts"))
				return route.fulfill({ json: [accepted ? acceptedContact : pendingContact] });
			return route.fulfill({ json: [] });
		});
		const shot = async (name: string) => {
			if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${width}.png` });
		};
		await page.goto("/tests/browser/fixtures/sharing.html", { waitUntil: "domcontentloaded" });
		await expect(page.getByText("A pessoa convidou você para sincronizar dívidas.")).toBeVisible();
		await shot("debt-pending");
		await page.getByRole("button", { exact: true, name: "Aceitar" }).last().click();
		await expect.poll(() => writes).toContain("/debts/invitations/debt/accept");
		await expect(page.getByText("Livro de dívidas compartilhado.")).toBeVisible();
		await shot("debt-accepted");
	});
