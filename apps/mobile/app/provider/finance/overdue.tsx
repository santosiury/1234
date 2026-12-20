import { FinanceOverdueScreen } from "../../../src/finance/screens";
import { PrivateProviderScreen } from "../../../src/marketplace/provider/PrivateScreen";
import { useSession } from "../../../src/auth/session";
export default function FinanceOverdue() {
  const { state } = useSession();
  return (
    <PrivateProviderScreen>
      <FinanceOverdueScreen key={`${state.user?.id}:${state.entryRevision}`} />
    </PrivateProviderScreen>
  );
}
