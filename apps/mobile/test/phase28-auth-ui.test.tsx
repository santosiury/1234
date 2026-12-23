import {
  fireEvent,
  renderRouter,
  screen,
  testRouter,
} from "expo-router/testing-library";
import * as SecureStore from "expo-secure-store";
import { AuthApi, AuthFailure } from "../src/auth/api";
import { FakeAuthApi, refreshValue } from "./support/auth-fakes";
import { routes } from "./support/routes";
import { RECOVERY_MESSAGE } from "@omini/shared";
let api: FakeAuthApi;
beforeEach(() => {
  api = new FakeAuthApi();
  jest.clearAllMocks();
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue(null);
  jest
    .spyOn(AuthApi.prototype, "login")
    .mockImplementation(api.login.bind(api));
  jest
    .spyOn(AuthApi.prototype, "register")
    .mockImplementation(api.register.bind(api));
  jest
    .spyOn(AuthApi.prototype, "refresh")
    .mockImplementation(api.refresh.bind(api));
  jest
    .spyOn(AuthApi.prototype, "logout")
    .mockImplementation(api.logout.bind(api));
  jest.spyOn(AuthApi.prototype, "me").mockImplementation(api.me.bind(api));
  jest
    .spyOn(AuthApi.prototype, "addProfile")
    .mockImplementation(api.addProfile.bind(api));
});
afterEach(() => jest.restoreAllMocks());
async function login() {
  await fireEvent.changeText(
    screen.getByLabelText("E-mail"),
    "pessoa@example.test",
  );
  await fireEvent.changeText(
    screen.getByLabelText("Senha"),
    "uma senha segura de teste",
  );
  if (screen.queryByLabelText("Confirmar senha"))
    await fireEvent.changeText(
      screen.getByLabelText("Confirmar senha"),
      "uma senha segura de teste",
    );
  await fireEvent.press(screen.getByText("Entrar"));
}
test("provider-only registration retains phone across all role selections, captures WhatsApp and never requires client consent", async () => {
  await renderRouter(routes, { initialUrl: "/register" });
  await fireEvent.changeText(screen.getByLabelText("Nome"), "Pessoa teste");
  await fireEvent.changeText(
    screen.getByLabelText("E-mail"),
    "PESSOA@example.test",
  );
  await fireEvent.changeText(
    screen.getByLabelText("Senha"),
    "uma senha segura de teste",
  );
  if (screen.queryByLabelText("Confirmar senha"))
    await fireEvent.changeText(
      screen.getByLabelText("Confirmar senha"),
      "uma senha segura de teste",
    );
  await fireEvent.changeText(
    screen.getByLabelText("Celular com DDD"),
    "48998765432",
  );
  await fireEvent(
    screen.getByLabelText("Este número tem WhatsApp"),
    "valueChange",
    true,
  );
  for (const role of ["Prestador", "Ambos", "Cliente", "Prestador"])
    await fireEvent.press(screen.getByRole("radio", { name: role }));
  expect(screen.getByLabelText("Celular com DDD")).toHaveDisplayValue(
    "(48) 99876-5432",
  );
  expect(
    screen.queryByLabelText("Autorizar compartilhamento após o aceite"),
  ).toBeNull();
  await fireEvent.press(screen.getByText("Criar conta"));
  await screen.findByText("Boas-vindas, Pessoa!");
  expect(screen.getByRole("button", { name: "Entrar na conta" })).toBeTruthy();
  expect(api.registrations).toHaveLength(1);
  expect(api.registrations[0]).toMatchObject({
    registrationVersion: 2,
    profiles: ["provider"],
    contact: {
      phone: "+5548998765432",
      hasWhatsapp: true,
      shareContact: false,
    },
  });
});
test("provider with services is the automatic entry; manual client choice survives sync but a new login reevaluates", async () => {
  api.value.profiles = { client: true, provider: true };
  api.value.hasProviderServices = true;
  await renderRouter(routes, { initialUrl: "/login" });
  await login();
  await screen.findByText("Meu espaço profissional");
  expect(screen).toHavePathname("/provider");
  await testRouter.push("/provider/account");
  await fireEvent.press(await screen.findByText("Mudar para cliente"));
  await screen.findByText("De que você precisa hoje?");
  await testRouter.push("/client/profile");
  await fireEvent.press(await screen.findByText("Atualizar conta"));
  expect(screen).toHavePathname("/client/profile");
  await fireEvent.press(screen.getByText("Sair da conta"));
  await fireEvent.press(await screen.findByText("Entrar na minha conta"));
  await login();
  await screen.findByText("Meu espaço profissional");
  expect(screen).toHavePathname("/provider");
});
test("login without remember does not save a restoration token to SecureStore", async () => {
  await renderRouter(routes, { initialUrl: "/login" });
  await fireEvent(
    screen.getByLabelText("Manter minha sessão iniciada"),
    "valueChange",
    false,
  );
  await login();
  await screen.findByText("De que você precisa hoje?");
  expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
});
test("restoration at the welcome route enters provider directly for a dual account with registered services", async () => {
  api.value.profiles = { client: true, provider: true };
  api.value.hasProviderServices = true;
  jest
    .mocked(SecureStore.getItemAsync)
    .mockResolvedValue(
      JSON.stringify({ token: refreshValue(1), intent: "refresh" }),
    );
  await renderRouter(routes, { initialUrl: "/" });
  await screen.findByText("Meu espaço profissional");
  expect(screen).toHavePathname("/provider");
  expect(screen.queryByText("De que você precisa hoje?")).toBeNull();
});
test("restored explicit client deep link wins over provider home preference", async () => {
  api.value.profiles = { client: true, provider: true };
  api.value.hasProviderServices = true;
  jest
    .mocked(SecureStore.getItemAsync)
    .mockResolvedValue(
      JSON.stringify({ token: refreshValue(1), intent: "refresh" }),
    );
  await renderRouter(routes, { initialUrl: "/client/profile" });
  await screen.findByText("Pessoa Teste");
  expect(screen).toHavePathname("/client/profile");
});
test("a hiring intent survives login even when provider would be the default home", async () => {
  api.value.profiles = { client: true, provider: true };
  api.value.hasProviderServices = true;
  const id = "10000000-0000-4000-8000-000000000002";
  await renderRouter(routes, { initialUrl: "/login?requestProvider=" + id });
  await login();
  await screen.findByText("Solicitar serviço");
  expect(screen).toHavePathname("/service-request/new");
});
test("recovery goes straight to the code step, keeps the e-mail, checks the code and matching passwords", async () => {
  const request = jest
    .spyOn(AuthApi.prototype, "request")
    .mockResolvedValue({ message: "neutral" });
  await renderRouter(routes, { initialUrl: "/login" });
  await fireEvent.press(screen.getByText("Esqueci minha senha"));
  await screen.findByText(/Passo 1 de 2/);
  await fireEvent.press(screen.getByText("Enviar código"));
  expect(request).not.toHaveBeenCalled();
  await fireEvent.changeText(
    screen.getByLabelText("E-mail da conta"),
    "pessoa@example.test",
  );
  await fireEvent.press(screen.getByText("Enviar código"));
  await screen.findByText(`${RECOVERY_MESSAGE} Olhe também a caixa de spam.`);
  expect(request).toHaveBeenLastCalledWith("password/forgot", {
    email: "pessoa@example.test",
  });
  await screen.findByText(/Passo 2 de 2/);
  expect(screen.getByLabelText("E-mail da conta")).toHaveDisplayValue(
    "pessoa@example.test",
  );
  await fireEvent.changeText(
    screen.getByLabelText("Nova senha"),
    "uma nova senha de teste",
  );
  await fireEvent.changeText(
    screen.getByLabelText("Confirmar nova senha"),
    "uma nova senha de teste",
  );
  await fireEvent.press(screen.getByText("Salvar nova senha"));
  await screen.findByText(
    "Digite os 6 números do código que chegou no seu e-mail.",
  );
  await fireEvent.changeText(
    screen.getByLabelText("Código de 6 números"),
    "12 34-56",
  );
  expect(screen.getByLabelText("Código de 6 números")).toHaveDisplayValue(
    "123456",
  );
  await fireEvent.changeText(
    screen.getByLabelText("Nova senha"),
    "uma nova senha de teste",
  );
  await fireEvent.changeText(
    screen.getByLabelText("Confirmar nova senha"),
    "different-password",
  );
  await fireEvent.press(screen.getByText("Salvar nova senha"));
  expect(request).toHaveBeenCalledTimes(1);
  await screen.findByText(
    "As senhas não são iguais. Confira a confirmação da senha.",
  );
  await fireEvent.changeText(
    screen.getByLabelText("Confirmar nova senha"),
    "uma nova senha de teste",
  );
  await fireEvent.press(screen.getByText("Salvar nova senha"));
  await screen.findByText(
    "Pronto! Sua senha foi trocada. Agora entre com a senha nova.",
  );
  expect(request).toHaveBeenLastCalledWith("password/reset", {
    email: "pessoa@example.test",
    code: "123456",
    password: "uma nova senha de teste",
  });
  expect(screen).toHavePathname("/forgot-password");
  expect(screen.queryByLabelText("Código de 6 números")).toBeNull();
  await fireEvent.press(screen.getByText("Entrar com a senha nova"));
  expect(screen).toHavePathname("/login");
});
test("unavailable SMS never claims delivery or verification; a failed code remains unverified", async () => {
  api.value.identityAvailable = true;
  const request = jest
    .spyOn(AuthApi.prototype, "request")
    .mockImplementation(async (path) => {
      if (path === "identity")
        return {
          emailVerified: false,
          phoneVerified: false,
          emailDeliveryAvailable: false,
          smsDeliveryAvailable: false,
        };
      throw new AuthFailure(
        400,
        "IDENTITY_PROOF_INVALID",
        "Código inválido, expirado ou indisponível. Solicite outro código.",
      );
    });
  await renderRouter(routes, { initialUrl: "/login" });
  await login();
  await screen.findByText("De que você precisa hoje?");
  await testRouter.push("/verify-contact?kind=phone");
  await screen.findByText(
    "O envio de SMS não está configurado. Você pode continuar usando sua conta.",
  );
  await fireEvent.press(screen.getByText("Solicitar código"));
  expect(
    request.mock.calls.filter((x) => x[0] === "phone/verification/request"),
  ).toHaveLength(0);
  await fireEvent.changeText(
    screen.getByLabelText("Código de verificação"),
    "123456",
  );
  await fireEvent.press(screen.getByText("Confirmar código"));
  await screen.findByText(
    "Código inválido, expirado ou indisponível. Solicite outro código.",
  );
  expect(screen.queryByText("Contato verificado.")).toBeNull();
});
test("verification requires positive API confirmation and imposes a resend cooldown", async () => {
  const base = {
    emailVerified: false,
    phoneVerified: false,
    emailDeliveryAvailable: true,
    smsDeliveryAvailable: false,
  };
  const request = jest
    .spyOn(AuthApi.prototype, "request")
    .mockImplementation(async (path) =>
      path.endsWith("confirm")
        ? { ...base, emailVerified: true }
        : path === "identity"
          ? base
          : { message: "accepted" },
    );
  await renderRouter(routes, { initialUrl: "/login" });
  await login();
  await screen.findByText("De que você precisa hoje?");
  await testRouter.push("/verify-contact?kind=email");
  await fireEvent.press(await screen.findByText("Solicitar código"));
  await screen.findByText("Aguarde 60s para reenviar");
  await fireEvent.press(screen.getByText("Aguarde 60s para reenviar"));
  expect(
    request.mock.calls.filter((x) => x[0] === "email/verification/request"),
  ).toHaveLength(1);
  await fireEvent.changeText(
    screen.getByLabelText("Código de verificação"),
    "123456",
  );
  await fireEvent.press(screen.getByText("Confirmar código"));
  await screen.findByText("Contato verificado com sucesso.");
  expect(screen.queryByLabelText("Código de verificação")).toBeNull();
});
async function registerProvider() {
  await renderRouter(routes, { initialUrl: "/register" });
  await fireEvent.changeText(screen.getByLabelText("Nome"), "Ana Souza");
  await fireEvent.changeText(
    screen.getByLabelText("E-mail"),
    "ana@example.test",
  );
  await fireEvent.changeText(
    screen.getByLabelText("Senha"),
    "uma senha segura de teste",
  );
  await fireEvent.changeText(
    screen.getByLabelText("Confirmar senha"),
    "uma senha segura de teste",
  );
  await fireEvent.changeText(
    screen.getByLabelText("Celular com DDD"),
    "48998765432",
  );
  await fireEvent.press(screen.getByRole("radio", { name: "Prestador" }));
  await fireEvent.press(screen.getByText("Criar conta"));
  await screen.findByText("Boas-vindas, Ana!");
}
test("a new provider enters from the welcome screen straight into the professional setup", async () => {
  api.value = {
    ...api.value,
    profiles: { client: false, provider: true },
    hasProviderServices: false,
  };
  await registerProvider();
  expect(screen.getByText(/Cadastre seus serviços/)).toBeTruthy();
  expect(screen.queryByText(/peça um serviço/)).toBeNull();
  await fireEvent.press(screen.getByText("Entrar na conta"));
  expect(
    await screen.findByText("Vamos preparar seu perfil profissional?"),
  ).toBeTruthy();
  expect(jest.mocked(AuthApi.prototype.login).mock.calls[0][0]).toBe(
    "ana@example.test",
  );
  expect(jest.mocked(AuthApi.prototype.login).mock.calls[0][1]).toBe(
    "uma senha segura de teste",
  );
});
test("a refused automatic entry offers the login form; a connection failure can be retried", async () => {
  jest
    .mocked(AuthApi.prototype.login)
    .mockRejectedValueOnce(
      new AuthFailure(0, "NETWORK", "Não foi possível conectar."),
    )
    .mockRejectedValueOnce(
      new AuthFailure(401, "INVALID_CREDENTIALS", "E-mail ou senha inválidos."),
    );
  await registerProvider();
  await fireEvent.press(screen.getByText("Entrar na conta"));
  expect(await screen.findByText("Não foi possível conectar.")).toBeTruthy();
  await fireEvent.press(screen.getByText("Entrar na conta"));
  expect(await screen.findByText("E-mail ou senha inválidos.")).toBeTruthy();
  expect(screen.queryByText("Entrar na conta")).toBeNull();
  await fireEvent.press(screen.getByText("Ir para o login"));
  expect(await screen.findByText("Que bom ter você aqui")).toBeTruthy();
});
test("my account hides the phone check while SMS is off and the e-mail button once it is verified", async () => {
  api.value.identityAvailable = true;
  let status = {
    emailVerified: false,
    phoneVerified: false,
    emailDeliveryAvailable: true,
    smsDeliveryAvailable: false,
  };
  jest
    .spyOn(AuthApi.prototype, "request")
    .mockImplementation(async (path) =>
      path === "identity" ? status : { message: "accepted" },
    );
  await renderRouter(routes, { initialUrl: "/login" });
  await login();
  await screen.findByText("De que você precisa hoje?");
  await testRouter.push("/account");
  await screen.findByText("Celular: confirmação por SMS em breve");
  expect(screen.getByText("Verificar meu e-mail")).toBeTruthy();
  expect(screen.queryByText("Verificar meu celular")).toBeNull();
  expect(screen.getByText(/Você não precisa fazer nada agora/)).toBeTruthy();
  status = { ...status, emailVerified: true, smsDeliveryAvailable: true };
  await testRouter.push("/client/profile");
  await screen.findByText("E-mail: verificado");
  expect(screen.queryByText("Verificar meu e-mail")).toBeNull();
  expect(await screen.findByText("Verificar meu celular")).toBeTruthy();
  expect(screen.getByText("Celular: não verificado")).toBeTruthy();
});
