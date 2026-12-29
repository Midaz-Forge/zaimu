import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { TooltipProvider } from "@/components/ui/Tooltip";
import type { CreditCardImportItem } from "@/lib/api";

const previousWebUrl = process.env.VITE_APP_URL;
process.env.VITE_APP_URL = "http://localhost:4177";
const { CreditCardImportItemRow } = await import("./CreditCardImportItemRow");
if (previousWebUrl === undefined) delete process.env.VITE_APP_URL;
else process.env.VITE_APP_URL = previousWebUrl;

const item: CreditCardImportItem = {
	createdAt: "2026-09-04",
	currentInstallment: 1,
	description: "Reembolso",
	duplicates: [],
	id: "refund",
	installmentAmount: -249,
	installments: 1,
	isSelected: true,
	purchaseDate: "2026-09-04",
	tags: [],
	taxes: [],
	totalAmount: -249,
	updatedAt: "2026-09-04",
};

for (const reviewed of [false, true]) {
	test(`refund review and approval are separate; approval ${reviewed ? "enabled" : "disabled"}`, () => {
		const markup = renderToStaticMarkup(
			<TooltipProvider>
				<CreditCardImportItemRow
					creditCardId="card"
					creditCardName="Card"
					currencyCode="BRL"
					disabled={false}
					item={{ ...item, refundReview: reviewed ? { purchaseId: "original" } : null }}
					onApprove={() => {}}
					onDiscard={() => {}}
					onEdit={() => {}}
					onReconcile={() => {}}
					onRecurrenceChange={() => {}}
					onReviewRefund={() => {}}
				/>
			</TooltipProvider>,
		);
		expect(markup).toContain('aria-label="Revisar reembolso"');
		const approve = markup.match(/<button[^>]*aria-label="Aprovar"[^>]*>/u)?.[0];
		expect(approve).toBeDefined();
		expect(approve!.includes("disabled=")).toBe(!reviewed);
	});
}

test("BRL purchase shows imported IOF as purchase tax", () => {
	const markup = renderToStaticMarkup(
		<TooltipProvider>
			<CreditCardImportItemRow
				creditCardId="card"
				creditCardName="Inter"
				currencyCode="BRL"
				disabled={false}
				item={{
					...item,
					description: "Task Bar Hero DLCs",
					installmentAmount: 54.62,
					taxes: [{ amount: 1.85, name: "IOF INTERNACIONAL" }],
					totalAmount: 54.62,
				}}
				onApprove={() => undefined}
				onDiscard={() => {}}
				onEdit={() => undefined}
				onReconcile={() => undefined}
				onRecurrenceChange={() => {}}
				onReviewRefund={() => undefined}
				pending={false}
			/>
		</TooltipProvider>,
	);
	expect(markup).toContain("IOF INTERNACIONAL");
	expect(markup).toContain("1,85");
	expect(markup).not.toContain("Encargo da fatura");
});

for (const [label, changes, allowed] of [
	["purchase", { installmentAmount: 25, totalAmount: 25 }, true],
	["refund", {}, false],
	["charge", { installmentAmount: 25, isStatementCharge: true }, false],
	["duplicate", { duplicates: [{ id: "original" }], installmentAmount: 25 }, false],
] as const) {
	test(`import recurrence action respects ${label} scope`, () => {
		const markup = renderToStaticMarkup(
			<TooltipProvider>
				<CreditCardImportItemRow
					creditCardId="card"
					creditCardName="Card"
					currencyCode="BRL"
					disabled={false}
					importId="import"
					item={{ ...item, ...changes } as CreditCardImportItem}
					onApprove={() => {}}
					onDiscard={() => {}}
					onEdit={() => {}}
					onReconcile={() => {}}
					onRecurrenceChange={() => {}}
					onReviewRefund={() => {}}
				/>
			</TooltipProvider>,
		);
		expect(markup.includes('aria-label="Associar a recorrência"')).toBe(allowed);
		expect(markup).not.toContain('aria-label="Registrar reembolso"');
		expect(markup).not.toContain('aria-label="Reparcelar"');
	});
}

test("unassociated sync refund shows the purchase name until associated", () => {
	const renderRow = (refundReview: CreditCardImportItem["refundReview"]) =>
		renderToStaticMarkup(
			<TooltipProvider>
				<CreditCardImportItemRow
					creditCardId="card"
					creditCardName="Card"
					currencyCode="BRL"
					disabled={false}
					item={{
						...item,
						description: "Estorno de compra",
						refundReview,
						syncPendencies: ["REFUND"],
					}}
					onApprove={() => {}}
					onDiscard={() => {}}
					onEdit={() => {}}
					onReconcile={() => {}}
					onRecurrenceChange={() => {}}
					onReviewRefund={() => {}}
					refundPurchaseName="Assinatura mensal"
				/>
			</TooltipProvider>,
		);

	const unassociated = renderRow(null);
	expect(unassociated).toContain("Assinatura mensal");
	expect(unassociated).not.toContain("Estorno de compra");

	const associated = renderRow({ purchaseId: "original" });
	expect(associated).toContain("Estorno de compra");
	expect(associated).not.toContain("Assinatura mensal");
});

test("an anticipation absorbed by a refund cannot be edited, discarded or approved alone", () => {
	const renderRow = (absorbedByRefundId?: string) =>
		renderToStaticMarkup(
			<TooltipProvider>
				<CreditCardImportItemRow
					creditCardId="card"
					creditCardName="Card"
					currencyCode="BRL"
					disabled={false}
					item={{
						...item,
						absorbedByRefundId,
						description: "Loja [[anticipated:2:10000;3:10000]]",
						installmentAmount: 200,
						reconciledCreditPurchaseId: "original",
						syncPendencies: [absorbedByRefundId ? "LINKED_TO_REFUND" : "CONFIRMATION"],
						totalAmount: 300,
					}}
					onApprove={() => {}}
					onDiscard={() => {}}
					onEdit={() => {}}
					onReconcile={() => {}}
					onRecurrenceChange={() => {}}
					onReviewRefund={() => {}}
				/>
			</TooltipProvider>,
		);
	const disabled = (markup: string, label: string) =>
		markup.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`, "u"))![0].includes("disabled=");
	for (const label of ["Editar", "Descartar item", "Aprovar"]) {
		expect(disabled(renderRow("refund"), label)).toBe(true);
		expect(disabled(renderRow(), label)).toBe(false);
	}
	expect(renderRow("refund")).toContain("aprove o reembolso vinculado");
	expect(renderRow("refund")).toContain("Vinculada ao reembolso pendente");
});
