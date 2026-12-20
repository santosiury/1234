import { FinanceEntryScreen } from "../../../src/finance/screens";
import { PrivateProviderScreen } from "../../../src/marketplace/provider/PrivateScreen";
import { useSession } from "../../../src/auth/session";
export default function FinanceEntry() {
  const { state } = useSession();
  return (
    <PrivateProviderScreen>
      <FinanceEntryScreen key={`${state.user?.id}:${state.entryRevision}`} />
    </PrivateProviderScreen>
  );
}
