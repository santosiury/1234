import { useState } from "react";
import { Text, View, Pressable } from "react-native";
import { OminiInput, TextButton, Feedback, ui } from "../components/ui";
import { searchMunicipalities, type Municipality } from "./municipalities";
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
  let error = "";
  let suggestions: Municipality[] = [];
  if (!value && query.trim().length >= 2) {
    try {
      suggestions = search(query);
    } catch {
      error = "Não foi possível consultar os municípios. Tente novamente.";
    }
  }
  return (
    <View style={ui.group}>
      <OminiInput
        label="Busque e selecione o município"
        accessibilityLabel={label}
        value={query}
        editable={!disabled}
        autoCorrect={false}
        maxLength={100}
        placeholder="Ex.: Arara"
        onChangeText={(text) => {
          setQuery(text);
          onQueryChange?.(text);
          onChange(null);
        }}
      />
      {value ? (
        <>
          <Text style={ui.text}>
            Município selecionado: {value.city} — {value.state}
          </Text>
          <Text accessibilityLabel="Estado atendido" style={ui.small}>
            UF: {value.state}
          </Text>
          <TextButton
            title="Alterar município"
            disabled={disabled}
            onPress={() => {
              setQuery("");
              onQueryChange?.("");
              onChange(null);
            }}
          />
        </>
      ) : (
        <>
          <Text accessibilityLiveRegion="polite" style={ui.small}>
            {query.trim().length < 2
              ? "Digite pelo menos duas letras. A UF será preenchida ao selecionar."
              : `${suggestions.length} sugestões. Escolha o município para confirmar.`}
          </Text>
          {suggestions.map((city) => (
            <Pressable
              key={city.id}
              accessibilityRole="button"
              accessibilityLabel={`${city.city} — ${city.state}`}
              disabled={disabled}
              onPress={() => {
                setQuery(city.city);
                onQueryChange?.(city.city);
                onChange(city);
              }}
              style={[ui.card, { minHeight: 48 }]}
            >
              <Text style={ui.text}>
                {city.city} — {city.state}
              </Text>
            </Pressable>
          ))}
          {!!query.trim() &&
            query.trim().length >= 2 &&
            !suggestions.length &&
            !error && (
              <Text style={ui.text}>
                Nenhum município encontrado. Confira o nome.
              </Text>
            )}
          {!!error && <Feedback message={error} />}
        </>
      )}
    </View>
  );
}
