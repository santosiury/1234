import { useEffect, useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import {
  RECOVERY_MESSAGE,
  IDENTITY_COOLDOWN_MS,
  normalizeAccountEmail,
  passwordProblem,
  type IdentityStatus,
} from "@omini/shared";
import {
  Header,
  ScreenContainer,
  OminiInput,
  PrimaryButton,
  Feedback,
  ui,
} from "../components/ui";
import { AuthFailure } from "./api";
import { IdentityApi, type VerificationKind } from "./identity-api";
import { useSession } from "./session";
import { PasswordInput } from "../components/PasswordInput";
const safeError = (e: unknown) =>
  e instanceof AuthFailure
    ? e.message
    : "Não foi possível concluir. Verifique a conexão e tente novamente.";
function useIdentityScope() {
  const { state, manager } = useSession();
  const key = `${state.user?.id ?? "guest"}:${state.entryRevision ?? 0}`;
  const alive = useRef(true);
  const current = useRef(key);
  current.current = key;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  return {
    state,
    manager,
    key,
    valid: (owner: string) => alive.current && current.current === owner,
  };
}
export function AccessRecoveryScreen({ reset = false }: { reset?: boolean }) {
  const { state } = useSession();
  return (
    <RecoveryFields
      key={`${reset}:${state.user?.id ?? "guest"}:${state.entryRevision ?? 0}`}
      reset={reset}
    />
  );
}
function RecoveryFields({ reset = false }: { reset?: boolean }) {
  const scope = useIdentityScope();
  const [stage, setStage] = useState(reset),
    [email, setEmail] = useState(""),
    [code, setCode] = useState(""),
    [password, setPassword] = useState(""),
    [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [done, setDone] = useState(false),
    [error, setError] = useState(false);
  const lock = useRef(false);
  const retryAt = useRef(0),
    [wait, setWait] = useState(0);
  useEffect(() => {
    const timer = setInterval(
      () =>
        setWait(Math.max(0, Math.ceil((retryAt.current - Date.now()) / 1000))),
      1000,
    );
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    setCode("");
    setPassword("");
    setConfirmation("");
    setMessage("");
  }, [scope.key]);
  async function submit() {
    if (lock.current) return;
    if (!stage && wait > 0) return;
    if (stage && password !== confirmation) {
      setError(true);
      setMessage("As senhas não são iguais. Confira a confirmação da senha.");
      return;
    }
    if (!normalizeAccountEmail(email)) {
      setError(true);
      setMessage("Digite o e-mail da sua conta, por exemplo: nome@gmail.com.");
      return;
    }
    if (stage && !/^\d{6}$/.test(code)) {
      setError(true);
      setMessage("Digite os 6 números do código que chegou no seu e-mail.");
      return;
    }
    const problem = stage ? passwordProblem(password, [email]) : null;
    if (problem) {
      setError(true);
      setMessage(problem);
      return;
    }
    lock.current = true;
    setBusy(true);
    setMessage("");
    const owner = scope.key;
    try {
      if (stage) await IdentityApi.reset(email, code, password);
      else await IdentityApi.recover(email);
      if (!scope.valid(owner)) return;
      setError(false);
      setMessage(
        stage
          ? "Pronto! Sua senha foi trocada. Agora entre com a senha nova."
          : `${RECOVERY_MESSAGE} Olhe também a caixa de spam.`,
      );
      if (!stage) {
        retryAt.current = Date.now() + IDENTITY_COOLDOWN_MS;
        setWait(IDENTITY_COOLDOWN_MS / 1000);
        // The next step is always typing the code, so go straight to it.
        setStage(true);
      }
      if (stage) {
        setDone(true);
        setCode("");
        setPassword("");
        setConfirmation("");
      }
    } catch (e) {
      if (scope.valid(owner)) {
        if (e instanceof AuthFailure && e.status === 429) {
          const seconds = e.retryAfterSeconds ?? 60;
          retryAt.current = Date.now() + seconds * 1000;
          setWait(seconds);
        }
        setError(true);
        setMessage(safeError(e));
      }
    } finally {
      lock.current = false;
      if (scope.valid(owner)) setBusy(false);
    }
  }
  if (scope.state.user) return <Redirect href="/account" />;
  return (
    <ScreenContainer>
      <Header
        back
        title={stage ? "Criar nova senha" : "Esqueci minha senha"}
        subtitle={
          done
            ? "Sua senha nova já está valendo."
            : stage
              ? "Passo 2 de 2: digite o código do e-mail e a senha nova."
              : "Passo 1 de 2: vamos mandar um código de 6 números para o seu e-mail."
        }
      />
      {!done && (
        <>
          <OminiInput
            label="E-mail da conta"
            accessibilityLabel="E-mail da conta"
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={254}
            editable={!busy}
          />
          {stage && (
            <>
              <OminiInput
                label="Código de 6 números"
                accessibilityLabel="Código de 6 números"
                value={code}
                onChangeText={(v) => setCode(v.replace(/\D/g, "").slice(0, 6))}
                keyboardType="number-pad"
                textContentType="oneTimeCode"
                autoComplete="one-time-code"
                maxLength={6}
                editable={!busy}
                hint="Ele chega no e-mail da conta e vale por 15 minutos."
              />
              <PasswordInput
                label="Nova senha"
                accessibilityLabel="Nova senha"
                value={password}
                onChangeText={setPassword}
                newPassword
                editable={!busy}
                hint="Pelo menos 8 letras. Uma frase fácil de lembrar é o melhor, como “casa amarela no morro”."
              />
              <PasswordInput
                label="Confirmar nova senha"
                accessibilityLabel="Confirmar nova senha"
                value={confirmation}
                onChangeText={setConfirmation}
                newPassword
                confirmation
                editable={!busy}
              />
            </>
          )}
          <PrimaryButton
            title={
              stage
                ? "Salvar nova senha"
                : wait
                  ? `Aguarde ${wait}s para enviar de novo`
                  : "Enviar código"
            }
            disabled={!stage && wait > 0}
            loading={busy}
            onPress={() => void submit()}
          />
          {!stage && (
            <PrimaryButton
              secondary
              title="Já tenho um código"
              disabled={busy}
              onPress={() => {
                setStage(true);
                setMessage("");
              }}
            />
          )}
          {stage && (
            <PrimaryButton
              secondary
              title="Não recebi o código"
              disabled={busy}
              onPress={() => {
                setStage(false);
                setCode("");
                setPassword("");
                setConfirmation("");
                setMessage("");
              }}
            />
          )}
        </>
      )}
      {!!message && <Feedback message={message} error={error} />}
      <PrimaryButton
        secondary={!done}
        title={done ? "Entrar com a senha nova" : "Voltar ao login"}
        disabled={busy}
        onPress={() => router.replace("/login")}
      />
    </ScreenContainer>
  );
}
export function VerificationSummary() {
  const scope = useIdentityScope();
  const api = useMemo(
    () => new IdentityApi(scope.manager),
    [scope.manager, scope.key],
  );
  const [value, setValue] = useState<IdentityStatus | null>(null),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const enabled = scope.state.user?.identityAvailable === true;
  useEffect(() => {
    let active = true;
    setValue(null);
    setMessage("");
    if (!enabled) {
      setBusy(false);
      return;
    }
    setBusy(true);
    void api
      .status()
      .then((v) => {
        if (active) setValue(v);
      })
      .catch((e) => {
        if (active) setMessage(safeError(e));
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [api, enabled]);
  return (
    <View style={ui.card}>
      <Text style={ui.section}>Segurança dos contatos</Text>
      {busy && <Text style={ui.small}>Consultando verificação…</Text>}
      {!enabled && (
        <Text style={ui.small}>
          A verificação de contatos ainda não está disponível. Sua conta
          continua utilizável.
        </Text>
      )}
      {value && (
        <>
          <Text style={ui.text}>
            E-mail: {value.emailVerified ? "verificado" : "não verificado"}
          </Text>
          <Text style={ui.text}>
            Celular:{" "}
            {value.phoneVerified
              ? "verificado"
              : value.smsDeliveryAvailable
                ? "não verificado"
                : "confirmação por SMS em breve"}
          </Text>
          {!value.phoneVerified && !value.smsDeliveryAvailable && (
            <Text style={ui.small}>
              Você não precisa fazer nada agora. Seu celular continua
              funcionando para os contatos pelo WhatsApp.
            </Text>
          )}
          {!value.emailDeliveryAvailable && !value.emailVerified && (
            <Text style={ui.small}>
              A confirmação do e-mail ainda não está disponível. Sua conta
              continua funcionando normalmente.
            </Text>
          )}
          {(["email", "phone"] as const)
            .filter((kind) =>
              kind === "email"
                ? value.emailDeliveryAvailable && !value.emailVerified
                : value.smsDeliveryAvailable && !value.phoneVerified,
            )
            .map((kind) => (
              <PrimaryButton
                key={kind}
                secondary
                title={
                  kind === "email"
                    ? "Verificar meu e-mail"
                    : "Verificar meu celular"
                }
                onPress={() =>
                  router.push({ pathname: "/verify-contact", params: { kind } })
                }
              />
            ))}
        </>
      )}
      {!!message && <Feedback message={message} />}
    </View>
  );
}
export function VerifyContactScreen() {
  const params = useLocalSearchParams(),
    kind: VerificationKind = params.kind === "phone" ? "phone" : "email";
  const { state } = useSession();
  return (
    <VerifyContactFields
      key={`${kind}:${state.user?.id ?? "guest"}:${state.entryRevision ?? 0}`}
      kind={kind}
    />
  );
}
function VerifyContactFields({ kind }: { kind: VerificationKind }) {
  const scope = useIdentityScope();
  const api = useMemo(
    () => new IdentityApi(scope.manager),
    [scope.manager, scope.key],
  );
  const [value, setValue] = useState<IdentityStatus | null>(null),
    [code, setCode] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [wait, setWait] = useState(0);
  const lock = useRef(false),
    until = useRef(0);
  useEffect(() => {
    let active = true;
    setValue(null);
    setCode("");
    setMessage("");
    until.current = 0;
    setWait(0);
    void api
      .status()
      .then((v) => {
        if (active) setValue(v);
      })
      .catch((e) => {
        if (active) setMessage(safeError(e));
      });
    const timer = setInterval(() => {
      if (active)
        setWait(Math.max(0, Math.ceil((until.current - Date.now()) / 1000)));
    }, 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [api, kind]);
  const available =
    kind === "email"
      ? value?.emailDeliveryAvailable
      : value?.smsDeliveryAvailable;
  const verified =
    kind === "email" ? value?.emailVerified : value?.phoneVerified;
  async function act(confirm: boolean) {
    if (lock.current) return;
    if (confirm && !/^\d{6}$/.test(code)) {
      setMessage("Informe o código de seis dígitos.");
      return;
    }
    const owner = scope.key;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      if (confirm) {
        const next = await api.confirm(kind, code);
        if (!scope.valid(owner)) return;
        setValue(next);
        setCode("");
        setMessage("Contato verificado com sucesso.");
      } else {
        await api.request(kind);
        if (!scope.valid(owner)) return;
        until.current = Date.now() + IDENTITY_COOLDOWN_MS;
        setWait(IDENTITY_COOLDOWN_MS / 1000);
        setMessage(
          "Código aceito pelo serviço de envio. Confira o canal selecionado.",
        );
      }
    } catch (e) {
      if (scope.valid(owner)) {
        if (
          e instanceof AuthFailure &&
          (e.code === "IDENTITY_COOLDOWN" || e.status === 429)
        ) {
          const seconds = e.retryAfterSeconds ?? IDENTITY_COOLDOWN_MS / 1000;
          until.current = Date.now() + seconds * 1000;
          setWait(seconds);
        }
        setMessage(safeError(e));
      }
    } finally {
      lock.current = false;
      if (scope.valid(owner)) setBusy(false);
    }
  }
  if (!scope.state.user)
    return scope.state.status === "loading" ? null : <Redirect href="/login" />;
  return (
    <ScreenContainer>
      <Header
        back
        title={kind === "email" ? "Verificar e-mail" : "Verificar celular"}
      />
      <Text style={ui.text}>
        {verified
          ? "Contato verificado."
          : "Informe o código recebido para comprovar que este contato é seu."}
      </Text>
      {value && !available && (
        <Feedback
          message={`O envio de ${kind === "email" ? "e-mail" : "SMS"} não está configurado. Você pode continuar usando sua conta.`}
        />
      )}
      {!verified && (
        <>
          <PrimaryButton
            title={wait ? `Aguarde ${wait}s para reenviar` : "Solicitar código"}
            disabled={!available || wait > 0 || busy}
            loading={busy}
            onPress={() => void act(false)}
          />
          <OminiInput
            label="Código de seis dígitos"
            accessibilityLabel="Código de verificação"
            value={code}
            onChangeText={setCode}
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            autoComplete="one-time-code"
            maxLength={6}
            editable={!busy}
          />
          <PrimaryButton
            secondary
            title="Confirmar código"
            disabled={!value || busy}
            onPress={() => void act(true)}
          />
        </>
      )}
      {!!message && <Feedback message={message} error={!verified} />}
    </ScreenContainer>
  );
}
