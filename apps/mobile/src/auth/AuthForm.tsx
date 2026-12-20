import { ContactFields, emptyContact } from "../contact/ContactForm";
import {
  normalizeBrazilMobile,
  normalizeAccountEmail,
  passwordProblem,
} from "@omini/shared";
import { PasswordInput } from "../components/PasswordInput";
import { CityPicker } from "../location/CityPicker";
import type { Municipality } from "../location/municipalities";
import { useState, useRef, useEffect } from "react";
import { Switch, Text, View, Pressable } from "react-native";
import { useMode } from "../mode";
import { requestIntent, requestAuthReturn } from "../requests/intent";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { AuthApi, AuthFailure } from "./api";
import { useSession } from "./session";
import type { SuspensionNotice } from "@omini/shared";
import { SuspendedNotice, suspensionOf } from "../moderation/suspension";
import {
  Header,
  PrimaryButton,
  ScreenContainer,
  OminiInput,
  Feedback,
  ui,
} from "../components/ui";
import { theme } from "../theme";
export function AuthForm({ register = false }: { register?: boolean }) {
  const { state } = useSession();
  return (
    <AuthFormFields
      key={`${register}:${state.user?.id ?? "guest"}:${state.entryRevision ?? 0}`}
      register={register}
    />
  );
}
function AuthFormFields({ register = false }: { register?: boolean }) {
  const { manager, state } = useSession();
  const { mode, setMode, setCatalogSource } = useMode();
  const [remember, setRemember] = useState(true);
  const locked = useRef(false),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const intent = requestIntent(useLocalSearchParams());
  const [contact, setContact] = useState(emptyContact);
  const [homeCity, setHomeCity] = useState<Municipality | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [client, setClient] = useState(true);
  const [provider, setProvider] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [created, setCreated] = useState(false);
  // The new credentials stay in memory only, and only until "Entrar na conta",
  // so the person is not asked to type them again right after signing up.
  const pending = useRef<{ email: string; password: string } | null>(null);
  const [enterable, setEnterable] = useState(false);
  const [suspension, setSuspension] = useState<SuspensionNotice | null>(null);
  async function submit() {
    if (locked.current) return;
    const normalized = normalizeAccountEmail(email);
    if (register && password !== confirmation) {
      setMessage("As senhas não são iguais. Confira a confirmação da senha.");
      return;
    }
    const problem = register ? passwordProblem(password, [email, name]) : null;
    if (problem) {
      setMessage(problem);
      return;
    }
    if (
      !normalized ||
      !password ||
      password.length > 128 ||
      (register &&
        (name.trim().length < 2 ||
          password.length < 8 ||
          !/\S/.test(password) ||
          (!client && !provider)))
    ) {
      setMessage(
        "Confira o e-mail, o nome, os perfis e a senha. No cadastro, use de 8 a 128 caracteres.",
      );
      return;
    }
    if (register && client && !homeCity) {
      setMessage("Selecione na lista a cidade onde você mora.");
      return;
    }
    if (
      register &&
      (!normalizeBrazilMobile(contact.phone) ||
        (client && !contact.shareContact))
    ) {
      setMessage(
        client
          ? "Informe um celular válido com DDD e autorize o compartilhamento após o aceite."
          : "Informe um celular válido com DDD.",
      );
      return;
    }
    setBusy(true);
    locked.current = true;
    setMessage("");
    try {
      if (register) {
        await new AuthApi().register({
          registrationVersion: 2,
          ...(client && homeCity
            ? { homeCity: { municipalityCode: homeCity.id } }
            : {}),
          contact: {
            ...contact,
            shareContact: client && contact.shareContact,
            phone: normalizeBrazilMobile(contact.phone)!,
          },
          displayName: name.trim(),
          email: normalized,
          password,
          profiles: [
            ...(client ? ["client" as const] : []),
            ...(provider ? ["provider" as const] : []),
          ],
        });
        if (!alive.current) return;
        pending.current = { email: normalized, password };
        setEnterable(true);
        setPassword("");
        setConfirmation("");
        setCreated(true);
      } else {
        await manager.login(normalized, password, remember);
        if (alive.current) setPassword("");
      }
    } catch (error) {
      const suspended = suspensionOf(error);
      if (alive.current && suspended) {
        setPassword("");
        setSuspension(suspended);
      } else if (alive.current)
        setMessage(
          error instanceof AuthFailure
            ? error.message
            : "Não foi possível concluir. Verifique a conexão e tente novamente.",
        );
    } finally {
      locked.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function enter() {
    const credentials = pending.current;
    if (locked.current || !credentials) return;
    locked.current = true;
    setBusy(true);
    setMessage("");
    try {
      await manager.login(credentials.email, credentials.password, true);
      pending.current = null;
    } catch (error) {
      // A connection problem can be retried; a refusal sends the person to the login form.
      const retry =
        !(error instanceof AuthFailure) ||
        error.status === 0 ||
        error.status >= 500;
      if (!retry) pending.current = null;
      if (alive.current) {
        setEnterable(retry);
        setMessage(
          error instanceof AuthFailure
            ? error.message
            : "Não foi possível concluir. Verifique a conexão e tente novamente.",
        );
      }
    } finally {
      locked.current = false;
      if (alive.current) setBusy(false);
    }
  }
  if (state.user)
    if (
      manager.entryNeedsLanding &&
      state.user.profiles.provider &&
      state.user.hasProviderServices === false &&
      !Object.keys(intent).length
    )
      return (
        <ScreenContainer>
          <Header
            title="Vamos preparar seu perfil profissional?"
            subtitle="Conte quais serviços você oferece para que os clientes possam encontrar você."
          />
          <PrimaryButton
            title="Cadastrar meus serviços"
            onPress={() => {
              setMode("provider");
              setCatalogSource("real");
              router.replace("/provider/services/edit");
            }}
          />
          <PrimaryButton
            secondary
            title="Configurar mais tarde"
            onPress={() => {
              setMode("provider");
              setCatalogSource("real");
              router.replace("/provider");
            }}
          />
        </ScreenContainer>
      );
  if (state.user)
    return (
      <Redirect
        href={
          requestAuthReturn({ ...intent }) ??
          (mode === "provider"
            ? "/provider"
            : mode === "client"
              ? "/client"
              : "/account")
        }
      />
    );
  if (register && created) {
    const first = name.trim().split(/\s+/)[0];
    return (
      <ScreenContainer>
        <Header
          title={`Boas-vindas, ${first}!`}
          subtitle="Sua conta Omini foi criada. Que bom ter você com a gente."
        />
        <View style={[ui.card, { gap: theme.space.xs }]}>
          <Text style={ui.section}>Próximos passos</Text>
          {client && (
            <Text style={ui.text}>
              Encontre profissionais da sua cidade e peça um serviço.
            </Text>
          )}
          {provider && (
            <Text style={ui.text}>
              Cadastre seus serviços e as regiões que você atende para começar a
              receber pedidos.
            </Text>
          )}
        </View>
        {enterable && (
          <PrimaryButton
            title="Entrar na conta"
            loading={busy}
            onPress={enter}
          />
        )}
        {!!message && <Feedback message={message} error />}
        {!enterable && (
          <PrimaryButton
            title="Ir para o login"
            onPress={() =>
              router.replace({ pathname: "/login", params: { ...intent } })
            }
          />
        )}
      </ScreenContainer>
    );
  }
  if (suspension)
    return (
      <ScreenContainer>
        <Header title="Conta suspensa" back />
        <SuspendedNotice
          notice={suspension}
          onBack={() => setSuspension(null)}
        />
      </ScreenContainer>
    );
  return (
    <ScreenContainer>
      <Header
        title={register ? "Crie sua conta Omini" : "Que bom ter você aqui"}
        subtitle={
          register
            ? "Uma conta para cuidar e oferecer seu talento."
            : "Entre para acessar sua conta."
        }
        back
      />
      {!!state.message && !message && <Feedback message={state.message} />}
      {!created && (
        <>
          {register && (
            <OminiInput
              wrap
              label="Seu nome"
              icon="person-outline"
              accessibilityLabel="Nome"
              value={name}
              onChangeText={setName}
              placeholder="Seu nome"
              maxLength={120}
              autoComplete="name"
              editable={!busy}
            />
          )}
          <OminiInput
            label="E-mail"
            icon="mail-outline"
            accessibilityLabel="E-mail"
            value={email}
            onChangeText={setEmail}
            placeholder="E-mail"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete={register ? "email" : "username"}
            textContentType={register ? "emailAddress" : "username"}
            importantForAutofill="yes"
            maxLength={254}
            editable={!busy}
          />
          <PasswordInput
            label="Senha"
            hint={
              register
                ? "Use de 8 a 128 caracteres. Prefira uma frase exclusiva."
                : undefined
            }
            accessibilityLabel="Senha"
            value={password}
            onChangeText={setPassword}
            placeholder={register ? "Senha: 8 a 128 caracteres" : "Senha"}
            newPassword={register}
            editable={!busy}
          />
          {register && (
            <PasswordInput
              label="Confirmar senha"
              accessibilityLabel="Confirmar senha"
              newPassword
              confirmation
              value={confirmation}
              onChangeText={setConfirmation}
              editable={!busy}
            />
          )}
          {register && (
            <View style={ui.card}>
              <Text style={ui.section}>Uma conta. Seu jeito de usar.</Text>
              {(
                [
                  ["Cliente", "Quero contratar serviços", true, false],
                  ["Prestador", "Quero oferecer serviços", false, true],
                  ["Ambos", "Quero contratar e oferecer serviços", true, true],
                ] as const
              ).map(([title, description, c, p]) => (
                <Pressable
                  key={title}
                  accessibilityRole="radio"
                  accessibilityLabel={title}
                  accessibilityState={{
                    checked: client === c && provider === p,
                    disabled: busy,
                  }}
                  disabled={busy}
                  onPress={() => {
                    setClient(c);
                    setProvider(p);
                  }}
                  style={[
                    ui.card,
                    {
                      minHeight: 44,
                      borderColor:
                        client === c && provider === p
                          ? theme.colors.ink
                          : theme.colors.border,
                    },
                  ]}
                >
                  <Text style={ui.section}>
                    {title}
                    {client === c && provider === p ? " · selecionado" : ""}
                  </Text>
                  <Text style={ui.text}>{description}</Text>
                </Pressable>
              ))}
              <Text style={ui.text}>
                Você pode escolher os dois perfis na mesma conta.
              </Text>
            </View>
          )}
          {register && client && (
            <View style={[ui.card, { gap: theme.space.sm }]}>
              <Text style={ui.section}>Onde você mora?</Text>
              <Text style={ui.text}>
                Vamos mostrar primeiro os profissionais da sua cidade. Em cada
                busca você pode escolher outra.
              </Text>
              <CityPicker
                label="Cidade onde você mora"
                value={homeCity}
                onChange={setHomeCity}
                disabled={busy}
              />
            </View>
          )}
          {register && (
            <ContactFields
              value={contact}
              onChange={setContact}
              disabled={busy}
              showConsent={client}
            />
          )}
          {!register && (
            <View style={ui.row}>
              <Text style={[ui.text, { flex: 1 }]}>
                Manter minha sessão iniciada
              </Text>
              <Switch
                accessibilityLabel="Manter minha sessão iniciada"
                value={remember}
                onValueChange={setRemember}
                disabled={busy}
                trackColor={theme.switch}
              />
            </View>
          )}
          <PrimaryButton
            title={register ? "Criar conta" : "Entrar"}
            loading={busy}
            onPress={submit}
          />
        </>
      )}
      {!!message && <Feedback message={message} error={!created} />}
      {!register && (
        <PrimaryButton
          secondary
          title="Esqueci minha senha"
          disabled={busy}
          onPress={() => {
            setPassword("");
            router.push("/forgot-password");
          }}
        />
      )}
      <PrimaryButton
        secondary
        disabled={busy}
        title={register ? "Já tenho conta · entrar" : "Criar uma conta"}
        onPress={() => {
          setPassword("");
          router.replace({
            pathname: register ? "/login" : "/register",
            params: { ...intent },
          });
        }}
      />
    </ScreenContainer>
  );
}
