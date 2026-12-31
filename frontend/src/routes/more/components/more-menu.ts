import {
	LuCalendarDays,
	LuCircleHelp,
	LuClipboardList,
	LuCloudUpload,
	LuHandCoins,
	LuRepeat2,
	LuShieldCheck,
	LuSlidersHorizontal,
	LuUser,
	LuUsers,
	LuWrench,
} from "react-icons/lu";
import { mobileNavigation, primaryNavigation } from "@/components/layout/navigation";

const menuGroups = [
	{
		items: [
			{
				description: "Planeje despesas por tag e faturas de todos os cartões",
				icon: LuCalendarDays,
				label: "Orçamento mensal",
				to: "/budget",
			},
			{
				description: "Centralize salários, assinaturas e pagamentos",
				icon: LuRepeat2,
				label: "Recorrências",
				to: "/recurring",
			},
		],
		label: "Planejamento",
	},
	{
		items: [
			{
				description: "Acompanhe dívidas pessoais",
				icon: LuUsers,
				label: "Dívidas",
				to: "/debts",
			},
			{
				description: "Gerencie empréstimos, financiamentos e crédito da loja",
				icon: LuHandCoins,
				label: "Crédito",
				to: "/loans",
			},
		],
		label: "Dívidas e crédito",
	},
	{
		items: [
			{
				description: "Compare empréstimos e simule cenários",
				icon: LuWrench,
				label: "Ferramentas",
				to: "/tools",
			},
		],
		label: "Ferramentas",
	},
	{
		items: [
			{
				description: "Moeda, fuso horário, aparência e notificações",
				icon: LuSlidersHorizontal,
				label: "Preferências",
				to: "/preferences",
			},
			{
				description: "Conecte seus bancos e importe o histórico",
				icon: LuCloudUpload,
				label: "Sincronização bancária",
				to: "/bank-sync",
			},
			{
				description: "Transferências entre vocês e quem vê seus dados",
				icon: LuUsers,
				label: "Conhecidos",
				to: "/sharing",
			},
			{
				description: "Gerencie seus dados pessoais",
				icon: LuUser,
				label: "Perfil",
				to: "/account",
			},
			{
				description: "Senha e autenticação",
				icon: LuShieldCheck,
				label: "Segurança",
				to: "/account",
			},
			{
				description: "Gerencie impostos, usuários e dados financeiros",
				icon: LuClipboardList,
				label: "Administração",
				to: "/admin",
			},
		],
		label: "Conta",
	},
	{
		items: [
			{
				description: "Fale com o suporte por e-mail",
				href: "mailto:developer@hyoretsu.com?subject=Ajuda%20Zaimu",
				icon: LuCircleHelp,
				label: "Ajuda e suporte",
			},
		],
		label: "Suporte",
	},
] as const;

type MenuItem = (typeof menuGroups)[number]["items"][number];

/** An in-app route (`to`) or an external link such as `mailto:` (`href`). */
export type MoreMenuItem = Pick<MenuItem, "description" | "icon" | "label"> &
	({ href?: undefined; to: Extract<MenuItem, { to: string }>["to"] } | { href: string; to?: undefined });

export interface MoreMenuGroup {
	/** Position of the group's first item in the whole menu, which staggers the entrance. */
	firstIndex: number;
	items: MoreMenuItem[];
	label: string;
}

const desktopNavigationPaths = new Set<string>(primaryNavigation.map(item => item.to));
const mobileNavigationPaths = new Set<string>(mobileNavigation.map(item => item.to));

/** Groups with the items that the navigation of the given layout does not already show. */
export function getMoreMenu(
	layout: "desktop" | "mobile",
	{ bankSyncAvailable, isAdmin }: { bankSyncAvailable: boolean; isAdmin: boolean },
): MoreMenuGroup[] {
	const navigationPaths = layout === "desktop" ? desktopNavigationPaths : mobileNavigationPaths;
	let firstIndex = 0;
	return menuGroups.flatMap(group => {
		const items = (group.items as readonly MoreMenuItem[]).filter(
			item =>
				!(item.to && navigationPaths.has(item.to)) &&
				(item.to !== "/admin" || isAdmin) &&
				// Only where a provider serves the user's country (today: Open Finance in Brazil).
				(item.to !== "/bank-sync" || bankSyncAvailable),
		);
		if (!items.length) return [];
		const entry = { firstIndex, items, label: group.label };
		firstIndex += items.length;
		return [entry];
	});
}
