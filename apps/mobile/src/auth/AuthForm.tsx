import { ContactFields, emptyContact } from "../contact/ContactForm";
import { normalizeBrazilMobile, normalizeAccountEmail } from "@omini/shared";
import { useState, useRef, useEffect } from "react";
import { Switch, Text, View, Pressable } from "react-native";
import { useMode } from "../mode";
import { requestIntent, requestAuthReturn } from "../requests/intent";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { AuthApi, AuthFailure } from "./api";
import { useSession } from "./session";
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
  const { mode } = useMode();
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
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [client, setClient] = useState(true);
  const [provider, setProvider] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [created, setCreated] = useState(false);
  async function submit() {
    if (locked.current) return;
    const normalized = normalizeAccountEmail(email);
    if (
      !normalized ||
      !password ||
      password.length > 128 ||
      (register &&
        (name.trim().length < 2 ||
          password.length < 12 ||
          !/\S/.test(password) ||
          (!client && !provider)))
    ) {
      setMessage(
        "Confira o e-mail, o nome, os perfis e a senha. No cadastro, use de 12 a 128 caracteres.",
      );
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
        setPassword("");
        setCreated(true);
        setMessage(
          "Se os dados puderem ser utilizados, o cadastro foi criado. Entre com seu e-mail e senha.",
        );
      } else {
        await manager.login(normalized, password, remember);
        if (alive.current) setPassword("");
      }
    } catch (error) {
      if (alive.current)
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
            autoComplete="email"
            maxLength={254}
            editable={!busy}
          />
          <OminiInput
            label="Senha"
            icon="lock-closed-outline"
            hint={
              register
                ? "Use de 12 a 128 caracteres. Evite senhas reutilizadas."
                : undefined
            }
            accessibilityLabel="Senha"
            value={password}
            onChangeText={setPassword}
            placeholder={register ? "Senha: 12 a 128 caracteres" : "Senha"}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete={register ? "new-password" : "current-password"}
            textContentType={register ? "newPassword" : "password"}
            maxLength={128}
            editable={!busy}
          />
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
