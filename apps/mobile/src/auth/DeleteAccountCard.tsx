import { useState } from "react";
import { Text, View } from "react-native";
import { PasswordInput } from "../components/PasswordInput";
import { PrimaryButton, ui } from "../components/ui";

/**
 * Self-service account deletion. Collapsed to a single danger button until the
 * person opens it; then it reauthenticates with the current password and
 * confirms an irreversible, anonymising deletion. `disabled` mirrors the shared
 * account-action busy flag; `onConfirm` runs the deletion and, on success,
 * leaves the authenticated area.
 */
export function DeleteAccountCard({
  disabled,
  onConfirm,
}: {
  disabled: boolean;
  onConfirm: (password: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  if (!open)
    return (
      <PrimaryButton
        variant="danger"
        icon="trash-outline"
        title="Excluir minha conta"
        disabled={disabled}
        onPress={() => setOpen(true)}
      />
    );
  return (
    <View style={ui.card}>
      <Text style={ui.section}>Excluir minha conta</Text>
      <Text style={ui.text}>
        A exclusão é definitiva. Seu nome, e-mail e telefone são anonimizados e
        você perde o acesso na hora. O histórico de serviços e as avaliações são
        mantidos sem identificar você. Para voltar, será preciso criar uma conta
        nova com o mesmo e-mail.
      </Text>
      <Text style={ui.text}>
        Se houver solicitações em andamento, conclua ou cancele antes de
        excluir.
      </Text>
      <PasswordInput
        label="Confirme sua senha"
        accessibilityLabel="Senha atual"
        placeholder="Sua senha"
        value={password}
        onChangeText={setPassword}
        editable={!disabled}
      />
      <PrimaryButton
        variant="danger"
        icon="trash-outline"
        title="Excluir definitivamente"
        loading={disabled}
        disabled={!password}
        onPress={() => onConfirm(password)}
      />
      <PrimaryButton
        secondary
        title="Cancelar"
        disabled={disabled}
        onPress={() => {
          setOpen(false);
          setPassword("");
        }}
      />
    </View>
  );
}
