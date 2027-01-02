import { expect, test } from "@playwright/test";

const SHOTS = process.env.INSTITUTION_SUPERVISION_SCREENSHOTS;
const unknown = {
	accountTypes: null,
	aliases: [],
	creditInstallmentRemainderOnFirst: null,
	creditStatementClosingInclusive: null,
	currency: null,
	logoUrl: null,
	operatingCountryCodes: null,
	version: 1,
};
const found = (id: string, name: string) => ({
	...unknown,
	id,
	name,
	providerNames: [name],
	status: "RESERVED",
});

for (const width of [1280, 390])
	test(`institutions found by bank sync are confirmed or edited without stating rules at ${width}px`, async ({
		page,
	}) => {
		await page.setViewportSize({ height: 1000, width });
		let waiting = [found("one", "Credi Um"), found("two", "CREDI DOIS LTDA")];
		const catalog: Record<string, unknown>[] = [
			{
				...unknown,
				creditCardRules: null,
				creditStatementClosingInclusive: false,
				id: "bank",
				name: "Banco",
				operatingCountryCodes: ["BR"],
				status: "APPROVED",
			},
		];
		const sent: { body: unknown; id: string }[] = [];
		await page.route("**/*", route => {
			const request = route.request();
			const url = new URL(request.url());
			if (url.port !== "55452") return route.continue();
			const id = /review\/catalog\/([^/]+)\/proposal$/.exec(url.pathname)?.[1];
			if (id && request.method() === "POST") {
				const body = request.postDataJSON() as Record<string, unknown>;
				sent.push({ body, id });
				catalog.push({ ...waiting.find(item => item.id === id), ...body, status: "APPROVED" });
				waiting = waiting.filter(item => item.id !== id);
				return route.fulfill({ json: { id: "proposal", institutionId: id, status: "APPROVED" } });
			}
			if (url.pathname.endsWith("/financial-institutions/reserved"))
				return route.fulfill({ json: waiting });
			if (url.pathname.endsWith("/review/catalog")) return route.fulfill({ json: catalog });
			return route.fulfill({ json: [] });
		});
		const shot = async (name: string) => {
			if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${width}.png` });
		};
		await page.goto("/tests/browser/fixtures/institution-supervision.html", {
			waitUntil: "domcontentloaded",
		});
		await expect(page.getByText("2 instituições para supervisionar")).toBeVisible();
		await page.getByRole("heading", { name: "Catálogo global" }).click();
		await page.getByRole("heading", { name: "Aguardando supervisão" }).click();
		await expect(page.getByText("Regras definidas: fechamento da fatura")).toBeVisible();
		await shot("list");

		await page.getByRole("button", { name: "Confirmar Credi Um" }).click();
		await expect.poll(() => sent).toEqual([{ body: {}, id: "one" }]);
		await expect(page.getByRole("button", { name: "Confirmar Credi Um" })).toBeHidden();
		await expect(page.getByText("Todas as regras seguem o padrão")).toBeVisible();

		await page.getByRole("button", { exact: true, name: "Editar" }).click();
		const dialog = page.getByRole("dialog");
		await expect(dialog.getByRole("textbox", { name: /^Nome/ })).toBeVisible();
		await dialog.getByRole("heading", { exact: true, name: "Tipos de conta" }).click();
		await shot("types");
		await dialog.getByRole("heading", { exact: true, name: "Tipos de conta" }).click();
		await dialog.getByRole("heading", { exact: true, name: "Fatura e parcelas" }).click();
		await shot("invoice");
		await dialog.getByRole("combobox", { name: "Data de fechamento da fatura" }).click();
		await page.getByRole("option", { name: /^Exclusiva/ }).click();
		await dialog.getByRole("heading", { exact: true, name: "Fatura e parcelas" }).click();
		await dialog.getByRole("heading", { exact: true, name: "Regras de cartão" }).click();
		await shot("card");
		await dialog.getByRole("heading", { exact: true, name: "Regras de cartão" }).click();
		await dialog.getByRole("heading", { exact: true, name: "Empréstimos" }).click();
		await shot("loans");
		await dialog.getByRole("textbox", { name: /^Nome/ }).fill("Credi Dois");
		await dialog.getByRole("button", { name: "Confirmar e publicar" }).click();
		await expect(dialog).toBeHidden();
		expect(sent[1]).toEqual({
			body: { creditStatementClosingInclusive: false, name: "Credi Dois" },
			id: "two",
		});
		await expect(page.getByText("Nenhuma instituição aguardando supervisão.")).toBeVisible();
	});
