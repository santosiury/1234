import { useCallback } from "react";
import { Text, View } from "react-native";
import { router } from "expo-router";
import { financeStatusLabel, type FinanceRequestLedger } from "@omini/shared";
import { AuthFailure } from "../auth/api";
import { PrimaryButton, TextButton, ui } from "../components/ui";
import { useRemote } from "../marketplace/hooks";
import { theme } from "../theme";
import { Money, useFinanceApi } from "./components";

/** null: the finance module is switched off on the server, show nothing. */
type Ledger = FinanceRequestLedger | null;

const strong = [ui.text, { color: theme.colors.ink, fontFamily: theme.fonts.semibold }];

/**
 * On a completed request: what the provider received for it, what they spent
 * on it and what was left ("lucro por serviço"), with shortcuts to note both.
 */
export function RequestFinancePanel({ requestId }: { requestId: string }) {
  const api = useFinanceApi();
  const result = useRemote(
    useCallback(
      () =>
        api.requestLedger(requestId).catch((error: unknown): Ledger => {
          if (error instanceof AuthFailure && error.code === "NOT_FOUND") return null;
          throw error;
        }),
      [api, requestId],
    ),
    true,
  );
  if (result.data === undefined) {
    if (!result.error) return null;
    return (
      <View style={ui.card}>
        <Text style={ui.label}>CONTROLE FINANCEIRO</Text>
        <Text style={ui.small}>{result.error}</Text>
        <TextButton title="Tentar novamente" icon="refresh" onPress={result.reload} />
      </View>
    );
  }
  const ledger = result.data;
  if (ledger === null) return null;
  const { income, expenses } = ledger;
  const spent = expenses.reduce((sum, entry) => sum + entry.amountCents, 0);
  const earned = income?.amountCents ?? 0;
  const unpaid = expenses.some((entry) => entry.status === "PENDING");
  return (
    <View style={ui.card}>
      <Text style={ui.label}>CONTROLE FINANCEIRO</Text>
      {!income && expenses.length === 0 ? (
        <Text style={ui.small}>
          Anote quanto recebeu e quanto gastou neste serviço para saber quanto sobrou. Só você vê.
        </Text>
      ) : (
        <View style={{ gap: theme.space.xxs }}>
          <View style={[ui.row, { justifyContent: "space-between" }]}>
            <Text style={[ui.text, { color: theme.colors.ink, flex: 1 }]}>
              {income
                ? financeStatusLabel("INCOME", income.status)
                : "Recebido · ainda não anotado"}
            </Text>
            <Money cents={earned} style={strong} />
          </View>
          <View style={[ui.row, { justifyContent: "space-between" }]}>
            <Text style={[ui.text, { color: theme.colors.ink, flex: 1 }]}>
              Gastos{expenses.length ? ` (${expenses.length})` : ""}
            </Text>
            <Money cents={-spent} sign style={strong} />
          </View>
          <View
            style={[
              ui.row,
              {
                justifyContent: "space-between",
                borderTopWidth: 1,
                borderTopColor: theme.colors.border,
                paddingTop: theme.space.xs,
              },
            ]}
          >
            <Text style={[ui.text, { color: theme.colors.ink, flex: 1, fontFamily: theme.fonts.semibold }]}>
              Sobrou
            </Text>
            <Money cents={earned - spent} style={strong} />
          </View>
          {unpaid && <Text style={ui.small}>Inclui gastos que você ainda vai pagar.</Text>}
        </View>
      )}
      {income ? (
        <PrimaryButton
          title="Ver valor recebido"
          icon="wallet-outline"
          secondary
          onPress={() =>
            router.push({ pathname: "/provider/finance/edit", params: { id: income.id } })
          }
        />
      ) : (
        <PrimaryButton
          title="Registrar valor recebido"
          icon="wallet-outline"
          onPress={() =>
            router.push({ pathname: "/provider/finance/edit", params: { requestId } })
          }
        />
      )}
      <PrimaryButton
        title="Adicionar gastos deste serviço"
        icon="remove-circle-outline"
        secondary
        onPress={() =>
          router.push({
            pathname: "/provider/finance/edit",
            params: { requestId, kind: "EXPENSE" },
          })
        }
      />
    </View>
  );
}
