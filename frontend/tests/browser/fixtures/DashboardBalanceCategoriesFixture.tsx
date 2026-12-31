import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { DashboardBalanceHero } from "@/routes/components/DashboardBalanceHero";
import "@/index.css";

const format = (value: number) => value.toLocaleString("pt-BR", { currency: "BRL", style: "currency" });

function DashboardBalanceCategoriesFixture() {
	return (
		<TooltipProvider>
			<div className="dark min-h-dvh" style={{ background: "#050507", color: "#f4f4f8" }}>
				<main className="space-y-4 p-4" style={{ maxWidth: 852 }}>
					<DashboardBalanceHero
						balance={format(151.22)}
						format={format}
						label="Saldo atual"
						note="Sem projeções futuras."
						parts={[
							{ color: "#38bdf8", label: "Em conta", value: 110.08 },
							{ color: "#ffd23f", label: "Renda fixa", value: 0.04 },
							{ color: "#a78bfa", label: "Renda variável", value: 0 },
							{ color: "#f472b6", label: "Criptomoedas", value: 41.1 },
						]}
					/>
				</main>
			</div>
		</TooltipProvider>
	);
}

const router = createRouter({
	history: createMemoryHistory({ initialEntries: ["/"] }),
	routeTree: createRootRoute({ component: DashboardBalanceCategoriesFixture }),
});
createRoot(document.getElementById("root")!).render(<RouterProvider router={router} />);
