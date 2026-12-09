import {
  fireEvent,
  renderRouter,
  screen,
  testRouter,
} from "expo-router/testing-library";
import * as SecureStore from "expo-secure-store";
import { AuthApi } from "../src/auth/api";
import { MarketplaceHttp } from "../src/marketplace/api";
import { FakeAuthApi } from "./support/auth-fakes";
import { routes } from "./support/routes";
let auth: FakeAuthApi;
beforeEach(() => {
  auth = new FakeAuthApi();
  jest.clearAllMocks();
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue(null);
  for (const method of [
    "login",
    "register",
    "refresh",
    "logout",
    "me",
    "addProfile",
  ] as const)
    jest
      .spyOn(AuthApi.prototype, method)
      .mockImplementation(auth[method].bind(auth) as never);
  jest
    .spyOn(MarketplaceHttp.prototype, "request")
    .mockImplementation(async (path) => {
      if (path === "provider/me")
        return {
          id: "30000000-0000-4000-8000-000000000001",
          professionalName: "Pessoa teste",
          bio: null,
          isActive: true,
          services: [],
          areas: [],
        };
      if (path === "catalog/categories")
        return [
          {
            id: "20000000-0000-4000-8000-000000000001",
            name: "Eletricista",
            slug: "eletrica",
            isActive: true,
          },
        ];
      if (path.startsWith("catalog/providers?") || path.startsWith("requests/"))
        return { items: [], total: 0, page: 1, pageSize: 10 };
      throw Error("Unsupported fixture endpoint");
    });
});
afterEach(() => jest.restoreAllMocks());
async function login() {
  await fireEvent.changeText(screen.getByLabelText("E-mail"), auth.value.email);
  await fireEvent.changeText(screen.getByLabelText("Senha"), "rio lago");
  await fireEvent.press(screen.getByRole("button", { name: "Entrar" }));
}
async function registerFields(password: string, confirmation: string) {
  await renderRouter(routes, { initialUrl: "/register" });
  await fireEvent.changeText(screen.getByLabelText("Nome"), "Pessoa teste");
  await fireEvent.changeText(
    screen.getByLabelText("E-mail"),
    "pessoa@example.test",
  );
  await fireEvent.changeText(screen.getByLabelText("Senha"), password);
  await fireEvent.changeText(
    screen.getByLabelText("Confirmar senha"),
    confirmation,
  );
  await fireEvent.changeText(
    screen.getByLabelText("Celular com DDD"),
    "48998765432",
  );
  await fireEvent.press(screen.getByRole("radio", { name: "Prestador" }));
  await fireEvent.press(screen.getByRole("button", { name: "Criar conta" }));
}
test("registration rejects a different confirmation before posting and never sends confirmation to the API", async () => {
  await registerFields("rio lago", "rio lagos");
  expect(auth.registrations).toHaveLength(0);
  expect(
    screen.getByText(
      "As senhas não são iguais. Confira a confirmação da senha.",
    ),
  ).toBeTruthy();
  await fireEvent.changeText(
    screen.getByLabelText("Confirmar senha"),
    "rio lago",
  );
  await fireEvent.press(screen.getByRole("button", { name: "Criar conta" }));
  await screen.findByText(
    "Se os dados puderem ser utilizados, o cadastro foi criado. Entre com seu e-mail e senha.",
  );
  expect(auth.registrations[0].password).toBe("rio lago");
  expect(auth.registrations[0]).not.toHaveProperty("confirmation");
  expect(auth.registrations[0]).not.toHaveProperty("confirmPassword");
});
test.each(["rio lag", "password123"])(
  "registration refuses an invalid new credential before HTTP",
  async (password) => {
    await registerFields(password, password);
    expect(auth.registrations).toHaveLength(0);
    expect(screen.getByRole("alert")).toBeTruthy();
  },
);
test("provider welcome is optional and does not reappear on the dashboard after skipping", async () => {
  auth.value.profiles = { client: true, provider: true };
  auth.value.hasProviderServices = false;
  await renderRouter(routes, { initialUrl: "/login" });
  await login();
  await screen.findByText("Vamos preparar seu perfil profissional?");
  await fireEvent.press(
    screen.getByRole("button", { name: "Configurar mais tarde" }),
  );
  await screen.findByRole("header", { name: "Meu espaço profissional" });
  await testRouter.push("/provider/account");
  await testRouter.back();
  expect(
    screen.queryByText("Vamos preparar seu perfil profissional?"),
  ).toBeNull();
});
test("provider can enter the multi-service form directly from the first-login welcome", async () => {
  auth.value.profiles = { client: false, provider: true };
  auth.value.hasProviderServices = false;
  await renderRouter(routes, { initialUrl: "/login" });
  await login();
  await fireEvent.press(
    await screen.findByRole("button", { name: "Cadastrar meus serviços" }),
  );
  expect(
    await screen.findByRole("radio", { name: "Eletricista" }),
  ).toBeTruthy();
  expect(screen).toHavePathname("/provider/services/edit");
});
test("a pending authenticated request destination bypasses provider welcome", async () => {
  auth.value.profiles = { client: true, provider: true };
  auth.value.hasProviderServices = false;
  await renderRouter(routes, { initialUrl: "/login?requestReturn=received" });
  await login();
  await screen.findByRole("header", { name: "Solicitações recebidas" });
  expect(
    screen.queryByText("Vamos preparar seu perfil profissional?"),
  ).toBeNull();
});
