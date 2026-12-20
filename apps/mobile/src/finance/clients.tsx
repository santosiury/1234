import { useCallback, useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { randomUUID } from "expo-crypto";
import {
  FINANCE_CLIENT_NAME_MAX,
  cleanFinanceDocument,
  financeClientProblems,
  financeDocumentKind,
  financeDocumentProblem,
  formatFinanceDocument,
  normalizeFinanceText,
  type FinanceClient,
  type FinanceDocumentKind,
} from "@omini/shared";
import { AuthFailure } from "../auth/api";
import { useRemote } from "../marketplace/hooks";
import { OminiInput, PrimaryButton, TextButton, ui } from "../components/ui";
import { theme } from "../theme";
import { Choices, FieldError, SelectField, Sheet, useFinanceApi } from "./components";

/** "CPF 529.982.247-25" / "CNPJ 12.ABC.345/01DE-35", or nothing. */
export function documentText(document: string | null) {
  if (!document) return "";
  const kind = financeDocumentKind(document);
  return kind ? `${kind} ${formatFinanceDocument(document, kind)}` : "";
}

type DocumentChoice = FinanceDocumentKind | "NONE";

/**
 * "Cadastrar cliente" (or "Editar cliente") in a window: name and,
 * optionally, CPF or CNPJ. Never a phone number or address.
 */
export function ClientSheet({
  visible,
  client,
  suggestedName = "",
  onClose,
  onSaved,
}: {
  visible: boolean;
  /** Editing this client; otherwise a new one. */
  client?: FinanceClient;
  /** A new client starts with this name (e.g. the one typed before). */
  suggestedName?: string;
  onClose: () => void;
  onSaved: (client: FinanceClient) => void;
}) {
  const api = useFinanceApi();
  const [name, setName] = useState("");
  const [choice, setChoice] = useState<DocumentChoice>("NONE");
  const [document, setDocument] = useState("");
  const [problems, setProblems] = useState<{ name?: string; document?: string }>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  /** One key per distinct payload: a retry of the same data never duplicates. */
  const pending = useRef<{ body: string; key: string } | null>(null);
  // Every time the window opens it starts from the client (or the suggestion).
  useEffect(() => {
    if (!visible) return;
    setName(client?.name ?? suggestedName);
    const kind = client?.document ? financeDocumentKind(client.document) : null;
    setChoice(kind ?? "NONE");
    setDocument(client?.document ?? "");
    setProblems({});
    setError("");
  }, [visible, client, suggestedName]);
  async function save() {
    const input = {
      name: normalizeFinanceText(name),
      document: choice === "NONE" ? null : cleanFinanceDocument(document) || null,
    };
    const found = financeClientProblems(input);
    if (choice !== "NONE") {
      const problem = input.document
        ? financeDocumentProblem(input.document, choice)
        : choice === "CPF"
          ? "Digite o CPF ou marque “Não informar”."
          : "Digite o CNPJ ou marque “Não informar”.";
      if (problem) found.document = problem;
      else delete found.document;
    }
    setProblems(found);
    if (found.name || found.document) {
      setError("Confira os campos destacados.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      let saved: FinanceClient;
      if (client) saved = await api.updateClient(client.id, client.version, input.name, input.document);
      else {
        const body = JSON.stringify(input);
        if (pending.current?.body !== body) pending.current = { body, key: randomUUID() };
        saved = await api.createClient(pending.current.key, input.name, input.document);
        pending.current = null;
      }
      onSaved(saved);
    } catch (cause) {
      if (cause instanceof AuthFailure && cause.code === "CLIENT_DOCUMENT_TAKEN")
        setProblems({ document: cause.message });
      else if (cause instanceof AuthFailure && cause.code === "VALIDATION_ERROR" && cause.details) {
        const details = cause.details as { problems?: { name?: string; document?: string } };
        if (details.problems) setProblems(details.problems);
      }
      setError(cause instanceof Error ? cause.message : "Não foi possível salvar. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }
  const cpf = choice === "CPF";
  return (
    <Sheet
      visible={visible}
      title={client ? "Editar cliente" : "Cadastrar cliente"}
      onClose={onClose}
      footer={
        <View style={{ gap: theme.space.xs }}>
          {error ? <FieldError message={error} /> : null}
          <PrimaryButton
            title={client ? "Salvar alterações" : "Salvar cliente"}
            icon="checkmark"
            loading={busy}
            disabled={busy}
            onPress={save}
          />
        </View>
      }
    >
      <View style={{ gap: theme.space.sm }}>
        <View style={{ gap: theme.space.xs }}>
          <OminiInput
            wrap
            label="Nome do cliente"
            placeholder="Ex.: Maria Souza"
            value={name}
            maxLength={FINANCE_CLIENT_NAME_MAX}
            onChangeText={(value) => {
              setName(value);
              setProblems((current) => ({ ...current, name: undefined }));
              setError("");
            }}
            error={!!problems.name}
            hint="Como você chama o cliente. É o nome que aparece nos recibos."
          />
          {problems.name && <FieldError message={problems.name} />}
        </View>
        <Choices
          label="CPF ou CNPJ (opcional)"
          value={choice}
          options={[
            { value: "CPF" as const, label: "CPF (pessoa)", icon: "person-outline" as const },
            { value: "CNPJ" as const, label: "CNPJ (empresa)", icon: "business-outline" as const },
            { value: "NONE" as const, label: "Não informar" },
          ]}
          onChange={(next) => {
            if (next === choice) return;
            setChoice(next);
            setDocument("");
            setProblems((current) => ({ ...current, document: undefined }));
            setError("");
          }}
        />
        {choice === "NONE" ? (
          <Text style={ui.small}>
            Você pode colocar o CPF ou o CNPJ depois, quando precisar fazer um recibo.
          </Text>
        ) : (
          <View style={{ gap: theme.space.xs }}>
            <OminiInput
              label={cpf ? "CPF" : "CNPJ"}
              placeholder={cpf ? "000.000.000-00" : "00.000.000/0000-00"}
              value={formatFinanceDocument(document, choice)}
              maxLength={cpf ? 14 : 18}
              keyboardType={cpf ? "number-pad" : "default"}
              autoCapitalize="characters"
              autoCorrect={false}
              onChangeText={(value) => {
                setDocument(cleanFinanceDocument(value).slice(0, cpf ? 11 : 14));
                setProblems((current) => ({ ...current, document: undefined }));
                setError("");
              }}
              error={!!problems.document}
              hint={
                cpf
                  ? "Só os números. Serve para fazer recibos."
                  : "Números (e letras, nos CNPJs novos). Serve para fazer recibos."
              }
            />
            {problems.document && <FieldError message={problems.document} />}
          </View>
        )}
        <Text style={ui.small}>
          Fica só no seu controle. Não guarde telefone nem endereço do cliente aqui.
        </Text>
      </View>
    </Sheet>
  );
}

/**
 * "Cliente" of an income: a list of registered clients that drops down, with
 * "Cadastrar novo cliente" at the end. With none registered yet, it offers to
 * register the first one. A name that came from an app request (or was typed
 * before clients existed) still shows, and can become a registered client.
 */
export function ClientField({
  clientId,
  clientName,
  required = false,
  onChange,
  error,
}: {
  clientId: string | null;
  clientName: string;
  /** A new outside service is named by its client: then it must be chosen. */
  required?: boolean;
  onChange: (clientId: string | null, clientName: string) => void;
  error?: string;
}) {
  const label = required ? "Cliente" : "Cliente (opcional)";
  const api = useFinanceApi();
  const result = useRemote(useCallback(() => api.clients(), [api]), true);
  const [creating, setCreating] = useState(false);
  const [extra, setExtra] = useState<FinanceClient[]>([]);
  const loaded = result.data;
  // A client registered here shows at once, before the list reloads.
  const clients = loaded
    ? [...loaded, ...extra.filter((c) => !loaded.some((other) => other.id === c.id))].sort((a, b) =>
        a.name.localeCompare(b.name, "pt-BR"),
      )
    : null;
  const loose = !clientId && clientName.trim() ? clientName.trim() : "";
  const sheet = (
    <ClientSheet
      visible={creating}
      suggestedName={loose}
      onClose={() => setCreating(false)}
      onSaved={(client) => {
        setExtra((current) => [...current, client]);
        setCreating(false);
        onChange(client.id, client.name);
      }}
    />
  );
  if (!clients)
    return result.error ? (
      <View style={{ gap: theme.space.xs }}>
        <FieldError message={result.error} />
        <TextButton title="Tentar novamente" icon="refresh" onPress={result.reload} />
      </View>
    ) : (
      <Text style={ui.small}>Carregando clientes…</Text>
    );
  if (clients.length === 0)
    return (
      <View style={{ gap: theme.space.xs }}>
        <Text style={{ fontFamily: theme.fonts.semibold, fontSize: theme.type.small, color: theme.colors.ink }}>
          {label}
        </Text>
        {loose ? (
          <Text style={[ui.text, { color: theme.colors.ink }]}>{loose}</Text>
        ) : (
          <Text style={ui.small}>
            Você ainda não cadastrou clientes. Cadastre uma vez e depois é só escolher na lista.
          </Text>
        )}
        <PrimaryButton
          title={loose ? `Cadastrar ${loose} como cliente` : "Cadastrar cliente"}
          icon="person-add-outline"
          secondary
          onPress={() => setCreating(true)}
        />
        {error && <FieldError message={error} />}
        {sheet}
      </View>
    );
  return (
    <View style={{ gap: theme.space.xs }}>
      <SelectField
        label={label}
        placeholder="Toque para escolher o cliente"
        search="Procurar cliente pelo nome"
        values={clientId ? [clientId] : loose ? [] : ["NONE"]}
        display={loose}
        options={[
          { value: "NONE", label: "Sem cliente" },
          ...clients.map((c) => ({
            value: c.id,
            label: c.name,
            detail: documentText(c.document) || undefined,
          })),
        ]}
        onChange={([value]) => {
          if (value === "NONE") onChange(null, "");
          else {
            const client = clients.find((c) => c.id === value);
            if (client) onChange(client.id, client.name);
          }
        }}
        footer={(close) => (
          <PrimaryButton
            title="Cadastrar novo cliente"
            icon="person-add-outline"
            secondary
            onPress={() => {
              close();
              setCreating(true);
            }}
          />
        )}
        error={error}
      />
      {loose ? (
        <TextButton
          title={`Cadastrar ${loose} como cliente`}
          icon="person-add-outline"
          onPress={() => setCreating(true)}
        />
      ) : null}
      {sheet}
    </View>
  );
}
