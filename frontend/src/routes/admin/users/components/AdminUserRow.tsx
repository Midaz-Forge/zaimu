import { LuShieldMinus, LuShieldPlus } from "react-icons/lu";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import type { GetAdminUsersStatus200 } from "@/lib/api";
import { formatLocalDate } from "@/lib/date";
import { roleLabel } from "@/lib/roles";

type AdminUser = GetAdminUsersStatus200["items"][number];

function roleTone(role: string): "accent" | "muted" | "positive" {
	if (role === "OWNER") return "accent";
	if (role === "ADMIN") return "positive";
	return "muted";
}

export function AdminUserRow({
	canManageRoles,
	onRoleChange,
	pending,
	user,
}: {
	canManageRoles: boolean;
	onRoleChange: (id: string, role: "ADMIN" | "USER") => void;
	pending: boolean;
	user: AdminUser;
}) {
	const editable = canManageRoles && user.role !== "OWNER";
	return (
		<article className="bg-background/50 flex min-w-0 flex-col items-stretch gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between">
			<div className="min-w-0 flex-1 space-y-1">
				<div className="flex min-w-0 flex-wrap items-center gap-2">
					<h3 className="min-w-0 font-semibold break-words">{user.name}</h3>
					<Chip tone={roleTone(user.role)}>{roleLabel(user.role)}</Chip>
					<Chip tone={user.emailVerified ? "muted" : "warning"}>
						{user.emailVerified ? "E-mail verificado" : "E-mail não verificado"}
					</Chip>
				</div>
				<p className="text-muted-foreground text-sm break-words">{user.email}</p>
				<p className="text-muted-foreground text-xs">
					Cadastrado em {formatLocalDate(user.createdAt)}
				</p>
			</div>
			{editable && (
				<ActionGroup className="self-end sm:self-auto">
					{user.role === "ADMIN" ? (
						<Button
							disabled={pending}
							onClick={() => onRoleChange(user.id, "USER")}
							variant="outline"
						>
							<LuShieldMinus />
							Remover admin
						</Button>
					) : (
						<Button
							disabled={pending}
							onClick={() => onRoleChange(user.id, "ADMIN")}
							variant="outline"
						>
							<LuShieldPlus />
							Conceder admin
						</Button>
					)}
				</ActionGroup>
			)}
		</article>
	);
}
