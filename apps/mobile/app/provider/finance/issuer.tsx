import { FinanceIssuerScreen } from "../../../src/finance/receipts";
import { PrivateProviderScreen } from "../../../src/marketplace/provider/PrivateScreen";
import { useSession } from "../../../src/auth/session";
export default function FinanceIssuer() {
  const { state } = useSession();
  return (
    <PrivateProviderScreen>
      <FinanceIssuerScreen key={`${state.user?.id}:${state.entryRevision}`} />
    </PrivateProviderScreen>
  );
}
