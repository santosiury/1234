import { useState, type ComponentProps, type ReactNode } from "react";
import { Text, View, Pressable } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { cityKey } from "@omini/shared";
import { OminiInput, Feedback, ui } from "../components/ui";
import { theme } from "../theme";
import { searchMunicipalities, type Municipality } from "./municipalities";

const MIN_QUERY = 2;

/** Searches only once the user typed enough; never throws into render. */
function useCityOptions(query: string, search: typeof searchMunicipalities) {
  const typed = query.trim().length >= MIN_QUERY;
  let options: Municipality[] = [];
  let error = "";
  if (typed)
    try {
      options = search(query, 6);
    } catch {
      error = "Não foi possível consultar os municípios. Tente novamente.";
    }
  return { typed, options, error };
}

type IconName = ComponentProps<typeof Ionicons>["name"];
function Dropdown({
  heading,
  empty,
  children,
}: {
  heading: string;
  empty?: string;
  children: ReactNode;
}) {
  return (
    <View
      style={[
        theme.shadow,
        {
          marginTop: -theme.space.xs,
          borderRadius: theme.radii.medium,
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface,
          overflow: "hidden",
          shadowOpacity: 0.1,
          elevation: 4,
        },
      ]}
    >
      <Text
        accessibilityLiveRegion="polite"
        style={[
          ui.label,
          {
            paddingHorizontal: theme.space.md,
            paddingTop: theme.space.sm,
            paddingBottom: theme.space.xs,
          },
        ]}
      >
        {heading.toLocaleUpperCase("pt-BR")}
      </Text>
      {empty ? (
        <Text
          style={[
            ui.text,
            {
              paddingHorizontal: theme.space.md,
              paddingBottom: theme.space.md,
            },
          ]}
        >
          {empty}
        </Text>
      ) : (
        children
      )}
    </View>
  );
}
function OptionRow({
  city,
  role,
  checked,
  taken,
  disabled,
  first,
  onPress,
}: {
  city: Municipality;
  role: "button" | "checkbox";
  checked?: boolean;
  taken?: boolean;
  disabled?: boolean;
  first: boolean;
  onPress: () => void;
}) {
  const icon: IconName =
    role === "checkbox"
      ? checked || taken
        ? "checkbox"
        : "square-outline"
      : "location-outline";
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={`${city.city} — ${city.state}`}
      accessibilityHint={taken ? "Cidade já cadastrada" : undefined}
      accessibilityState={
        role === "checkbox"
          ? { checked: !!checked, disabled: !!(disabled || taken) }
          : { disabled: !!disabled }
      }
      disabled={disabled || taken}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: theme.space.sm,
        minHeight: 52,
        paddingHorizontal: theme.space.md,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: theme.colors.border,
        backgroundColor: checked
          ? theme.colors.pale
          : pressed
            ? theme.colors.background
            : theme.colors.surface,
        opacity: taken ? 0.55 : 1,
      })}
    >
      <Ionicons
        name={icon}
        size={22}
        color={checked ? theme.colors.ink : theme.colors.muted}
        accessible={false}
      />
      <Text style={[ui.text, { flex: 1, color: theme.colors.ink }]}>
        {city.city}
        <Text style={{ color: theme.colors.muted }}> — {city.state}</Text>
      </Text>
      {taken && <Text style={ui.small}>Já cadastrada</Text>}
    </Pressable>
  );
}

/** Single municipality choice: type, then pick from the dropdown under the field. */
export function CityPicker({
  value,
  onChange,
  onQueryChange,
  disabled = false,
  label = "Cidade atendida",
  search = searchMunicipalities,
}: {
  value: Municipality | null;
  onChange: (value: Municipality | null) => void;
  onQueryChange?: (text: string) => void;
  disabled?: boolean;
  label?: string;
  search?: typeof searchMunicipalities;
}) {
  const [query, setQuery] = useState(value?.city ?? "");
  const { typed, options, error } = useCityOptions(query, search);
  const open = !value && !disabled && typed;
  const clear = () => {
    setQuery("");
    onQueryChange?.("");
    onChange(null);
  };
  return (
    <View style={ui.group}>
      <OminiInput
        label="Busque e selecione o município"
        accessibilityLabel={label}
        icon="location-outline"
        value={query}
        editable={!disabled}
        autoCorrect={false}
        maxLength={100}
        placeholder="Digite o nome da cidade"
        onChangeText={(text) => {
          setQuery(text);
          onQueryChange?.(text);
          onChange(null);
        }}
        trailingAction={
          query && !disabled
            ? { label: "Limpar cidade", icon: "close-circle", onPress: clear }
            : undefined
        }
      />
      {value && (
        <View
          style={[
            ui.row,
            {
              padding: theme.space.sm,
              paddingLeft: theme.space.md,
              borderRadius: theme.radii.medium,
              backgroundColor: theme.colors.pale,
            },
          ]}
        >
          <Ionicons
            name="checkmark-circle"
            size={22}
            color={theme.colors.ink}
            accessible={false}
          />
          <View style={{ flex: 1 }}>
            <Text style={[ui.text, { color: theme.colors.ink }]}>
              {value.city} — {value.state}
            </Text>
            <Text accessibilityLabel="Estado atendido" style={ui.small}>
              UF: {value.state}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Alterar município"
            disabled={disabled}
            onPress={clear}
            style={{
              minHeight: 44,
              justifyContent: "center",
              paddingHorizontal: theme.space.sm,
            }}
          >
            <Text
              style={[
                ui.small,
                { color: theme.colors.ink, fontFamily: theme.fonts.semibold },
              ]}
            >
              Alterar
            </Text>
          </Pressable>
        </View>
      )}
      {open && (
        <Dropdown
          heading={`${options.length} ${options.length === 1 ? "cidade encontrada" : "cidades encontradas"}`}
          empty={
            !options.length && !error
              ? "Nenhum município encontrado. Confira o nome."
              : undefined
          }
        >
          {options.map((city, i) => (
            <OptionRow
              key={city.id}
              city={city}
              role="button"
              first={i === 0}
              disabled={disabled}
              onPress={() => {
                setQuery(city.city);
                onQueryChange?.(city.city);
                onChange(city);
              }}
            />
          ))}
        </Dropdown>
      )}
      {!!error && <Feedback message={error} />}
    </View>
  );
}

