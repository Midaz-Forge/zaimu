import { useQuery } from "@tanstack/react-query";
import { resolveInstitutionInvoiceRules } from "@zaimu/finance/institution-card-rules";
import { useCallback, useEffect, useMemo, useState } from "react";
import { LuReceiptText } from "react-icons/lu";
import { DialogBody, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Skeleton";
import { Tabs } from "@/components/ui/Tabs";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useUrlViewState } from "@/hooks/use-url-view-state";
import type { CreditCard } from "@/lib/api";
import { useModalRecoveryStore } from "@/lib/background-modal-actions";
import { getCreditCardDisplayName } from "@/lib/credit-card";
import { dataService } from "@/lib/dataService";
import { getLocalMonthKey } from "@/lib/date";
import { queryKeys, useCacheIdentity } from "@/lib/query-cache";
import { viewNullableId } from "@/lib/view-state";
import {
	getFirstActiveStatementMonth,
	getSelectedStatement,
	getStatementWindow,
	listStatements,
} from "./credit-card-statement-window";
import { CreditCardStatementDetails } from "./CreditCardStatementDetails";
import { CreditCardStatementSkeleton } from "./CreditCardStatementSkeleton";
import { CreditCardStatementTabs } from "./CreditCardStatementTabs";
import type { StatementActionRecovery } from "./statement-action-recovery";

