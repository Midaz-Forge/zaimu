import { AdminPageLayout } from "../../components/AdminPageLayout";
import { StoreCatalog } from "./StoreCatalog";
import { StorePatternList } from "./StorePatternList";
import { StoreReviewQueue } from "./StoreReviewQueue";

export function StoresPage() {
	return (
		<AdminPageLayout
			description="Consulte as lojas compartilhadas por todos e revise as sugestões dos usuários."
			title="Lojas"
		>
			<StoreReviewQueue />
			<StorePatternList />
			<StoreCatalog />
		</AdminPageLayout>
	);
}