/** Several municipalities in one step: the dropdown rows are checkboxes. */
export function CityMultiPicker({
  selected,
  onChange,
  onQueryChange,
  taken = [],
  disabled = false,
  search = searchMunicipalities,
}: {
  selected: Municipality[];
  onChange: (value: Municipality[]) => void;
  onQueryChange?: (text: string) => void;
  /** Cities already registered: shown checked and locked, never re-created. */
  taken?: readonly { city: string; state: string }[];
  disabled?: boolean;
  search?: typeof searchMunicipalities;
}) {
  const [query, setQuery] = useState("");
  const { typed, options, error } = useCityOptions(query, search);
  const takenKeys = new Set(taken.map(cityKey));
  const chosen = new Set(selected.map(cityKey));
  const open = !disabled && typed;
  const type = (text: string) => {
    setQuery(text);
    onQueryChange?.(text);
  };
  const toggle = (city: Municipality) =>
    onChange(
      chosen.has(cityKey(city))
        ? selected.filter((c) => cityKey(c) !== cityKey(city))
        : [...selected, city],
    );
  /** Marking a city clears the field so the next search starts right away. */
  const pick = (city: Municipality) => {
    const adding = !chosen.has(cityKey(city));
    toggle(city);
    if (adding) type("");
  };
  return (
    <View style={ui.group}>
      <OminiInput
        label="Busque e marque as cidades"
        accessibilityLabel="Cidade atendida"
        icon="location-outline"
        value={query}
        editable={!disabled}
        autoCorrect={false}
        maxLength={100}
        placeholder="Digite o nome da cidade"
        hint="Toque na cidade para marcar e já busque a próxima. Salve todas no final."
        autoFocus
        onChangeText={type}
        trailingAction={
          query && !disabled
            ? {
                label: "Limpar busca",
                icon: "close-circle",
                onPress: () => type(""),
              }
            : undefined
        }
      />
      {open && (
        <Dropdown
          heading={`${options.length} ${options.length === 1 ? "cidade encontrada" : "cidades encontradas"}`}
          empty={
            !options.length && !error
              ? "Nenhum município encontrado. Confira o nome."
              : undefined
          }
        >
          {options.map((city, i) => (
            <OptionRow
              key={city.id}
              city={city}
              role="checkbox"
              first={i === 0}
              checked={chosen.has(cityKey(city))}
              taken={takenKeys.has(cityKey(city))}
              disabled={disabled}
              onPress={() => pick(city)}
            />
          ))}
        </Dropdown>
      )}
      {!!error && <Feedback message={error} />}
      {!!selected.length && (
        <View style={ui.group}>
          <Text accessibilityLiveRegion="polite" style={ui.section}>
            {selected.length}{" "}
            {selected.length === 1
              ? "cidade selecionada"
              : "cidades selecionadas"}
          </Text>
          <View style={ui.grid}>
            {selected.map((city) => (
              <View
                key={city.id}
                style={[
                  ui.row,
                  {
                    gap: theme.space.xxs,
                    paddingLeft: theme.space.md,
                    borderRadius: theme.radii.pill,
                    backgroundColor: theme.colors.pale,
                  },
                ]}
              >
                <Text style={[ui.small, { color: theme.colors.ink }]}>
                  {city.city} — {city.state}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remover ${city.city} — ${city.state}`}
                  disabled={disabled}
                  onPress={() => toggle(city)}
                  style={{
                    minWidth: 40,
                    minHeight: 40,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Ionicons
                    name="close"
                    size={18}
                    color={theme.colors.ink}
                    accessible={false}
                  />
                </Pressable>
              </View>
            ))}
          </View>
        </View>
      )}
    </View>
  );
}
