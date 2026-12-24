import { type InfiniteData, useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { LuCheck, LuChevronDown, LuPencil, LuPlus, LuStore } from "react-icons/lu";
import { FieldLabel } from "@/components/transactions/NewTransactionDialog/FieldLabel";
import {
	flowFieldTrigger,
	flowOption,
	flowOptionSelectedStyle,
	flowPanel,
	flowPanelInput,
	flowPanelNote,
	flowPanelStyle,
} from "@/components/transactions/NewTransactionDialog/flow-styles";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { inputControlClassName } from "@/components/ui/input-styles";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/Popover";
import { ScrollArea } from "@/components/ui/ScrollArea";
import { Skeleton } from "@/components/ui/Skeleton";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import type { StorePage, StorePageItem } from "@/lib/api";
import { dataService } from "@/lib/dataService";
import { queryKeys, useCacheIdentity } from "@/lib/query-cache";
import { cn } from "@/lib/utils";
import { showToast } from "@/stores";

const headingClassName = "text-muted-foreground m-0 px-2 pt-2 pb-1 text-xs font-semibold";

/** Searchable list of the global stores; typing a new name adds it for everybody. */
export function StoreSelect({
	appearance = "default",
	disabled,
	error,
	label = "Loja",
	onEdit,
	onOpenChange,
	onValueChange,
	required = false,
	suggested = [],
	value,
}: {
	/** `flow` matches the dark step dialogs (new purchase and new transaction). */
	appearance?: "default" | "flow";
	disabled?: boolean;
	/** Validation message of a required store, flow appearance only. */
	error?: string | null;
	label?: string;
	/** Offers to change the selected store for everybody. */
	onEdit?: () => void;
	onOpenChange?: (open: boolean) => void;
	/** `storeTags` are the global tags of the picked store. */
	onValueChange: (storeName: string, storeTags: string[]) => void;
	required?: boolean;
	/** Stores sharing the CNPJ the bank gave for this entry, shown before the others. */
	suggested?: StorePageItem[];
	value: string;
}) {
	const flow = appearance === "flow";
	const queryClient = useQueryClient();
	const identity = useCacheIdentity();
	const [open, setOpenState] = useState(false);
	const setOpen = (next: boolean) => {
		setOpenState(next);
		onOpenChange?.(next);
	};
	const [search, setSearch] = useState("");
	const [searchInput, setSearchInput] = useDebouncedInput(search, setSearch);
	const storesQuery = useInfiniteQuery<
		StorePage,
		Error,
		InfiniteData<StorePage>,
		readonly unknown[],
		string | undefined
	>({
		enabled: open && identity !== null,
		getNextPageParam: page => (page.hasMore ? (page.nextCursor ?? undefined) : undefined),
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam }) => dataService.stores.getPage({ cursor: pageParam, limit: 50, search }),
		queryKey: [...queryKeys.stores.list(identity!), { search }],
	});
	const normalizedSearch = searchInput.trim().toLocaleLowerCase("pt-BR");
	const catalog = [
		...new Set(storesQuery.data?.pages.flatMap(page => page.items.map(store => store.name)) ?? []),
	];
	const sameTaxId = suggested
		.map(store => store.name)
		.filter(storeName => storeName.toLocaleLowerCase("pt-BR").includes(normalizedSearch));
	const stores = catalog.filter(storeName => !sameTaxId.includes(storeName));
	const exactMatch = [...sameTaxId, ...stores].find(
		storeName => storeName.toLocaleLowerCase("pt-BR") === normalizedSearch,
	);
	const tagsOf = (storeName: string) =>
		[...suggested, ...(storesQuery.data?.pages.flatMap(page => page.items) ?? [])].find(
			store => store.name === storeName,
		)?.tags ?? [];
	const selectStore = (storeName: string, storeTags = tagsOf(storeName)) => {
		onValueChange(storeName, storeTags);
		setSearchInput("");
		setSearch("");
		setOpen(false);
	};
	const createStore = useMutation({
		meta: { cacheOperations: ["store"] },
		mutationFn: (name: string) => dataService.stores.create(name),
		onError: error =>
			showToast(error instanceof Error ? error.message : "Não foi possível criar a loja.", "negative"),
		onSuccess: async store => {
			selectStore(store.name, store.tags ?? []);

			showToast(`Loja “${store.name}” criada.`, "positive");
		},
	});
	const createOrSelectStore = () => {
		const storeName = searchInput.trim();
		if (!storeName || searchInput !== search || storesQuery.isFetching) return;
		if (exactMatch) {
			selectStore(exactMatch);
			return;
		}
		createStore.mutate(storeName);
	};
	const addDisabled =
		!searchInput.trim() || createStore.isPending || searchInput !== search || storesQuery.isFetching;
	const searchProps = {
		autoComplete: "organization",
		name: "store-search",
		onChange: (event: { currentTarget: HTMLInputElement }) => setSearchInput(event.currentTarget.value),
		onKeyDown: (event: { key: string; preventDefault: () => void }) => {
			if (event.key !== "Enter") return;
			event.preventDefault();
			createOrSelectStore();
		},
		placeholder: "Ex: Supermercado São José",
		type: "text",
		value: searchInput,
	};
	const storeRow = (storeName: string, label: string) => {
		const on = value === storeName;
		return flow ? (
			<button
				aria-selected={on}
				className={flowOption}
				key={storeName || "none"}
				onClick={() => selectStore(storeName)}
				role="option"
				style={on ? flowOptionSelectedStyle : undefined}
				type="button"
			>
				<LuStore aria-hidden="true" className="size-4 shrink-0 text-[#8b8b9e]" />
				<span className="min-w-0 flex-1 truncate">{label}</span>
				<LuCheck
					aria-hidden="true"
					className="size-4 shrink-0"
					style={{ color: "oklch(0.78 0.15 285)", opacity: on ? 1 : 0 }}
				/>
			</button>
		) : (
			<Button
				className="cursor-pointer justify-start rounded-xl px-2 py-2 font-normal"
				key={storeName || "none"}
				onClick={() => selectStore(storeName)}
				type="button"
				variant={on ? "secondary" : "outline"}
			>
				<LuStore className="text-muted-foreground" />
				<span className="truncate">{label}</span>
			</Button>
		);
	};
	const actionButton = (props: { children: string; disabled?: boolean; onClick: () => void }) =>
		flow ? (
			<Button disabled={props.disabled} onClick={props.onClick} type="button" variant="outline">
				{props.children}
			</Button>
		) : (
			<Button
				className="cursor-pointer"
				disabled={props.disabled}
				onClick={props.onClick}
				type="button"
				variant="outline"
			>
				{props.children}
			</Button>
		);

	return (
		<div className="grid min-w-0 content-start gap-2">
			{flow ? (
				<FieldLabel error={error} required={required}>
					{label}
				</FieldLabel>
			) : (
				<p className="text-sm leading-none font-medium">{label}</p>
			)}
			<Popover onOpenChange={setOpen} open={open}>
				<PopoverTrigger asChild>
					{flow ? (
						<button
							aria-label="Selecionar loja"
							className={flowFieldTrigger}
							disabled={disabled}
							type="button"
						>
							<LuStore aria-hidden="true" className="size-4 shrink-0 text-[#8b8b9e]" />
							<span
								className={cn(
									"min-w-0 flex-1 truncate",
									value ? "font-semibold text-[#f4f4f8]" : "text-[#a3a3b4]",
								)}
							>
								{value || "Selecione ou crie uma loja"}
							</span>
							<LuChevronDown aria-hidden="true" className="size-4 shrink-0 text-[#8b8b9e]" />
						</button>
					) : (
						<Button
							aria-label="Selecionar loja"
							className={`${inputControlClassName} cursor-pointer justify-between gap-1.5 disabled:cursor-not-allowed`}
							disabled={disabled}
							type="button"
							variant="outline"
						>
							<span className="flex min-w-0 flex-1 items-center gap-2 text-left">
								<LuStore className="text-muted-foreground shrink-0" />
								<span
									className={
										value ? "min-w-0 truncate" : "text-muted-foreground min-w-0 truncate"
									}
								>
									{value || "Selecione ou crie uma loja"}
								</span>
							</span>
							<LuChevronDown className="text-muted-foreground shrink-0" />
						</Button>
					)}
				</PopoverTrigger>
				<PopoverContent
					align="start"
					className={
						flow
							? cn(flowPanel, "w-(--radix-popover-trigger-width) min-w-72 gap-1.5")
							: "w-(--radix-popover-trigger-width) min-w-72 gap-3 overflow-hidden p-3"
					}
					style={flow ? flowPanelStyle : undefined}
				>
					<div className={flow ? "flex shrink-0 gap-1.5" : "flex shrink-0 gap-2"}>
						{flow ? (
							<input
								aria-label="Buscar ou criar loja"
								className={flowPanelInput}
								{...searchProps}
							/>
						) : (
							<Input {...searchProps} />
						)}
						{flow ? (
							<Button
								aria-label={exactMatch ? "Selecionar loja" : "Adicionar loja"}
								disabled={addDisabled}
								onClick={createOrSelectStore}
								size="icon"
								type="button"
							>
								<LuPlus aria-hidden="true" className="size-4" />
							</Button>
						) : (
							<Button
								aria-label={exactMatch ? "Selecionar loja" : "Adicionar loja"}
								className="cursor-pointer"
								disabled={addDisabled}
								onClick={createOrSelectStore}
								size="icon"
								type="button"
							>
								<LuPlus />
							</Button>
						)}
					</div>
					<ScrollArea
						className={
							flow
								? "min-h-0 shrink [&>[data-slot=scroll-area-viewport]]:max-h-52"
								: "h-52 min-h-0 shrink"
						}
					>
						<div className={flow ? "pr-2" : "pr-3"}>
							{storesQuery.isPending ? (
								<div className={flow ? "grid gap-1" : "grid gap-2"}>
									{[1, 2, 3].map(item =>
										flow ? (
											<span
												className="h-[34px] rounded-[11px] bg-white/5"
												key={item}
												style={{ animation: "zShim 1.4s ease-in-out infinite" }}
											/>
										) : (
											<Skeleton className="h-9 rounded-xl" key={item} />
										),
									)}
								</div>
							) : storesQuery.isError ? (
								<div className="grid gap-2 p-2">
									<p className={flow ? "m-0 text-[13px] text-[#c4c4d2]" : "text-sm"}>
										Não foi possível carregar lojas.
									</p>
									{actionButton({
										children: "Tentar novamente",
										onClick: () => storesQuery.refetch(),
									})}
								</div>
							) : (
								<div
									className={flow ? "grid gap-0.5" : "grid gap-1"}
									role={flow ? "listbox" : undefined}
								>
									{storeRow("", "Sem loja")}
									{sameTaxId.length > 0 && (
										<p className={cn(headingClassName, flow && "text-[#a3a3b4]")}>
											Mesmo CNPJ
										</p>
									)}
									{sameTaxId.map(storeName => storeRow(storeName, storeName))}
									{sameTaxId.length > 0 && stores.length > 0 && (
										<p className={cn(headingClassName, flow && "text-[#a3a3b4]")}>
											Todas as lojas
										</p>
									)}
									{stores.map(storeName => storeRow(storeName, storeName))}
									{storesQuery.hasNextPage &&
										actionButton({
											children: storesQuery.isFetchingNextPage
												? "Carregando..."
												: "Carregar mais",
											disabled: storesQuery.isFetchingNextPage,
											onClick: () => storesQuery.fetchNextPage(),
										})}
									{!stores.length && !sameTaxId.length && (
										<p
											className={
												flow
													? cn(flowPanelNote, "m-0 py-6 text-center")
													: "text-muted-foreground px-2 py-6 text-center text-sm"
											}
										>
											Nenhuma loja encontrada. Use + para adicionar.
										</p>
									)}
								</div>
							)}
						</div>
					</ScrollArea>
					{onEdit && value ? (
						<Button
							className="shrink-0"
							onClick={() => {
								setOpen(false);
								onEdit();
							}}
							type="button"
							variant="outline"
						>
							<LuPencil />
							<span className="truncate">Sugerir alteração em {value}</span>
						</Button>
					) : null}
				</PopoverContent>
			</Popover>
		</div>
	);
}
