import { useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import {
  serviceIdentity,
  type CatalogCategory,
  type CreateServiceInput,
  type ProviderWorkspace,
  type ServicesBatchResult,
} from "@omini/shared";
import { useSession } from "../../auth/session";
import {
  ScreenContainer,
  PrimaryButton,
  TextButton,
  OminiInput,
  Feedback,
  CheckOption,
  ui,
} from "../../components/ui";
import { ProviderHeader, useFormExit } from "./FlowUI";
import type { ProviderApi } from "../api";
import { AuthFailure } from "../../auth/api";
import { serviceSuggestions } from "./service-suggestions";
import { theme } from "../../theme";
import { useProviderNotice } from "./feedback";

export function ServiceSelection({
  api,
  categories,
  profile,
  initialCategoryId,
}: {
  api: ProviderApi;
  categories: CatalogCategory[];
  profile: ProviderWorkspace;
  /** Opens directly on this category's services when it is available. */
  initialCategoryId?: string;
}) {
  const { manager, state } = useSession();
  const owner = state.user?.id,
    generation = state.entryRevision;
  const preset = categories.some((c) => c.id === initialCategoryId)
    ? initialCategoryId!
    : "";
  const [step, setStep] = useState(preset ? 1 : 0),
    [categoryId, setCategoryId] = useState(preset);
  const [selected, setSelected] = useState<CreateServiceInput[]>([]);
  const [custom, setCustom] = useState(false);
  const [customDrafts, setCustomDrafts] = useState<
    Record<string, { title: string; description?: string }>
  >({});
  const customTitle = customDrafts[categoryId]?.title ?? "",
    customDescription = customDrafts[categoryId]?.description;
  const setCustomTitle = (title: string) =>
    setCustomDrafts((old) => ({
      ...old,
      [categoryId]: { ...old[categoryId], title },
    }));
  const setCustomDescription = (description: string) =>
    setCustomDrafts((old) => ({
      ...old,
      [categoryId]: { ...(old[categoryId] ?? { title: "" }), description },
    }));
  function clearCustom() {
    setCustomDrafts((old) => {
      const copy = { ...old };
      delete copy[categoryId];
      return copy;
    });
  }
  const unfinishedCategory = Object.keys(customDrafts).find(
    (id) =>
      customDrafts[id].title !== "" ||
      customDrafts[id].description !== undefined,
  );
  const notice = useProviderNotice("services", false);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [uncertain, setUncertain] = useState(false);
  const [saved, setSaved] = useState<ServicesBatchResult | null>(null);
  const [known, setKnown] = useState(profile.services);
  const inFlight = useRef(false),
    intent = useRef<CreateServiceInput[] | null>(null);
  const category = categories.find((c) => c.id === categoryId);
  const suggestions = serviceSuggestions(category?.slug ?? "");
  const existing = new Set(
    known.map((s) => serviceIdentity(s.categoryId, s.title)),
  );
  const dirty =
    !saved && (selected.length > 0 || unfinishedCategory !== undefined);
  const exit = useFormExit(dirty, busy, "/provider/services");
  const disabled = busy || uncertain;
  function toggle(service: CreateServiceInput) {
    if (disabled) return;
    const key = serviceIdentity(service.categoryId, service.title);
    if (
      selected.length >= 50 &&
      !selected.some((s) => serviceIdentity(s.categoryId, s.title) === key)
    ) {
      setError("Selecione no máximo 50 serviços por vez.");
      return;
    }
    setSelected((old) =>
      old.some((s) => serviceIdentity(s.categoryId, s.title) === key)
        ? old.filter((s) => serviceIdentity(s.categoryId, s.title) !== key)
        : old.length < 50
          ? [...old, service]
          : old,
    );
  }
  // Suggestions of the open category that can still be chosen (not yet registered).
  const selectable = suggestions.filter(
    (s) => !existing.has(serviceIdentity(categoryId, s.title)),
  );
  const isChosen = (title: string) =>
    selected.some(
      (v) =>
        serviceIdentity(v.categoryId, v.title) ===
        serviceIdentity(categoryId, title),
    );
  const chosenHere = selectable.filter((s) => isChosen(s.title)).length;
  const allChosen = selectable.length > 0 && chosenHere === selectable.length;
  function toggleAll() {
    if (disabled) return;
    const keys = new Set(
      selectable.map((s) => serviceIdentity(categoryId, s.title)),
    );
    if (allChosen) {
      setSelected((old) =>
        old.filter((s) => !keys.has(serviceIdentity(s.categoryId, s.title))),
      );
      return;
    }
    const missing = selectable
      .filter((s) => !isChosen(s.title))
      .map((s) => ({ categoryId, ...s }));
    const room = Math.max(0, 50 - selected.length);
    if (missing.length > room)
      setError("Selecione no máximo 50 serviços por vez.");
    setSelected((old) => [...old, ...missing.slice(0, room)]);
  }
  function addCustom() {
    const title = customTitle.trim();
    const key = serviceIdentity(categoryId, title);
    if (!category || title.length < 2 || title.length > 120) {
      setError("Informe um nome de 2 a 120 caracteres para o outro serviço.");
      return;
    }
    if (
      existing.has(key) ||
      selected.some((s) => serviceIdentity(s.categoryId, s.title) === key)
    ) {
      setError("Esse serviço já está cadastrado ou selecionado.");
      return;
    }
    if (selected.length >= 50) {
      setError("Selecione no máximo 50 serviços por vez.");
      return;
    }
    setSelected((old) => [
      ...old,
      {
        categoryId,
        title,
        description:
          customDescription ??
          `Realizo ${title.toLocaleLowerCase("pt-BR")} conforme a necessidade e o escopo combinado com o cliente.`,
      },
    ]);
    clearCustom();
    setCustom(false);
    setError("");
  }
  function review() {
    if (unfinishedCategory !== undefined) {
      setCategoryId(unfinishedCategory);
      setCustom(true);
      setStep(1);
      setError(
        "Adicione o outro serviço à seleção ou limpe seus campos antes de revisar.",
      );
      return;
    }
    setError("");
    setStep(2);
  }
  async function save() {
    if (inFlight.current || !selected.length) return;
    if (selected.some((s) => (s.description?.length ?? 0) > 1000)) {
      setError("Cada descrição aceita até 1000 caracteres.");
      return;
    }
    intent.current ??= selected.map((s) => ({
      ...s,
      description: s.description?.trim() || null,
    }));
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await api.createServicesBatch({
        services: intent.current,
      });
      if (
        manager.state.user?.id !== owner ||
        manager.state.entryRevision !== generation
      )
        return;
      setSaved(result);
      setKnown((old) => [...old, ...result.items]);
      setUncertain(false);
      intent.current = null;
      notice.success("services", "Serviços salvos.");
      // First setup goes straight to the cities; otherwise back to the list.
      if (!profile.areas.length)
        exit.replace({
          pathname: "/provider/areas/edit",
          params: { after: "services" },
        });
      else exit.finish();
    } catch (e) {
      if (
        manager.state.user?.id !== owner ||
        manager.state.entryRevision !== generation
      )
        return;
      setError(
        e instanceof Error ? e.message : "Não foi possível salvar os serviços.",
      );
      const unknown =
        !(e instanceof AuthFailure) || e.status === 0 || e.status >= 500;
      setUncertain(unknown);
      if (!unknown) intent.current = null;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <ScreenContainer>
      <ProviderHeader
        title={saved ? "Serviços salvos" : "Adicionar serviço"}
        topic="service-form"
        back
        onBack={exit.leave}
      />
      {saved ? (
        <Feedback error={false} message="Serviços salvos." />
      ) : (
        <>
          <Text style={ui.small}>
            Categoria → Serviços → Descrições → Salvar
          </Text>
          <Text accessibilityLiveRegion="polite" style={ui.section}>
            {selected.length} serviços selecionados
          </Text>
          {step === 0 && (
            <>
              <Text style={ui.section}>Qual tipo de serviço você oferece?</Text>
              <View accessibilityRole="radiogroup">
                {categories.map((c) => (
                  <Pressable
                    key={c.id}
                    accessibilityRole="radio"
                    accessibilityLabel={c.name}
                    accessibilityState={{
                      checked: c.id === categoryId,
                      disabled,
                    }}
                    disabled={disabled}
                    onPress={() => {
                      setCategoryId(c.id);
                      setCustom(false);
                    }}
                    style={[
                      ui.card,
                      {
                        minHeight: 48,
                        backgroundColor:
                          c.id === categoryId
                            ? theme.colors.pale
                            : theme.colors.surface,
                      },
                    ]}
                  >
                    <Text style={ui.text}>{c.name}</Text>
                  </Pressable>
                ))}
              </View>
              {!categories.length && (
                <Feedback message="Nenhuma categoria disponível. Tente novamente mais tarde." />
              )}
              <PrimaryButton
                title="Escolher serviços"
                disabled={!category || disabled}
                onPress={() => setStep(1)}
              />
              {!!selected.length && (
                <TextButton title="Revisar descrições" onPress={review} />
              )}
            </>
          )}
          {step === 1 && (
            <>
              <Text style={ui.section}>
                {category?.name} · escolha quantos serviços quiser
              </Text>
              {selectable.length > 1 && (
                <CheckOption
                  label={allChosen ? "Desmarcar todos" : "Marcar todos"}
                  hint={`${chosenHere} de ${selectable.length} serviços de ${category?.name ?? "esta categoria"} marcados`}
                  checked={allChosen}
                  mixed={!allChosen && chosenHere > 0}
                  disabled={disabled}
                  strong
                  onPress={toggleAll}
                />
              )}
              {suggestions.map((s) => {
                const key = serviceIdentity(categoryId, s.title),
                  registered = existing.has(key);
                return (
                  <CheckOption
                    key={key}
                    label={s.title}
                    checked={isChosen(s.title)}
                    disabled={disabled || registered}
                    hint={
                      registered
                        ? "Já cadastrado · edite na lista de serviços"
                        : undefined
                    }
                    onPress={() => toggle({ categoryId, ...s })}
                  />
                );
              })}
              <TextButton
                title="Outro serviço"
                disabled={disabled}
                onPress={() => setCustom((v) => !v)}
              />
              {(custom || !suggestions.length) && (
                <>
                  <OminiInput
                    wrap
                    label="Nome do outro serviço"
                    accessibilityLabel="Título do serviço"
                    value={customTitle}
                    onChangeText={setCustomTitle}
                    maxLength={120}
                    editable={!disabled}
                  />
                  <OminiInput
                    label="Descrição (opcional)"
                    accessibilityLabel="Descrição do serviço"
                    multiline
                    maxLength={1000}
                    value={customDescription ?? ""}
                    onChangeText={setCustomDescription}
                    editable={!disabled}
                  />
                  <PrimaryButton
                    secondary
                    title="Adicionar à seleção"
                    disabled={disabled}
                    onPress={addCustom}
                  />
                  {(customTitle !== "" || customDescription !== undefined) && (
                    <TextButton
                      title="Limpar campos do outro serviço"
                      disabled={disabled}
                      onPress={clearCustom}
                    />
                  )}
                </>
              )}
              <PrimaryButton
                title="Revisar descrições"
                disabled={!selected.length || disabled}
                onPress={review}
              />
              <TextButton
                title="Escolher outra categoria"
                disabled={disabled}
                onPress={() => setStep(0)}
              />
            </>
          )}
          {step === 2 && (
            <>
              <Text style={ui.text}>
                Confira os serviços e personalize cada descrição. Você pode
                apagar a sugestão.
              </Text>
              {selected.map((s, i) => (
                <View
                  style={ui.card}
                  key={serviceIdentity(s.categoryId, s.title)}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "flex-start",
                      gap: theme.space.sm,
                    }}
                  >
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={ui.section}>{s.title}</Text>
                      <Text style={ui.small}>
                        {categories.find((c) => c.id === s.categoryId)?.name}
                      </Text>
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Remover ${s.title}`}
                      accessibilityState={{ disabled }}
                      disabled={disabled}
                      onPress={() =>
                        setSelected((old) => old.filter((_, n) => n !== i))
                      }
                      style={({ pressed }) => ({
                        flexDirection: "row",
                        alignItems: "center",
                        gap: theme.space.xxs,
                        minHeight: 40,
                        paddingHorizontal: theme.space.sm,
                        borderRadius: theme.radii.pill,
                        borderWidth: 1,
                        borderColor: theme.colors.danger,
                        backgroundColor: theme.colors.dangerSurface,
                        opacity: disabled ? 0.5 : pressed ? 0.7 : 1,
                      })}
                    >
                      <Ionicons
                        name="trash-outline"
                        size={18}
                        color={theme.colors.danger}
                        accessible={false}
                      />
                      <Text
                        style={{
                          fontFamily: theme.fonts.semibold,
                          fontSize: theme.type.small,
                          color: theme.colors.danger,
                        }}
                      >
                        Remover
                      </Text>
                    </Pressable>
                  </View>
                  <OminiInput
                    label="Descrição (opcional)"
                    accessibilityLabel={`Descrição de ${s.title}`}
                    multiline
                    maxLength={1000}
                    value={s.description ?? ""}
                    editable={!disabled}
                    onChangeText={(description) =>
                      setSelected((old) =>
                        old.map((v, n) =>
                          n === i ? { ...v, description } : v,
                        ),
                      )
                    }
                  />
                </View>
              ))}
              <PrimaryButton
                title="Salvar serviços selecionados"
                loading={busy}
                disabled={!selected.length}
                onPress={() => void save()}
              />
              <TextButton
                title="Adicionar outra categoria"
                disabled={disabled}
                onPress={() => setStep(0)}
              />
              <TextButton
                title="Voltar aos serviços"
                disabled={disabled}
                onPress={() => setStep(1)}
              />
              {uncertain && (
                <Text style={ui.small}>
                  A resposta não foi confirmada. Toque em salvar novamente para
                  conferir o mesmo lote. Não serão sobrescritos serviços já
                  registrados.
                </Text>
              )}
            </>
          )}
          {!!error && <Feedback message={error} />}
          <TextButton title="Cancelar" disabled={busy} onPress={exit.leave} />
        </>
      )}
      {exit.dialog}
    </ScreenContainer>
  );
}
