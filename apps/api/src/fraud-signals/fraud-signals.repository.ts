import type { SignalInput } from "./fraud-signals";
/** B5: read-only access to the rows the anti-fraud signals are computed from. */
export abstract class FraudSignalsRepository {
  abstract load(): Promise<SignalInput>;
}
