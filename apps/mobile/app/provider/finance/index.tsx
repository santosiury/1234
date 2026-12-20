import { FinanceSummaryScreen } from "../../../src/finance/screens";
import { PrivateProviderScreen } from "../../../src/marketplace/provider/PrivateScreen";
import { useSession } from "../../../src/auth/session";
export default function FinanceSummary() {
  const { state } = useSession();
  return (
    <PrivateProviderScreen>
      <FinanceSummaryScreen key={`${state.user?.id}:${state.entryRevision}`} />
    </PrivateProviderScreen>
  );
}