export function CreditCardStatementBrowser({
	card,
	onAddPurchase,
}: {
	card: CreditCard;
	onAddPurchase: () => void;
}) {
	const identity = useCacheIdentity();
	const ignoreBefore = card.ignoreStatementsBefore?.slice(0, 10) ?? null;
	const isDesktop = useMediaQuery("(min-width: 640px)");
	const [desktopRadius, setDesktopRadius] = useState(6);
	const radius = isDesktop ? desktopRadius : 3;
	const [extra, setExtra] = useState({ next: 0, previous: 0 });
	const [selectedStatementId, setSelectedStatementId] = useUrlViewState<string | null>(
		"statement",
		null,
		viewNullableId,
	);
	const [currentMonth] = useState(() => getLocalMonthKey(new Date()));
	const requestedRecovery = useModalRecoveryStore(state =>
		state.requestedId ? state.entries[state.requestedId] : undefined,
	);
	useEffect(() => {
		if (
			!requestedRecovery?.kind.startsWith("credit-statement-action:") ||
			requestedRecovery.identity !== identity
		)
			return;
		const payload = requestedRecovery.payload as StatementActionRecovery;
		if (payload.cardId !== card.id) return;
		const month = getLocalMonthKey(payload.statement.dueDate);
		setSelectedStatementId(payload.statement.id);
		const monthDistance =
			(Number(month.slice(0, 4)) - Number(currentMonth.slice(0, 4))) * 12 +
			Number(month.slice(5, 7)) -
			Number(currentMonth.slice(5, 7));
		setExtra(value => ({
			next: Math.max(value.next, monthDistance),
			previous: Math.max(value.previous, -monthDistance),
		}));
	}, [requestedRecovery, identity, card.id, currentMonth]);

	const statements = useQuery({
		enabled: identity !== null,
		queryFn: () => dataService.creditCards.getStatements(card.id),
		queryKey: [...queryKeys.creditCardStatements.list(identity!, card.id), "browser"],
	});
	// The institution says whether a purchase on the closing day still belongs to the closing invoice.
	const accounts = useQuery({
		enabled: identity !== null,
		queryFn: () => dataService.accounts.getAllIncludingHidden(),
		queryKey: [...queryKeys.accounts.list(identity!), "including-hidden"],
	});
	const cardAccount = accounts.data?.find(account => account.id === card.financialAccountId);
	const { statementClosingInclusive } = resolveInstitutionInvoiceRules(
		cardAccount?.institution,
		cardAccount?.cardRulesProfiles ?? cardAccount?.institution?.cardRulesProfiles,
		cardAccount?.institutionProfileChanges,
	);
	const isPending = statements.isPending || accounts.isPending;
	// Nothing is listed before the requests settle, so no placeholder cycle gets selected early.
	const listed = useMemo(
		() =>
			statements.data && !accounts.isPending
				? listStatements({ ...card, statementClosingInclusive }, statements.data)
				: [],
		[card, statements.data, accounts.isPending, statementClosingInclusive],
	);
	const selectedStatement = getSelectedStatement(listed, selectedStatementId, currentMonth);
	useEffect(() => {
		if (!selectedStatementId && selectedStatement) setSelectedStatementId(selectedStatement.id);
	}, [selectedStatementId, selectedStatement?.id, setSelectedStatementId]);
	const selectedMonth = selectedStatement ? getLocalMonthKey(selectedStatement.dueDate) : currentMonth;
	const visibleStatements = useMemo(
		() => getStatementWindow(card, listed, selectedMonth, radius + extra.previous, radius + extra.next),
		[card, listed, selectedMonth, radius, extra],
	);
	const firstMonth = getFirstActiveStatementMonth(statements.data ?? []) ?? currentMonth;
	const selectedDetail = useQuery({
		enabled: identity !== null && !!selectedStatement && !selectedStatement.isEmptyCycle,
		queryFn: () => dataService.creditCards.getStatement(card.id, selectedStatement!.id),
		queryKey: queryKeys.creditCardStatements.detail(identity!, card.id, selectedStatement?.id ?? ""),
	});
	const statusStatements = visibleStatements.map(statement =>
		statement.id === selectedDetail.data?.id ? { ...statement, ...selectedDetail.data } : statement,
	);
	const loadPrevious = useCallback(
		() => setExtra(value => ({ ...value, previous: value.previous + radius })),
		[radius],
	);
	const loadNext = useCallback(
		() => setExtra(value => ({ ...value, next: value.next + radius })),
		[radius],
	);
	const selectStatement = (id: string) => {
		const statement = visibleStatements.find(item => item.id === id);
		if (statement) setSelectedStatementId(statement.id);
	};

	return (
		<Tabs
			className="min-h-0 min-w-0 flex-1 gap-4 sm:gap-6"
			onValueChange={selectStatement}
			orientation="horizontal"
			value={selectedStatement?.id}
		>
			<div className="min-w-0 shrink-0 space-y-4">
				<DialogHeader>
					<DialogTitle>Faturas de {getCreditCardDisplayName(card)}</DialogTitle>
					<DialogDescription>
						Selecione um mês para consultar os detalhes e as transações.
					</DialogDescription>
				</DialogHeader>
				{isPending ? (
					<div className="min-h-0 min-w-0 pt-2 pr-3">
						<div className="overflow-hidden border-b">
							<div className="flex w-max gap-2 px-1 pt-1 pb-3">
								{[1, 2, 3, 4, 5, 6, 7].map(item => (
									<Skeleton className="h-20 w-40 shrink-0 rounded-xl" key={item} />
								))}
							</div>
						</div>
					</div>
				) : !statements.isError && selectedStatement ? (
					<div className="min-h-0 min-w-0 pt-2 pr-3">
						<CreditCardStatementTabs
							canLoadPrevious={getLocalMonthKey(visibleStatements[0]!.dueDate) > firstMonth}
							currencyCode={card.currency ?? "BRL"}
							ignoreBefore={ignoreBefore}
							isDesktop={false}
							onLoadNext={loadNext}
							onLoadPrevious={loadPrevious}
							onRadiusChange={setDesktopRadius}
							selectedId={selectedStatement.id}
							statements={statusStatements}
						/>
					</div>
				) : null}
			</div>
			{isPending ? (
				<div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
					<DialogBody className="flex-1">
						<CreditCardStatementSkeleton />
					</DialogBody>
				</div>
			) : statements.isError ? (
				<DialogBody>
					<EmptyState
						description="Tente novamente em instantes."
						icon={<LuReceiptText className="size-7" />}
						title="Não foi possível carregar as faturas"
					/>
				</DialogBody>
			) : selectedStatement ? (
				<CreditCardStatementDetails
					card={card}
					ignoreBefore={ignoreBefore}
					isEmptyCycle={selectedStatement.isEmptyCycle}
					key={selectedStatement.id}
					onAddPurchase={onAddPurchase}
					statement={selectedStatement}
				/>
			) : null}
		</Tabs>
	);
}
