import { expect, test } from "@playwright/test";

const rates = {
	yieldFixedRate: null,
	yieldPeriod: null,
	yieldReferencePercentage: 121,
	yieldReferenceType: "CDI",
	yieldTaxIds: [],
	yieldTaxModes: null,
	yieldTaxRate: null,
};

for (const width of [1280, 390])
	test(`admins manage catalog profiles and review suggestions at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ height: 1000, width });
		let profiles: Record<string, unknown>[] = [
			{ id: "turbo", institutionId: "picpay", name: "Cofrinho Turbinado", version: 1, ...rates },
			{
				id: "plus",
				institutionId: null,
				name: "Poupança Plus",
				version: 1,
				...rates,
				yieldReferencePercentage: 110,
			},
		];
		let proposals: Record<string, unknown>[] = [
			{
				authorId: "u1",
				authorName: "Alice",
				baseVersion: null,
				createdAt: "2026-01-01T00:00:00.000Z",
				current: null,
				id: "p-create",
				kind: "CREATE",
				payload: {
					institutionId: "picpay",
					name: "Cofrinho Plus",
					...rates,
					yieldReferencePercentage: 110,
				},
				reason: null,
				reviewedAt: null,
				status: "PENDING",
				yieldProfileId: null,
			},
			{
				authorId: "u1",
				authorName: "Alice",
				baseVersion: 1,
				createdAt: "2026-01-02T00:00:00.000Z",
				current: {
					id: "turbo",
					institutionId: "picpay",
					name: "Cofrinho Turbinado",
					version: 2,
					...rates,
					yieldReferencePercentage: 125,
				},
				id: "p-update",
				kind: "UPDATE",
				payload: {
					institutionId: "picpay",
					name: "Cofrinho Turbinado",
					...rates,
					yieldReferencePercentage: 130,
				},
				reason: null,
				reviewedAt: null,
				status: "PENDING",
				yieldProfileId: "turbo",
			},
			{
				authorId: "u2",
				authorName: "Bruno",
				baseVersion: null,
				createdAt: "2026-01-03T00:00:00.000Z",
				current: null,
				id: "p-reject",
				kind: "CREATE",
				payload: {
					institutionId: null,
					name: "Perfil Ruim",
					...rates,
					yieldReferencePercentage: 100,
				},
				reason: null,
				reviewedAt: null,
				status: "PENDING",
				yieldProfileId: null,
			},
		];
		const calls: { body?: unknown; method: string; path: string }[] = [];
		await page.route("**/*", route => {
			const request = route.request();
			const url = new URL(request.url());
			if (url.port !== "55452") return route.continue();
			const path = url.pathname;
			if (path.endsWith("/admin/access")) return route.fulfill({ json: { role: "ADMIN" } });
			if (path.endsWith("/financial-institutions/review/catalog"))
				return route.fulfill({
					json: [
						{
							id: "picpay",
							name: "PicPay",
							status: "APPROVED",
						},
					],
				});
			if (path.endsWith("/financial-accounts/yield-profile-proposals/review")) {
				if (request.method() === "GET") return route.fulfill({ json: proposals });
			}
			const reviewed = /\/yield-profile-proposals\/review\/([^/]+)$/.exec(path);
			if (reviewed && request.method() === "POST") {
				const body = request.postDataJSON() as Record<string, unknown>;
				calls.push({ body, method: "POST", path: `review/${reviewed[1]}` });
				proposals = proposals.filter(proposal => proposal.id !== reviewed[1]);
				return route.fulfill({ json: { id: reviewed[1], status: "APPROVED" } });
			}
			if (path.endsWith("/financial-accounts/yield-profiles")) {
				if (request.method() === "GET") return route.fulfill({ json: profiles });
				if (request.method() === "POST") {
					const body = request.postDataJSON() as Record<string, unknown>;
					calls.push({ body, method: "POST", path });
					const profile = { id: "created", version: 1, ...body };
					profiles = [...profiles, profile];
					return route.fulfill({ json: profile });
				}
			}
			const edited = /\/yield-profiles\/([^/]+)$/.exec(path);
			if (edited) {
				if (request.method() === "PUT") {
					const body = request.postDataJSON() as Record<string, unknown>;
					calls.push({ body, method: "PUT", path: `yield-profiles/${edited[1]}` });
					const profile = { ...profiles.find(item => item.id === edited[1]), ...body, version: 2 };
					profiles = profiles.map(item => (item.id === edited[1] ? profile : item));
					return route.fulfill({ json: profile });
				}
				if (request.method() === "DELETE") {
					calls.push({ method: "DELETE", path: `yield-profiles/${edited[1]}` });
					profiles = profiles.filter(item => item.id !== edited[1]);
					return route.fulfill({ json: { success: true } });
				}
			}
			return route.fulfill({ json: [] });
		});
		await page.goto("/tests/browser/fixtures/account-profile-admin.html", {
			waitUntil: "domcontentloaded",
		});
		await page.getByRole("heading", { exact: true, level: 2, name: "Perfis de conta" }).click();
		await expect(page.getByText("Cofrinho Turbinado - PicPay")).toBeVisible();
		await page.screenshot({ path: `/tmp/zaimu-account-profile-admin-catalog-${width}.png` });

		await page.getByRole("button", { name: "Novo perfil" }).click();
		const dialog = page.getByRole("dialog", { name: "Novo perfil de conta" });
		await dialog.getByLabel("Nome do perfil").fill("Cofrinho Top");
		await dialog.getByText("Selecione indicador").click();
		await page.getByRole("option", { name: "CDI" }).click();
		const percentage = dialog.getByLabel("Percentual da referência");
		await percentage.click();
		for (let index = 0; index < 6; index++) await percentage.press("Backspace");
		await percentage.pressSequentially("12000");
		await page.screenshot({ path: `/tmp/zaimu-account-profile-admin-dialog-${width}.png` });
		await dialog.getByRole("button", { name: "Salvar" }).click();
		await expect(dialog).toBeHidden();
		await expect(calls.at(-1)).toMatchObject({
			body: { institutionId: null, name: "Cofrinho Top", yieldReferencePercentage: 120 },
			method: "POST",
		});
		await expect(page.getByText("Cofrinho Top")).toBeVisible();

		await page.getByRole("button", { name: "Editar Cofrinho Top" }).click();
		const editDialog = page.getByRole("dialog", { name: "Editar perfil de conta" });
		const editPercentage = editDialog.getByLabel("Percentual da referência");
		await editPercentage.click();
		for (let index = 0; index < 6; index++) await editPercentage.press("Backspace");
		await editPercentage.pressSequentially("13000");
		await editDialog.getByRole("button", { name: "Salvar" }).click();
		await expect(editDialog).toBeHidden();
		await expect(calls.at(-1)).toMatchObject({
			body: { name: "Cofrinho Top", yieldReferencePercentage: 130 },
			method: "PUT",
			path: "yield-profiles/created",
		});

		await page.getByRole("button", { name: "Excluir Poupança Plus" }).click();
		await page
			.getByRole("button", { name: "Excluir perfil? Os períodos dele voltam ao padrão." })
			.click();
		await expect.poll(() => calls.at(-1)?.path).toBe("yield-profiles/plus");
		await expect(page.getByText("Poupança Plus")).toBeHidden();

		await page.getByRole("heading", { name: "Sugestões de perfis de conta" }).click();
		await expect(page.getByText("Novo perfil - Cofrinho Plus")).toBeVisible();
		await expect(page.getByText("Proposto: 110% do CDI")).toBeVisible();
		await page.screenshot({ path: `/tmp/zaimu-account-profile-admin-suggestions-${width}.png` });

		const rejectRow = page.locator("article").filter({ hasText: "Perfil Ruim" });
		await expect(rejectRow.getByRole("button", { name: "Rejeitar" })).toBeDisabled();
		await rejectRow.getByLabel("Motivo da revisão").fill("Taxa incorreta");
		await rejectRow.getByRole("button", { name: "Rejeitar" }).click();
		await expect
			.poll(() => calls.at(-1))
			.toMatchObject({
				body: { action: "REJECT", reason: "Taxa incorreta" },
				method: "POST",
				path: "review/p-reject",
			});

		const createRow = page.locator("article").filter({ hasText: "Novo perfil - Cofrinho Plus" });
		await createRow.getByRole("button", { name: "Aprovar" }).click();
		await expect
			.poll(() => calls.at(-1))
			.toMatchObject({
				body: { action: "APPROVE" },
				path: "review/p-create",
			});
		await expect(createRow).toBeHidden();

		const updateRow = page.locator("article").filter({ hasText: "Alteração de perfil" });
		await expect(updateRow.getByText(/Versão alterada após proposta/)).toBeVisible();
		await expect(updateRow.getByRole("button", { name: "Aprovar" })).toBeDisabled();
		await updateRow.getByRole("button", { name: "Comparar alterações" }).click();
		await page.getByRole("button", { name: "Conferi versão 2" }).click();
		await updateRow.getByRole("button", { name: "Aprovar" }).click();
		await expect
			.poll(() => calls.at(-1))
			.toMatchObject({
				body: { action: "APPROVE", confirmedVersion: 2 },
				path: "review/p-update",
			});
		await expect(page.getByText("Nenhuma sugestão pendente.")).toBeVisible();
	});
