import { expect, test } from "@playwright/test";

const SHOTS = process.env.SHARING_SCREENSHOTS;

const share = {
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

for (const width of [761, 390])
	test(`a share leaves the list as soon as it ends at ${width}px`, async ({ page }) => {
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
		await expect(page.getByText("Ninguém compartilhou dados com você.")).toBeVisible();
		await expect(page.getByText("Ana Souza", { exact: true })).toHaveCount(0);
		await shot("ended");
	});
