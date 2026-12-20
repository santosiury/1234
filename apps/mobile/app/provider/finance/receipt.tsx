import { FinanceReceiptScreen } from "../../../src/finance/receipts";
import { PrivateProviderScreen } from "../../../src/marketplace/provider/PrivateScreen";
import { useSession } from "../../../src/auth/session";
export default function FinanceReceipt() {
  const { state } = useSession();
  return (
    <PrivateProviderScreen>
      <FinanceReceiptScreen key={`${state.user?.id}:${state.entryRevision}`} />
    </PrivateProviderScreen>
  );
}
