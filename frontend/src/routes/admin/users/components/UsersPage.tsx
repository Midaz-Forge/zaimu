import { AdminPageLayout } from "../../components/AdminPageLayout";
import { AdminUsers } from "./AdminUsers";

export function UsersPage() {
	return (
		<AdminPageLayout
			description="Consulte usuários, filtre por papel e gerencie o acesso administrativo."
			title="Usuários"
		>
			<AdminUsers />
		</AdminPageLayout>
	);
}
