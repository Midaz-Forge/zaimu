import { useState } from "react";
import { LuRefreshCw } from "react-icons/lu";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";

export function RefreshConnectionButton({
	label,
	onRefresh,
	pendingLabel,
}: {
	label: string;
	onRefresh: () => Promise<void>;
	pendingLabel: string;
}) {
	const [refreshing, setRefreshing] = useState(false);
	return (
		<ActionGroup>
			<Button
				disabled={refreshing}
				onClick={async () => {
					setRefreshing(true);
					try {
						await onRefresh();
					} finally {
						setRefreshing(false);
					}
				}}
				size="sm"
				variant="outline"
			>
				<LuRefreshCw />
				{refreshing ? pendingLabel : label}
			</Button>
		</ActionGroup>
	);
}
