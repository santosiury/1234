import { useRef, useState, type ComponentRef } from "react";
import { Pressable, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import {
  Badge,
  Feedback,
  PrimaryButton,
  TextButton,
  ui,
} from "../../components/ui";
import { theme } from "../../theme";
import { FlowDialog } from "./FlowUI";
export function ManagedItem({
  kind,
  name,
  description,
  active,
  onEdit,
  onToggle,
  onChanged,
  nested = false,
  row = false,
  label,
  hiddenNotice = null,
}: {
  /** Set while the Omini team keeps this item out of the catalog. */
  hiddenNotice?: string | null;
  /** Compact list row: the whole line opens the menu. */
  row?: boolean;
  /** Full name for screen readers and the menu title (defaults to name). */
  label?: string;
  /** Row inside a grouped card: no own border, inactive badge only. */
  nested?: boolean;
  kind: "service" | "area";
  name: string;
  description: string;
  active: boolean;
  onEdit: () => void;
  onToggle: () => Promise<unknown>;
  onChanged: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [moving, setMoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const trigger = useRef<ComponentRef<typeof View>>(null);
  const noun = kind === "service" ? "serviço" : "cidade";
  const toggleTitle = `${active ? "Desativar" : "Reativar"} ${noun}`;
  const fullName = label ?? name;
  const openMenu = () => {
    setOpen(true);
    setMoving(false);
    setConfirming(false);
    setError("");
  };
  const close = () => {
    if (!inFlight.current) setOpen(false);
  };
  async function toggle() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await onToggle();
      setOpen(false);
      onChanged(
        kind === "service"
          ? active
            ? "Serviço desativado."
            : "Serviço reativado."
          : active
            ? "Cidade desativada."
            : "Cidade reativada.",
      );
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Não foi possível alterar. Tente novamente.",
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  const explanation = active
    ? kind === "service"
      ? "Este serviço deixará de aparecer para clientes, mas continuará salvo. Você pode reativá-lo depois."
      : "Esta cidade deixará de ser usada na busca, mas continuará salva. Você pode reativá-la depois."
    : kind === "service"
      ? "O serviço voltará a aparecer quando seu perfil, a categoria e uma cidade de atendimento também estiverem ativos."
      : "Esta cidade voltará a ser usada na busca quando seu perfil tiver um serviço ativo em categoria disponível.";
  const dialog = (
    <FlowDialog
      visible={open}
      title={confirming ? `${toggleTitle}?` : fullName}
      onClose={close}
      returnFocus={moving ? undefined : trigger}
    >
      <Text style={ui.small}>{description}</Text>
      {!!hiddenNotice && <Text style={ui.text}>{hiddenNotice}</Text>}
      {!!error && <Feedback message={error} />}
      {confirming ? (
        <>
          <Text style={ui.text}>{explanation}</Text>
          <PrimaryButton
            title={active ? "Confirmar desativação" : "Confirmar reativação"}
            loading={busy}
            onPress={() => void toggle()}
          />
        </>
      ) : (
        <>
          <PrimaryButton
            title={`Editar ${noun}`}
            onPress={() => {
              setMoving(true);
              setOpen(false);
              onEdit();
            }}
          />
          <PrimaryButton
            secondary
            title={toggleTitle}
            onPress={() => setConfirming(true)}
          />
        </>
      )}
      <TextButton title="Cancelar" disabled={busy} onPress={close} />
    </FlowDialog>
  );
  if (row)
    return (
      <View>
        <Pressable
          ref={trigger}
          accessibilityRole="button"
          accessibilityLabel={`Editar ${noun} ${fullName}. ${description}${active ? "" : " Inativa."}`}
          onPress={openMenu}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: theme.space.sm,
            minHeight: 52,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <Ionicons
            name={active ? "location-sharp" : "location-outline"}
            size={18}
            color={active ? theme.colors.focus : theme.colors.subtle}
          />
          <Text
            numberOfLines={1}
            style={[
              ui.text,
              {
                flex: 1,
                color: active ? theme.colors.ink : theme.colors.subtle,
                fontFamily: theme.fonts.medium,
              },
            ]}
          >
            {name}
          </Text>
          {!active && <Badge>Inativa</Badge>}
          <Text
            style={[
              ui.small,
              { color: theme.colors.ink, fontFamily: theme.fonts.semibold },
            ]}
          >
            Editar
          </Text>
          <Ionicons
            name="chevron-forward"
            size={18}
            color={theme.colors.subtle}
          />
        </Pressable>
        {dialog}
      </View>
    );
  return (
    <View
      style={
        nested
          ? {
              gap: theme.space.xs,
              paddingTop: theme.space.sm,
              borderTopWidth: 1,
              borderTopColor: theme.colors.border,
              opacity: active ? 1 : 0.6,
            }
          : [ui.card, { padding: theme.space.md, gap: theme.space.xs }]
      }
    >
      {(!nested || !active || !!hiddenNotice) && (
        <View style={ui.row}>
          {(!nested || !active) && (
            <Badge>{active ? "Ativo" : "Inativo"}</Badge>
          )}
          {!!hiddenNotice && <Badge>Oculto pela equipe</Badge>}
        </View>
      )}
      <Text
        style={
          nested ? [ui.text, { fontFamily: theme.fonts.semibold }] : ui.section
        }
      >
        {name}
      </Text>
      <Text style={ui.small} numberOfLines={nested ? 2 : undefined}>
        {description}
      </Text>
      {!!hiddenNotice && (
        <Text style={[ui.small, { color: theme.colors.ink }]}>
          {hiddenNotice}
        </Text>
      )}
      <Pressable
        ref={trigger}
        accessibilityRole="button"
        accessibilityLabel={`Editar ${noun} ${fullName}. ${description}${hiddenNotice ? ` ${hiddenNotice}` : ""}`}
        onPress={openMenu}
        style={({ pressed }) => ({
          minWidth: 44,
          minHeight: 48,
          alignItems: "flex-start",
          justifyContent: "center",
          opacity: pressed ? 0.6 : 1,
        })}
      >
        <Text
          style={{
            fontFamily: theme.fonts.semibold,
            fontSize: theme.type.body,
            lineHeight: 24,
            color: theme.colors.ink,
          }}
        >
          Editar →
        </Text>
      </Pressable>
      {dialog}
    </View>
  );
}
