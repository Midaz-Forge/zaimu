import { AdminPageLayout } from "../../components/AdminPageLayout";
import { CardTaxRulesAdmin } from "./CardTaxRulesAdmin";
import { TaxCatalogAdmin } from "./TaxCatalogAdmin";

export function TaxesPage() {
	return (
		<AdminPageLayout
			description="Gerencie impostos globais, faixas, versões e regras de cartão sem alterar o histórico."
			title="Impostos"
		>
			{header => (
				<>
					<TaxCatalogAdmin header={header} />
					<CardTaxRulesAdmin />
				</>
			)}
		</AdminPageLayout>
	);
}
