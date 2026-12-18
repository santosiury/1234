import { cityKey, cityLocation, type CityLocation } from "@omini/shared";
import { useCallback, useRef, useState, type ComponentRef } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect } from "expo-router";
import { useSession } from "../auth/session";
import { AuthFailure } from "../auth/api";
import { Feedback, PrimaryButton, ui } from "../components/ui";
import { FlowDialog } from "../marketplace/provider/FlowUI";
import { theme } from "../theme";
import { CityPicker } from "./CityPicker";
import type { Municipality } from "./municipalities";
/** City where the signed-in client lives, used as the default search city. */
export function useHomeCity(): CityLocation | null {
  const { state } = useSession();
  const home = state.user?.profiles.client ? state.user.homeCity : undefined;
  return home ? cityLocation(home) : null;
}
const sameCity = (a: CityLocation, b: CityLocation) =>
  cityKey(a) === cityKey(b);
/**
 * Search city banner: states clearly where professionals are being searched
 * and offers the change right there, with a way back to the home city.
 */
export function SearchCityBar({
  location,
  home,
  onChange,
}: {
  location: CityLocation;
  home: CityLocation | null;
  onChange: (location: CityLocation) => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<ComponentRef<typeof View>>(null);
  // Leaving the screen (tab, back, deep link) never keeps the dialog open.
  useFocusEffect(useCallback(() => () => setOpen(false), []));
  const atHome = !!home && sameCity(home, location);
  const pick = (next: CityLocation) => {
    onChange(next);
    setOpen(false);
  };
  return (
    <>
      <Pressable
        ref={trigger}
        accessibilityRole="button"
        accessibilityLabel={`Cidade da busca: ${location.city} — ${location.state}. Alterar cidade`}
        accessibilityHint="Mostra profissionais que atendem em outra cidade"
        onPress={() => setOpen(true)}
        style={({ pressed }) => [
          bar.card,
          pressed ? { backgroundColor: theme.colors.pale } : null,
        ]}
      >
        <View style={bar.icon}>
          <Ionicons name="location" size={20} color={theme.colors.ink} />
        </View>
        <View style={bar.body}>
          <Text style={ui.label}>PROFISSIONAIS EM</Text>
          <Text numberOfLines={1} style={bar.city}>
            {location.city} — {location.state}
          </Text>
          <Text numberOfLines={1} style={bar.hint}>
            {atHome
              ? "Sua cidade"
              : home
                ? "Outra cidade, só nesta busca"
                : "Toque para buscar em outra cidade"}
          </Text>
        </View>
        <View style={bar.change}>
          <Ionicons
            name="swap-horizontal"
            size={16}
            color={theme.colors.onAccent}
          />
          <Text style={bar.changeText}>Trocar</Text>
        </View>
      </Pressable>
      <FlowDialog
        visible={open}
        title="Onde você precisa do serviço?"
        onClose={() => setOpen(false)}
        returnFocus={trigger}
      >
        {open && (
          <>
            <Text style={ui.text}>
              Mostramos os profissionais que atendem na cidade escolhida. A
              troca vale só para esta busca.
            </Text>
            {home && !atHome && (
              <PrimaryButton
                secondary
                icon="home-outline"
                title={`Usar minha cidade: ${home.city} — ${home.state}`}
                onPress={() => pick(home)}
              />
            )}
            <CityPicker
              label="Cidade da busca"
              value={null}
              onChange={(city) => {
                const next = city && cityLocation(city);
                if (next) pick(next);
              }}
            />
            {home && (
              <Text style={ui.small}>
                Sua cidade cadastrada é {home.city} — {home.state}. Para
                alterá-la, acesse Perfil.
              </Text>
            )}
          </>
        )}
        <PrimaryButton
          secondary
          title="Cancelar"
          onPress={() => setOpen(false)}
        />
      </FlowDialog>
    </>
  );
}
/** Profile card to see and change the city where the client lives. */
export function HomeCityCard() {
  const { state, manager } = useSession();
  const home = useHomeCity();
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<Municipality | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState({ text: "", error: false });
  const trigger = useRef<ComponentRef<typeof View>>(null);
  useFocusEffect(useCallback(() => () => setOpen(false), []));
  if (!state.user?.profiles.client) return null;
  const close = () => {
    setOpen(false);
    setChoice(null);
  };
  async function save() {
    if (!choice || busy) return;
    setBusy(true);
    try {
      await manager.setHomeCity(choice.id);
      close();
      setMessage({ text: "Cidade atualizada.", error: false });
    } catch (error) {
      setMessage({
        text:
          error instanceof AuthFailure
            ? error.message
            : "Não foi possível salvar. Tente novamente.",
        error: true,
      });
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={[ui.card, { gap: theme.space.sm }]}>
      <View style={[ui.row, { gap: theme.space.sm }]}>
        <View style={bar.icon}>
          <Ionicons name="home-outline" size={20} color={theme.colors.ink} />
        </View>
        <View style={bar.body}>
          <Text style={ui.label}>MINHA CIDADE</Text>
          <Text style={bar.city}>
            {home ? `${home.city} — ${home.state}` : "Não informada"}
          </Text>
        </View>
        <Pressable
          ref={trigger}
          accessibilityRole="button"
          accessibilityLabel={`Editar minha cidade${home ? `: ${home.city} — ${home.state}` : ""}`}
          onPress={() => {
            setMessage({ text: "", error: false });
            setOpen(true);
          }}
          style={({ pressed }) => [
            bar.edit,
            pressed ? { backgroundColor: theme.colors.pale } : null,
          ]}
        >
          <Text style={bar.editText}>Editar</Text>
        </Pressable>
      </View>
      <Text style={ui.small}>
        Usada como cidade padrão para buscar profissionais. Em cada busca você
        pode trocar a cidade.
      </Text>
      {!!message.text && (
        <Feedback message={message.text} error={message.error} />
      )}
      <FlowDialog
        visible={open}
        title="Onde você mora?"
        onClose={close}
        returnFocus={trigger}
      >
        {open && (
          <CityPicker
            label="Cidade onde você mora"
            value={choice}
            onChange={setChoice}
            disabled={busy}
          />
        )}
        <PrimaryButton
          title="Salvar cidade"
          loading={busy}
          disabled={!choice}
          onPress={() => void save()}
        />
        <PrimaryButton secondary title="Cancelar" onPress={close} />
      </FlowDialog>
    </View>
  );
}
const bar = StyleSheet.create({
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.space.sm,
    padding: theme.space.sm,
    borderRadius: theme.radii.medium,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  icon: {
    width: 44,
    height: 44,
    borderRadius: theme.radii.small + 2,
    backgroundColor: theme.colors.pale,
    alignItems: "center",
    justifyContent: "center",
  },
  body: { flex: 1, minWidth: 0 },
  city: {
    fontFamily: theme.fonts.semibold,
    fontSize: theme.type.body,
    lineHeight: 22,
    color: theme.colors.ink,
  },
  hint: {
    fontFamily: theme.fonts.regular,
    fontSize: theme.type.caption,
    lineHeight: 16,
    color: theme.colors.muted,
  },
  change: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    minHeight: 36,
    paddingHorizontal: theme.space.sm,
    borderRadius: theme.radii.pill,
    backgroundColor: theme.colors.accent,
  },
  changeText: {
    fontFamily: theme.fonts.semibold,
    fontSize: theme.type.small,
    color: theme.colors.onAccent,
  },
  edit: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: theme.space.sm,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: theme.radii.pill,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  editText: {
    fontFamily: theme.fonts.semibold,
    fontSize: theme.type.small,
    color: theme.colors.ink,
  },
});
