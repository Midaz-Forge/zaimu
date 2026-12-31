import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
	activeLoanVersion,
	contractedLoanTerms,
	loanContractSummary,
	loanReceiptHistory,
	loanReceiptInstallments,
	loanReceiptIsPartial,
	type LoanSimulationInput,
	outstandingLoanSchedule,
} from "@zaimu/finance/loan-contract";
import { useState } from "react";
import { LuArrowRightLeft, LuFastForward, LuPencil } from "react-icons/lu";
import { isReadOnly, type Ownable } from "@/components/sharing";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import {
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/Dialog";
import { FloatingActionMenu } from "@/components/ui/FloatingActionMenu";
import { FormSection } from "@/components/ui/FormSection";
import { Skeleton } from "@/components/ui/Skeleton";
import { loanContractService } from "@/lib/loan-contract-service";
import { queryKeys, useCacheIdentity } from "@/lib/query-cache";
import { showToast } from "@/stores";
import { formatCurrency } from "./loan-format";
import { LoanContractEditor } from "./LoanContractEditor";
import { LoanInstallmentRow } from "./LoanInstallmentRow";
import { LoanOperationForm } from "./LoanOperationForm";
import { LoanPortabilityEditor } from "./LoanPortabilityEditor";
import { LoanReceiptRow } from "./LoanReceiptRow";
export function LoanContractDialog({
	loanId,
	onClose,
	initial,
	loan,
}: {
	/** Ownership of the loan; `access === "VIEW"` turns the dialog read-only. */
	loan?: Ownable & { storeName?: string | null };
	loanId: string;
	onClose: () => void;
	initial?: { input: LoanSimulationInput; accountId: string };
}) {
	const identity = useCacheIdentity();
	const client = useQueryClient();
	const [edit, setEdit] = useState(false);
	const [operating, setOperating] = useState(!!initial);
	const [restructure, setRestructure] = useState<"RENEGOTIATE" | "PORTABILITY" | undefined>();
	const [removing, setRemoving] = useState(false);
	const book = useQuery({
		enabled: !!identity,
		queryFn: () => loanContractService.get(loanId),
		queryKey: [...queryKeys.loans.all(identity!), "contract", loanId],
	});
	const refresh = async () => {
		// Store credit purchases are listed as transactions; that list must not hold the dialog open.
		void client.invalidateQueries({ queryKey: queryKeys.transactions.all(identity!) });
		await client.invalidateQueries({ queryKey: queryKeys.loans.all(identity!) });
		await client.invalidateQueries({ queryKey: queryKeys.accounts.all(identity!) });
		await client.invalidateQueries({ queryKey: ["identity", identity, "dashboard"] });
	};
	const readOnly = isReadOnly(loan);
	const version = book.data ? activeLoanVersion(book.data) : null;
	const contracted = book.data ? contractedLoanTerms(book.data) : null;
	const rows = book.data ? outstandingLoanSchedule(book.data) : [];
	const receipts = book.data ? loanReceiptHistory(book.data) : [];
	const remove = async (receiptId: string) => {
		setRemoving(true);
		try {
			await loanContractService.removeReceipt(loanId, receiptId, book.data!.revision);
			await refresh();
			showToast("Pagamento excluído", "positive");
		} catch {
			showToast("Não foi possível excluir. Atualize contrato antes de tentar novamente.", "negative");
		} finally {
			setRemoving(false);
		}
	};
	return (
		<>
			<Dialog
				modal
				onOpenChange={open => {
					if (!open) onClose();
				}}
				open
				url={initial ? undefined : { clear: ["loan"], parameter: "loan", value: loanId }}
			>
				<DialogContent className="flex flex-col sm:max-w-3xl">
					<DialogHeader>
						<DialogTitle>Contrato do empréstimo</DialogTitle>
						<DialogDescription>Parcelas, pagamentos e antecipações.</DialogDescription>
					</DialogHeader>
					<DialogBody className={readOnly ? undefined : "pb-16"}>
						{book.isPending ? (
							<div className="space-y-4">
								<Skeleton className="h-28" />
								<Skeleton className="h-64" />
							</div>
						) : book.isError ? (
							<div role="alert">
								<p>
									Não foi possível carregar contrato. Revise históricos legados pendentes
									antes de operar.
								</p>
								<Button onClick={() => void book.refetch()} variant="outline">
									Tentar novamente
								</Button>
							</div>
						) : book.data && version && contracted ? (
							<div className="space-y-4">
								<p>
									{formatCurrency(contracted.principalAmount, contracted.currency)} |{" "}
									{version.terms.amortization} |{" "}
									{loanContractSummary(book.data).totalInstallments} parcelas
								</p>
								{!book.data.institutionId && !loan?.storeName && (
									<p className="text-muted-foreground">
										Credor legado preservado. Associe instituição em Editar contrato.
									</p>
								)}
								<FormSection summary={`${rows.length} parcelas pendentes`} title="Cronograma">
									{rows.map(row => (
										<LoanInstallmentRow
											currency={version.terms.currency}
											key={row.id}
											row={row}
										/>
									))}
								</FormSection>
								<FormSection
									summary={`${receipts.length} registros`}
									title="Histórico de pagamentos"
								>
									<div className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-2">
										{receipts.map(row => (
											<LoanReceiptRow
												currency={version.terms.currency}
												disabled={removing}
												installments={loanReceiptInstallments(book.data, row)}
												key={row.id}
												onRemove={
													!readOnly &&
													!row.transactionId &&
													row.kind !== "REFINANCE" &&
													version.receiptId === row.id
														? () => remove(row.id)
														: undefined
												}
												partial={loanReceiptIsPartial(book.data, row)}
												row={row}
											/>
										))}
									</div>
								</FormSection>
							</div>
						) : null}
					</DialogBody>
					{!readOnly && book.data && version && (
						<ActionGroup className="absolute right-6 bottom-6 z-10">
							<FloatingActionMenu
								actions={[
									...(rows.length > 0
										? [
												{
													icon: LuFastForward,
													label: "Antecipar ou pagar",
													onClick: () => setOperating(true),
												},
											]
										: []),
									...(rows.length > 0
										? [
												{
													icon: LuArrowRightLeft,
													label: "Renegociar",
													onClick: () => setRestructure("RENEGOTIATE"),
												},
												{
													icon: LuArrowRightLeft,
													label: "Portabilidade",
													onClick: () => setRestructure("PORTABILITY"),
												},
											]
										: []),
									{
										icon: LuPencil,
										label: "Editar contrato",
										onClick: () => setEdit(true),
									},
								]}
							/>
						</ActionGroup>
					)}
				</DialogContent>
			</Dialog>
			{!readOnly && operating && book.data && (
				<Dialog modal onOpenChange={open => !open && setOperating(false)} open>
					<DialogContent className="flex flex-col sm:max-w-2xl">
						<DialogHeader>
							<DialogTitle>Antecipar ou pagar</DialogTitle>
							<DialogDescription>
								Pague ou antecipe as primeiras ou últimas parcelas, ou quite todas.
							</DialogDescription>
						</DialogHeader>
						<DialogBody>
							<LoanOperationForm
								book={book.data}
								initial={initial}
								key={book.data.revision}
								onChanged={async () => {
									await refresh();
									setOperating(false);
								}}
								owner={loan}
							/>
						</DialogBody>
					</DialogContent>
				</Dialog>
			)}
			{restructure === "PORTABILITY" && book.data && (
				<LoanPortabilityEditor book={book.data} onClose={() => setRestructure(undefined)} />
			)}
			{(edit || restructure === "RENEGOTIATE") && book.data && (
				<LoanContractEditor
					book={book.data}
					onClose={() => {
						setEdit(false);
						setRestructure(undefined);
					}}
					restructure={restructure}
				/>
			)}
		</>
	);
}
