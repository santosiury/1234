import { FinanceServicesScreen } from "../../../src/finance/screens";
import { PrivateProviderScreen } from "../../../src/marketplace/provider/PrivateScreen";
import { useSession } from "../../../src/auth/session";
export default function FinanceServices() {
  const { state } = useSession();
  return (
    <PrivateProviderScreen>
      <FinanceServicesScreen key={`${state.user?.id}:${state.entryRevision}`} />
    </PrivateProviderScreen>
  );
}
