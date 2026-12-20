import { FinanceReceivablesScreen } from "../../../src/finance/screens";
import { PrivateProviderScreen } from "../../../src/marketplace/provider/PrivateScreen";
import { useSession } from "../../../src/auth/session";
export default function FinanceReceivables() {
  const { state } = useSession();
  return (
    <PrivateProviderScreen>
      <FinanceReceivablesScreen key={`${state.user?.id}:${state.entryRevision}`} />
    </PrivateProviderScreen>
  );
}
