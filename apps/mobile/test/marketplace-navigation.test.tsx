import { cityKey, cityAreas } from "@omini/shared";
import {
  act,
  fireEvent,
  renderRouter,
  screen,
  testRouter,
  waitFor,
  within,
} from "expo-router/testing-library";
import { router } from "expo-router";
import * as SecureStore from "expo-secure-store";
import * as ReactNative from "react-native";
import type {
  CatalogCategory,
  CreateAreaInput,
  CreateServiceInput,
  ProviderPage,
  ProviderWorkspace,
  PublicProvider,
  UpdateAreaInput,
  UpdateProviderInput,
  UpdateServiceInput,
  CreateServicesBatchInput,
} from "@omini/shared";
import { AuthApi, AuthFailure } from "../src/auth/api";
import {
  CatalogApi,
  MarketplaceHttp,
  ProviderApi,
} from "../src/marketplace/api";
import { FakeAuthApi } from "./support/auth-fakes";
import { routes } from "./support/routes";
import { serviceSuggestions } from "../src/marketplace/provider/service-suggestions";
const category: CatalogCategory = {
  id: "20000000-0000-4000-8000-000000000001",
  slug: "eletrica",
  name: "Eletricista",
  isActive: true,
};
let categoryRows: CatalogCategory[];
let auth: FakeAuthApi;
let profile: ProviderWorkspace;
let failed = false;
let block: Promise<void> | null = null;
let extraProviders: PublicProvider[] = [];
let requests: {
  path: string;
  method: string;
  body: unknown;
  access?: string;
}[];
const ownerId = "10000000-0000-4000-8000-000000000001";
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
function published(): PublicProvider[] {
  const own =
    profile.services.some((s) => s.isActive && s.category.isActive) &&
    profile.areas.some((a) => a.isActive) &&
    profile.isActive
      ? [
          {
            id: profile.id,
            professionalName: profile.professionalName,
            bio: profile.bio,
            services: profile.services.filter(
              (s) => s.isActive && s.category.isActive,
            ),
            areas: profile.areas.filter((a) => a.isActive),
          },
        ]
      : [];
  return [...own, ...extraProviders];
}
beforeEach(() => {
  category.isActive = true;
  categoryRows = [category];
  auth = new FakeAuthApi();
  profile = {
    id: "30000000-0000-4000-8000-000000000001",
    professionalName: "Pessoa Teste",
    bio: null,
    isActive: true,
    services: [],
    areas: [],
  };
  requests = [];
  failed = false;
  block = null;
  extraProviders = [];
  jest
    .spyOn(AuthApi.prototype, "login")
    .mockImplementation(auth.login.bind(auth));
  jest.spyOn(AuthApi.prototype, "me").mockImplementation(auth.me.bind(auth));
  jest
    .spyOn(AuthApi.prototype, "refresh")
    .mockImplementation(auth.refresh.bind(auth));
  jest
    .spyOn(AuthApi.prototype, "logout")
    .mockImplementation(auth.logout.bind(auth));
  jest
    .spyOn(AuthApi.prototype, "addProfile")
    .mockImplementation(auth.addProfile.bind(auth));
  jest
    .spyOn(AuthApi.prototype, "setHomeCity")
    .mockImplementation(auth.setHomeCity.bind(auth));
  jest
    .spyOn(MarketplaceHttp.prototype, "request")
    .mockImplementation(async (path, method = "GET", body, access) => {
      requests.push({ path, method, body, access });
      if (block) await block;
      if (failed)
        throw new AuthFailure(
          0,
          "NETWORK",
          "Não foi possível conectar ao catálogo.",
        );
      if (
        path.startsWith("reviews/providers/") ||
        path.startsWith("provider/me/reviews")
      )
        return { average: null, total: 0, page: 1, pageSize: 5, items: [] };
      if (path.startsWith("catalog/categories"))
        return clone(categoryRows.filter((c) => c.isActive));
      if (path.startsWith("catalog/providers?")) {
        const q = new URL("http://fixture/" + path).searchParams;
        const term = (q.get("q") ?? "").toLowerCase();
        const all = published().filter(
          (p) =>
            (!term ||
              p.professionalName.toLowerCase().includes(term) ||
              p.services.some(
                (s) =>
                  (!q.get("categoryId") ||
                    s.categoryId === q.get("categoryId")) &&
                  (s.category.name.toLowerCase().includes(term) ||
                    s.title.toLowerCase().includes(term)),
              )) &&
            (!q.get("categoryId") ||
              p.services.some((s) => s.categoryId === q.get("categoryId"))) &&
            p.areas.some(
              (a) =>
                (!q.get("city") || a.city === q.get("city")) &&
                (!q.get("state") || a.state === q.get("state")) &&
                (!q.get("neighborhood") ||
                  !a.neighborhood ||
                  a.neighborhood === q.get("neighborhood")),
            ),
        );
        const page = Number(q.get("page") ?? 1),
          pageSize = Number(q.get("pageSize") ?? 10);
        return clone({
          items: all.slice((page - 1) * pageSize, page * pageSize),
          total: all.length,
          page,
          pageSize,
        } satisfies ProviderPage);
      }
      if (path.startsWith("catalog/providers/")) {
        const row = published().find((p) => p.id === path.split("/").at(-1));
        if (!row) throw new AuthFailure(404, "NOT_FOUND", "Indisponível");
        return clone(row);
      }
      if (!access || auth.value.id !== ownerId || !auth.value.profiles.provider)
        throw new AuthFailure(403, "PROVIDER_REQUIRED", "Ative seu perfil.");
      await auth.me(access);
      if (path === "provider/me") {
        if (method === "PATCH")
          Object.assign(profile, body as UpdateProviderInput);
        return clone(profile);
      }
      if (path === "provider/me/services/batch" && method === "POST") {
        const input = body as CreateServicesBatchInput;
        let created = 0;
        const items = input.services.map((s) => {
          const existing = profile.services.find(
            (v) => v.categoryId === s.categoryId && v.title === s.title,
          );
          if (existing) return existing;
          const value = {
            ...s,
            id: `40000000-0000-4000-8000-${String(profile.services.length + 1).padStart(12, "0")}`,
            description: s.description ?? null,
            isActive: true,
            category: categoryRows.find((c) => c.id === s.categoryId)!,
          };
          profile.services.push(value);
          created++;
          return value;
        });
        return clone({ items, created, existing: items.length - created });
      }
      if (path === "provider/me/services" && method === "POST") {
        const input = body as CreateServiceInput;
        const value = {
          ...input,
          id: "40000000-0000-4000-8000-000000000001",
          description: input.description ?? null,
          isActive: true,
          category,
        };
        profile.services.push(value);
        return clone(value);
      }
      if (path.startsWith("provider/me/services/") && method === "PATCH") {
        const value = profile.services.find(
          (s) => s.id === path.split("/").at(-1),
        )!;
        Object.assign(value, body as UpdateServiceInput);
        return clone(value);
      }
      if (path === "provider/me/areas" && method === "POST") {
        const input = body as CreateAreaInput;
        if (profile.areas.some((a) => cityKey(a) === cityKey(input)))
          throw new AuthFailure(409, "DUPLICATE_RECORD", "Já cadastrada.");
        const value = {
          ...input,
          id: `50000000-0000-4000-8000-${String(profile.areas.length + 1).padStart(12, "0")}`,
          neighborhood: input.neighborhood ?? "",
          isActive: true,
        };
        profile.areas.push(value);
        return clone(value);
      }
      if (path.startsWith("provider/me/areas/") && method === "PATCH") {
        const value = profile.areas.find(
          (a) => a.id === path.split("/").at(-1),
        )!;
        const key = cityKey(value);
        const group = profile.areas.filter((a) => cityKey(a) === key);
        for (const area of group) Object.assign(area, body as UpdateAreaInput);
        return clone(cityAreas(group)[0]);
      }
      throw Error("Unexpected fixture endpoint: " + path);
    });
});
afterEach(() => jest.restoreAllMocks());
async function login() {
  await fireEvent.changeText(
    screen.getByLabelText("E-mail"),
    "pessoa@example.test",
  );
  await fireEvent.changeText(
    screen.getByLabelText("Senha"),
    "uma senha de teste segura",
  );
  await fireEvent.press(screen.getByText("Entrar"));
  await screen.findByText("De que você precisa hoje?");
}
async function publicEntry() {
  await renderRouter(routes);
  await fireEvent.press(screen.getByText("Explorar Omini"));
  await fireEvent.press(screen.getByText("Buscar profissionais reais"));
  await screen.findByText("De que você precisa hoje?");
}
function completeFixture() {
  profile.professionalName = "João Elétrica";
  profile.bio = "Reparos residenciais.";
  profile.services = [
    {
      id: "40000000-0000-4000-8000-000000000001",
      categoryId: category.id,
      title: "Reparo elétrico",
      description: "Instalações",
      isActive: true,
      category,
    },
  ];
  profile.areas = [
    {
      id: "50000000-0000-4000-8000-000000000001",
      city: "Araranguá",
      state: "SC",
      neighborhood: "Centro",
      isActive: true,
    },
  ];
}

async function customServiceForm() {
  if (!screen.queryByLabelText("Título do serviço")) {
    await fireEvent.press(
      await screen.findByRole("radio", { name: "Eletricista" }),
    );
    await fireEvent.press(
      screen.getByRole("button", { name: "Escolher serviços" }),
    );
    await fireEvent.press(
      screen.getByRole("button", { name: "Outro serviço" }),
    );
  }
  return screen.findByLabelText("Título do serviço");
}
function serviceSaveButton() {
  return (
    screen.queryByRole("button", { name: "Salvar serviço" }) ??
    screen.getByRole("button", { name: "Salvar serviços selecionados" })
  );
}
async function prepareServiceSelection() {
  if (screen.queryByRole("button", { name: "Adicionar à seleção" })) {
    await fireEvent.press(
      screen.getByRole("button", { name: "Adicionar à seleção" }),
    );
    await fireEvent.press(
      screen.getByRole("button", { name: "Revisar descrições" }),
    );
  }
}
async function saveService() {
  await prepareServiceSelection();
  await fireEvent.press(serviceSaveButton());
}
async function serviceSaved() {
  const message = await screen.findByText(/^Serviços? salvos?\.$/);
  const list = screen.queryByRole("button", { name: "Ver meus serviços" });
  if (list) await fireEvent.press(list);
  return message;
}
async function selectTypedCity(state: string) {
  const city = screen.getByLabelText("Cidade atendida").props.value;
  const name = `${city} — ${state}`;
  await screen.findAllByLabelText(name);
  await fireEvent.press(
    screen.queryByRole("checkbox", { name }) ??
      screen.getByRole("button", { name }),
  );
}
async function saveArea() {
  const picker = screen.getByLabelText("Cidade atendida");
  const name = `${picker.props.value} — SC`;
  const candidate =
    screen.queryByRole("checkbox", { name, checked: false }) ??
    screen.queryByRole("button", { name });
  if (candidate) await fireEvent.press(candidate);
  await fireEvent.press(
    screen.getByRole("button", { name: /^Salvar (cidade|\d+ cidades)$/ }),
  );
}

test("real forms enroll one provider, save profile/service/area, edit and deactivate data, then another client finds it", async () => {
  await renderRouter(routes, { initialUrl: "/login" });
  await screen.findByText("Que bom ter você aqui");
  await login();
  await testRouter.push("/client/profile");
  await fireEvent.press(screen.getByText("Adicionar perfil de prestador"));
  await fireEvent.press(await screen.findByText("Mudar para prestador"));
  await screen.findByRole("button", {
    name: "Meus serviços. Pendente. Abrir etapa.",
  });
  await testRouter.push("/provider/profile");
  await fireEvent.press(
    await screen.findByText("Editar meu perfil profissional"),
  );
  await screen.findByLabelText("Nome profissional");
  await fireEvent.changeText(
    screen.getByLabelText("Nome profissional"),
    "João Elétrica",
  );
  await fireEvent.changeText(
    screen.getByLabelText("Descrição profissional"),
    "Reparos residenciais.",
  );
  await fireEvent.press(screen.getByText("Salvar perfil"));
  await screen.findByText("Perfil profissional salvo.");
  expect(screen.queryByLabelText("Nome profissional")).toBeNull();
  await testRouter.push("/provider/areas");
  await screen.findByText("Onde você pode ajudar?");
  await fireEvent.press(screen.getByText("Adicionar cidades"));
  await screen.findByLabelText("Cidade atendida");
  await fireEvent.changeText(
    screen.getByLabelText("Cidade atendida"),
    "Araranguá",
  );
  await selectTypedCity("SC");
  expect(screen.queryByLabelText("Bairro atendido")).toBeNull();
  await saveArea();
  await screen.findByText("Cidade de atendimento salva.");
  await testRouter.push("/provider/services");
  await screen.findByText("Seu primeiro serviço começa aqui");
  expect(screen.queryByLabelText("Título do serviço")).toBeNull();
  await fireEvent.press(screen.getByText("Adicionar serviço"));
  await customServiceForm();
  await customServiceForm();
  await fireEvent.changeText(
    screen.getByLabelText("Título do serviço"),
    "Reparo elétrico",
  );
  await fireEvent.changeText(
    screen.getByLabelText("Descrição do serviço"),
    "Instalações residenciais.",
  );
  await saveService();
  await serviceSaved();
  await fireEvent.press(
    await screen.findByRole("button", {
      name: /^Editar serviço Reparo elétrico/,
    }),
  );
  await fireEvent.press(screen.getByRole("button", { name: "Editar serviço" }));
  await customServiceForm();
  expect(screen.getByLabelText("Descrição do serviço")).toHaveDisplayValue(
    "Instalações residenciais.",
  );
  await fireEvent.changeText(
    screen.getByLabelText("Título do serviço"),
    "Instalações elétricas",
  );
  await saveService();
  await serviceSaved();
  await fireEvent.press(
    await screen.findByRole("button", {
      name: /^Editar serviço Instalações elétricas/,
    }),
  );
  await fireEvent.press(screen.getByText("Desativar serviço"));
  expect(profile.services[0].isActive).toBe(true);
  await fireEvent.press(screen.getByText("Confirmar desativação"));
  await screen.findByText("Serviço desativado.");
  expect(published()).toHaveLength(0);
  await fireEvent.press(
    await screen.findByRole("button", {
      name: /^Editar serviço Instalações elétricas/,
    }),
  );
  await fireEvent.press(screen.getByText("Reativar serviço"));
  await fireEvent.press(screen.getByText("Confirmar reativação"));
  await screen.findByText("Serviço reativado.");
  await testRouter.push("/provider/areas");
  await fireEvent.press(
    await screen.findByRole("button", {
      name: /^Editar cidade Araranguá — SC/,
    }),
  );
  await fireEvent.press(screen.getByText("Desativar cidade"));
  await fireEvent.press(screen.getByText("Confirmar desativação"));
  await screen.findByText("Cidade desativada.");
  expect(published()).toHaveLength(0);
  await fireEvent.press(
    await screen.findByRole("button", {
      name: /^Editar cidade Araranguá — SC/,
    }),
  );
  await fireEvent.press(screen.getByText("Reativar cidade"));
  await fireEvent.press(screen.getByText("Confirmar reativação"));
  await screen.findByText("Cidade reativada.");
  await testRouter.push("/provider/profile");
  await fireEvent.press(screen.getByText("Minha conta"));
  await fireEvent.press(screen.getByText("Sair da conta"));
  await screen.findByText("Entrar na minha conta");
  auth.value = {
    ...auth.value,
    id: "10000000-0000-4000-8000-000000000002",
    displayName: "Cliente B",
    profiles: { client: true, provider: false },
  };
  await fireEvent.press(screen.getByText("Entrar na minha conta"));
  await screen.findByText("Que bom ter você aqui");
  await login();
  await fireEvent.press(
    await screen.findByRole("button", { name: "Eletricista" }),
  );
  await fireEvent.press(
    await screen.findByLabelText("Ver perfil de João Elétrica"),
  );
  // Profile summary first, then the request button; services stay compact.
  expect(await screen.findByText("Reparos residenciais.")).toBeTruthy();
  expect(screen.queryByText("Centro")).toBeNull();
  expect(screen.getByLabelText("Atende em Araranguá — SC")).toBeTruthy();
  expect(screen.getByLabelText("1 serviço")).toBeTruthy();
  expect(screen.getByLabelText("1 cidade")).toBeTruthy();
  const services = screen.getByRole("button", {
    name: "Eletricista. 1 serviço.",
  });
  expect(services.props.accessibilityState.expanded).toBe(false);
  expect(screen.getByText("Instalações elétricas")).toBeTruthy();
  await fireEvent.press(services);
  expect(screen.getByText("1 serviço")).toBeTruthy();
  expect(screen.getByText("Instalações elétricas")).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "Solicitar serviço" }),
  ).toBeEnabled();
  expect(profile.services).toHaveLength(1);
  expect(profile.areas).toHaveLength(1);
  expect(
    requests.filter((r) => r.method !== "GET").every((r) => !!r.access),
  ).toBe(true);
  expect(
    requests
      .filter((r) => r.method !== "GET")
      .every((r) => !JSON.stringify(r.body).includes("userId")),
  ).toBe(true);
});
function lastProviderQuery() {
  const query = requests
    .filter((r) => r.path.startsWith("catalog/providers?"))
    .at(-1)!;
  return {
    params: new URL("http://fixture/" + query.path).searchParams,
    access: query.access,
  };
}
test("home is an entry point: no professional list, categories open the results screen", async () => {
  completeFixture();
  await publicEntry();
  expect(
    await screen.findByRole("button", { name: "Eletricista" }),
  ).toBeTruthy();
  expect(screen.getByRole("header", { name: "Como funciona" })).toBeTruthy();
  expect(screen.queryByLabelText(/^Ver perfil de /)).toBeNull();
  expect(requests.some((r) => r.path.startsWith("catalog/providers?"))).toBe(
    false,
  );
  expect(screen.queryByText("Catálogo real · serviços locais")).toBeNull();
  expect(screen.getByText("Início")).toBeTruthy();
  expect(screen.getByText("Solicitações")).toBeTruthy();
  expect(screen.queryByText("Buscar")).toBeNull();
  // Only the home section title remains; there is no "Categorias" tab.
  expect(screen.getAllByText("Categorias")).toEqual([
    screen.getByRole("header", { name: "Categorias" }),
  ]);
  expect(screen.queryByText("Pesquisar profissionais")).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Eletricista" }));
  await screen.findByText("1 profissional de Eletricista em Araranguá");
  expect(screen).toHavePathname("/catalog/results");
  expect(screen.getByRole("header", { name: "Eletricista" })).toBeTruthy();
  const chip = screen.getByRole("button", { name: "Eletricista" });
  expect(chip.props.accessibilityState.selected).toBe(true);
  const card = screen.getByRole("button", {
    name: "Ver perfil de João Elétrica",
  });
  expect(within(card).getByText("Ver perfil ›")).toBeTruthy();
  expect(within(card).getByText("Araranguá — SC")).toBeTruthy();
  expect(within(card).getByText(/Reparo elétrico/)).toBeTruthy();
  expect(
    screen.queryByLabelText("Ver perfil demonstrativo de Ana Martins"),
  ).toBeNull();
  const search = screen.getByLabelText("Buscar por nome ou serviço");
  await fireEvent.changeText(search, "inexistente");
  await fireEvent(search, "submitEditing");
  await screen.findByText("Nenhum profissional encontrado");
  // Typing alone searches after a short pause, without a button.
  await fireEvent.changeText(search, "Eletricista");
  await screen.findByText("1 profissional de Eletricista em Araranguá");
  const { params, access } = lastProviderQuery();
  expect(params.get("q")).toBe("Eletricista");
  expect(params.get("categoryId")).toBe(category.id);
  expect(params.has("neighborhood")).toBe(false);
  expect(params.get("city")).toBe("Araranguá");
  expect(params.get("state")).toBe("SC");
  expect(access).toBeUndefined();
  expect(screen.queryByText("Ver mais profissionais")).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Eletricista" }));
  await screen.findByText("1 profissional em Araranguá");
  expect(lastProviderQuery().params.has("categoryId")).toBe(false);
  await fireEvent.press(screen.getByLabelText("Voltar"));
  await screen.findByRole("header", { name: "Como funciona" });
  expect(screen).toHavePathname("/client");
});
test("searching from the home opens results with the typed term", async () => {
  completeFixture();
  await publicEntry();
  const search = await screen.findByLabelText("Buscar por nome ou serviço");
  await fireEvent(search, "submitEditing");
  expect(screen).toHavePathname("/client");
  await fireEvent.changeText(search, "João");
  await fireEvent(search, "submitEditing");
  await screen.findByText("1 profissional em Araranguá");
  expect(screen).toHavePathname("/catalog/results");
  expect(lastProviderQuery().params.get("q")).toBe("João");
  expect(
    screen.getByLabelText("Buscar por nome ou serviço"),
  ).toHaveDisplayValue("João");
});
test("typing suggests categories and services, ignoring accents, and a pick opens filtered results", async () => {
  completeFixture();
  await publicEntry();
  const search = await screen.findByLabelText("Buscar por nome ou serviço");
  await fireEvent.changeText(search, "e");
  expect(screen.queryByLabelText(/^Sugestão: /)).toBeNull();
  await fireEvent.changeText(search, "instalacao");
  expect(
    screen.getByLabelText("Sugestão: Instalação de tomadas e interruptores"),
  ).toBeTruthy();
  expect(screen.queryByLabelText("Sugestão: Eletricista")).toBeNull();
  await fireEvent.changeText(search, "eletri");
  const suggestions = screen
    .getAllByLabelText(/^Sugestão: /)
    .map((s) => s.props.accessibilityLabel);
  expect(suggestions[0]).toBe("Sugestão: Eletricista");
  expect(suggestions).toContain("Sugestão: Eletricista residencial");
  expect(suggestions.length).toBeLessThanOrEqual(6);
  // Suggestions are local: typing on the home fetches no professionals.
  expect(requests.some((r) => r.path.startsWith("catalog/providers?"))).toBe(
    false,
  );
  await fireEvent.press(
    screen.getByLabelText("Sugestão: Eletricista residencial"),
  );
  await waitFor(() => expect(screen).toHavePathname("/catalog/results"));
  await waitFor(() =>
    expect(lastProviderQuery().params.get("q")).toBe("Eletricista residencial"),
  );
  expect(lastProviderQuery().params.get("categoryId")).toBe(category.id);
  expect(screen.queryByLabelText(/^Sugestão: /)).toBeNull();
  const results = screen.getByLabelText("Buscar por nome ou serviço");
  expect(results).toHaveDisplayValue("Eletricista residencial");
  // On results, picking a category keeps the screen and swaps the filter.
  await fireEvent.press(screen.getByRole("button", { name: "Eletricista" }));
  await fireEvent.changeText(results, "eletr");
  await fireEvent.press(screen.getByLabelText("Sugestão: Eletricista"));
  await screen.findByText("1 profissional de Eletricista em Araranguá");
  expect(screen).toHavePathname("/catalog/results");
  expect(results).toHaveDisplayValue("");
  expect(screen.queryByLabelText(/^Sugestão: /)).toBeNull();
  expect(lastProviderQuery().params.has("q")).toBe(false);
  expect(lastProviderQuery().params.get("categoryId")).toBe(category.id);
});
test("old search and categories links keep working", async () => {
  completeFixture();
  await publicEntry();
  await act(async () =>
    router.push({
      pathname: "/client/search",
      params: { category: category.id },
    }),
  );
  await screen.findByText("1 profissional de Eletricista em Araranguá");
  expect(screen).toHavePathname("/catalog/results");
  await act(async () => router.push("/client/categories"));
  await screen.findByRole("header", { name: "Como funciona" });
  expect(screen).toHavePathname("/client");
});
test("city dialog always closes: cancel keeps the city, choosing one applies it", async () => {
  completeFixture();
  await publicEntry();
  const open = () =>
    screen.findByRole("button", {
      name: /^Cidade da busca: .* Alterar cidade$/,
    });
  await fireEvent.press(await open());
  expect(
    await screen.findByRole("header", {
      name: "Onde você precisa do serviço?",
    }),
  ).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Cancelar" }));
  expect(screen.queryByLabelText("Cidade da busca")).toBeNull();
  expect(
    screen.getByRole("button", {
      name: "Cidade da busca: Araranguá — SC. Alterar cidade",
    }),
  ).toBeTruthy();
  await fireEvent.press(await open());
  await fireEvent.changeText(
    screen.getByLabelText("Cidade da busca"),
    "criciuma",
  );
  await fireEvent.press(
    await screen.findByRole("button", { name: "Criciúma — SC" }),
  );
  expect(screen.queryByLabelText("Cidade da busca")).toBeNull();
  expect(
    screen.getByRole("button", {
      name: "Cidade da busca: Criciúma — SC. Alterar cidade",
    }),
  ).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Eletricista" }));
  await screen.findByText("0 profissionais de Eletricista em Criciúma");
  const { params } = lastProviderQuery();
  expect(params.get("city")).toBe("Criciúma");
  expect(params.get("state")).toBe("SC");
});
test("results load more professionals without duplicating or mixing demo records", async () => {
  completeFixture();
  const item = published()[0];
  profile.isActive = false;
  extraProviders = Array.from({ length: 11 }, (_, i) => ({
    ...item,
    id: `provider-${i}`,
    professionalName: `Profissional ${i + 1}`,
  }));
  await publicEntry();
  await fireEvent.press(
    await screen.findByRole("button", { name: "Eletricista" }),
  );
  await screen.findByText("11 profissionais de Eletricista em Araranguá");
  expect(
    screen.getAllByRole("button", { name: /^Ver perfil de Profissional / }),
  ).toHaveLength(10);
  expect(screen.queryByLabelText("Ver perfil de Profissional 11")).toBeNull();
  await fireEvent.press(screen.getByText("Ver mais profissionais"));
  expect(
    await screen.findByLabelText("Ver perfil de Profissional 11"),
  ).toBeTruthy();
  expect(screen.getByLabelText("Ver perfil de Profissional 1")).toBeTruthy();
  expect(
    screen.getAllByRole("button", { name: /^Ver perfil de Profissional / }),
  ).toHaveLength(11);
  expect(screen.queryByText("Ver mais profissionais")).toBeNull();
  expect(screen.queryByLabelText(/^Ver perfil demonstrativo/)).toBeNull();
});
test("a provider with three categories appears once in each search and exposes every active service in details", async () => {
  completeFixture();
  categoryRows.push(
    {
      ...category,
      id: "20000000-0000-4000-8000-000000000002",
      slug: "hidraulica",
      name: "Encanador",
    },
    {
      ...category,
      id: "20000000-0000-4000-8000-000000000003",
      slug: "montagem",
      name: "Montador",
    },
  );
  profile.services.push(
    ...categoryRows.slice(1).map((c, i) => ({
      ...profile.services[0],
      id: `40000000-0000-4000-8000-00000000000${i + 2}`,
      categoryId: c.id,
      category: c,
      title: i === 0 ? "Troca de torneira" : "Montagem de móveis",
    })),
    {
      ...profile.services[0],
      id: "40000000-0000-4000-8000-000000000004",
      title: "Instalação elétrica",
    },
  );
  await publicEntry();
  for (const c of categoryRows) {
    await testRouter.push(`/catalog/results?category=${c.id}`);
    await screen.findByText(`1 profissional de ${c.name} em Araranguá`);
    expect(
      screen.getAllByRole("button", { name: "Ver perfil de João Elétrica" }),
    ).toHaveLength(1);
    expect(lastProviderQuery().params.get("categoryId")).toBe(c.id);
    await fireEvent.press(
      screen.getByRole("button", { name: "Ver perfil de João Elétrica" }),
    );
    await screen.findByRole("header", { name: "Conheça o profissional" });
    // Services are grouped by category; opening each group lists them all.
    for (const name of ["Eletricista", "Encanador", "Montador"])
      await fireEvent.press(
        await screen.findByRole("button", { name: new RegExp(`^${name}\. `) }),
      );
    for (const service of profile.services)
      expect(await screen.findByText(service.title)).toBeTruthy();
    await testRouter.back();
  }
});
test("changing category resets pagination and preserves combined text/city/state filters", async () => {
  completeFixture();
  const electric = published()[0];
  const plumbing = {
    ...category,
    id: "20000000-0000-4000-8000-000000000002",
    name: "Encanador",
    slug: "hidraulica",
  };
  categoryRows.push(plumbing);
  profile.isActive = false;
  extraProviders = Array.from({ length: 11 }, (_, i) => ({
    ...electric,
    id: `provider-${i}`,
    professionalName: `Oficina ${i + 1}`,
  }));
  extraProviders.push({
    ...electric,
    id: "plumbing-provider",
    professionalName: "Oficina Hidráulica",
    services: [
      {
        ...electric.services[0],
        categoryId: plumbing.id,
        category: plumbing,
        title: "Troca de torneira",
      },
    ],
  });
  await publicEntry();
  await testRouter.push(`/catalog/results?category=${category.id}`);
  await screen.findByText("11 profissionais de Eletricista em Araranguá");
  const input = screen.getByLabelText("Buscar por nome ou serviço");
  await fireEvent.changeText(input, "Oficina");
  await fireEvent(input, "submitEditing");
  await waitFor(() =>
    expect(lastProviderQuery().params.get("q")).toBe("Oficina"),
  );
  await screen.findByText("11 profissionais de Eletricista em Araranguá");
  await fireEvent.press(screen.getByText("Ver mais profissionais"));
  await screen.findByLabelText("Ver perfil de Oficina 11");
  await fireEvent.press(screen.getByRole("button", { name: "Encanador" }));
  await screen.findByLabelText("Ver perfil de Oficina Hidráulica");
  expect(screen.queryByLabelText("Ver perfil de Oficina 11")).toBeNull();
  expect(screen.queryByText("Ver mais profissionais")).toBeNull();
  expect(Object.fromEntries(lastProviderQuery().params)).toMatchObject({
    categoryId: plumbing.id,
    q: "Oficina",
    city: "Araranguá",
    state: "SC",
    page: "1",
  });
});
test("returning to catalog reloads active services and never keeps an unavailable professional card", async () => {
  completeFixture();
  await publicEntry();
  await testRouter.push(`/catalog/results?category=${category.id}`);
  await screen.findByText("1 profissional de Eletricista em Araranguá");
  await fireEvent.press(
    screen.getByRole("button", { name: "Ver perfil de João Elétrica" }),
  );
  await screen.findByText("Reparo elétrico");
  profile.services[0].isActive = false;
  await testRouter.back();
  await screen.findByText("Nenhum profissional encontrado");
  expect(screen.queryByLabelText("Ver perfil de João Elétrica")).toBeNull();
  await testRouter.push("/client");
  profile.services[0].isActive = true;
  await testRouter.back();
  await screen.findByLabelText("Ver perfil de João Elétrica");
});
test("a late response from the previous category cannot replace the current search", async () => {
  completeFixture();
  const plumbing = {
    ...category,
    id: "20000000-0000-4000-8000-000000000002",
    name: "Encanador",
    slug: "hidraulica",
  };
  categoryRows.push(plumbing);
  const electric = published()[0];
  extraProviders = [
    {
      ...electric,
      id: "plumbing-provider",
      professionalName: "Oficina Hidráulica",
      services: [
        {
          ...electric.services[0],
          categoryId: plumbing.id,
          category: plumbing,
          title: "Troca de torneira",
        },
      ],
    },
  ];
  await publicEntry();
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const original = CatalogApi.prototype.providers;
  jest
    .spyOn(CatalogApi.prototype, "providers")
    .mockImplementation(async (query) => {
      const result = await original.call(new CatalogApi(), query);
      if (query?.categoryId === category.id) await gate;
      return result;
    });
  await testRouter.push(`/catalog/results?category=${category.id}`);
  await fireEvent.press(
    await screen.findByRole("button", { name: "Encanador" }),
  );
  await screen.findByLabelText("Ver perfil de Oficina Hidráulica");
  await act(async () => {
    release();
  });
  expect(screen.queryByLabelText("Ver perfil de João Elétrica")).toBeNull();
  expect(
    screen.getAllByRole("button", { name: "Ver perfil de Oficina Hidráulica" }),
  ).toHaveLength(1);
});
test("catalog loading, safe connection failure, retry and empty states are clear", async () => {
  let release!: () => void;
  block = new Promise<void>((resolve) => {
    release = resolve;
  });
  failed = true;
  await publicEntry();
  expect(screen.getByLabelText("Carregando dados")).toBeTruthy();
  await act(async () => {
    release();
  });
  expect(
    await screen.findByText("Não foi possível conectar ao catálogo."),
  ).toBeTruthy();
  expect(
    screen.queryByLabelText("Ver perfil demonstrativo de Ana Martins"),
  ).toBeNull();
  failed = false;
  block = null;
  await fireEvent.press(screen.getByText("Tentar novamente"));
  await fireEvent.press(
    await screen.findByRole("button", { name: "Eletricista" }),
  );
  expect(
    await screen.findByText("Nenhum profissional encontrado"),
  ).toBeTruthy();
});
test("provider validation avoids writes and expired private sessions return to the existing login flow", async () => {
  auth.value.profiles.provider = true;
  await renderRouter(routes, { initialUrl: "/login" });
  await screen.findByText("Que bom ter você aqui");
  await login();
  await testRouter.push("/client/profile");
  await fireEvent.press(screen.getByText("Mudar para prestador"));
  await screen.findByRole("button", {
    name: "Meus serviços. Pendente. Abrir etapa.",
  });
  await testRouter.push("/provider/services");
  await screen.findByText("Seu primeiro serviço começa aqui");
  await fireEvent.press(screen.getByText("Adicionar serviço"));
  expect(
    await screen.findByRole("button", { name: "Escolher serviços" }),
  ).toBeDisabled();
  expect(profile.services).toHaveLength(0);
  await customServiceForm();
  await fireEvent.changeText(
    screen.getByLabelText("Título do serviço"),
    "Reparo elétrico",
  );
  auth.forceUnauthorized = true;
  auth.failRefresh = new AuthFailure(401, "SESSION_EXPIRED", "Expired");
  await saveService();
  expect(
    await screen.findByText("Sua sessão expirou. Entre novamente."),
  ).toBeTruthy();
  expect(screen.getByLabelText("Senha")).toBeTruthy();
  expect(profile.services).toHaveLength(0);
});

async function providerEntry() {
  auth.value.profiles.provider = true;
  await renderRouter(routes, { initialUrl: "/login" });
  await screen.findByText("Que bom ter você aqui");
  await login();
  await testRouter.push("/client/profile");
  await fireEvent.press(screen.getByText("Mudar para prestador"));
  await screen.findByText("Meu espaço profissional");
}
async function servicesList() {
  await testRouter.push("/provider/services");
  await screen.findByRole("button", {
    name: "Adicionar serviço",
    disabled: false,
  });
}
test("provider checklist derives progress and the next action from actual active records, without requiring optional bio", async () => {
  await providerEntry();
  expect(
    await screen.findByRole("button", {
      name: "Meu perfil. Concluído. Abrir etapa.",
    }),
  ).toBeTruthy();
  expect(
    screen.getByRole("button", {
      name: "Meus serviços. Pendente. Abrir etapa.",
    }),
  ).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "Onde atendo. Pendente. Abrir etapa." }),
  ).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "Adicionar serviço" }),
  ).toBeTruthy();
  expect(
    screen.queryByText("Seu cadastro está visível para clientes"),
  ).toBeNull();
  completeFixture();
  profile.bio = null;
  await servicesList();
  await testRouter.push("/provider");
  expect(
    await screen.findByText("Seu cadastro está visível para clientes"),
  ).toBeTruthy();
  expect(
    screen.getByRole("button", {
      name: "Meus serviços. Concluído. Abrir etapa.",
    }),
  ).toBeTruthy();
  expect(
    screen.getByRole("button", {
      name: "Onde atendo. Concluído. Abrir etapa.",
    }),
  ).toBeTruthy();
  profile.services[0].category.isActive = false;
  await servicesList();
  await testRouter.push("/provider");
  expect(
    await screen.findByRole("button", { name: "Revisar meus serviços" }),
  ).toBeTruthy();
  expect(
    screen.queryByText("Seu cadastro está visível para clientes"),
  ).toBeNull();
});
test("a hide by the Omini team shows in the provider's own area with the date, never as visible", async () => {
  await providerEntry();
  completeFixture();
  const service = profile.services[0];
  profile.hiddenByModerationAt = "2026-12-12T10:00:00.000Z";
  service.hiddenByModerationAt = "2026-12-12T10:00:00.000Z";
  await servicesList();
  expect(screen.getByText("Oculto pela equipe")).toBeTruthy();
  expect(
    screen.getByText(
      "Oculto pela equipe Omini desde 12/12/2026: não aparece para clientes.",
    ),
  ).toBeTruthy();
  await testRouter.push("/provider");
  expect(await screen.findByText("Oculto pela equipe Omini")).toBeTruthy();
  expect(
    screen.getByText(/^Desde 12\/12\/2026, a equipe Omini mantém seu perfil/),
  ).toBeTruthy();
  expect(
    screen.queryByText("Seu cadastro está visível para clientes"),
  ).toBeNull();
  await testRouter.push("/provider/profile");
  expect(
    await screen.findByText(/a equipe Omini mantém seu perfil fora da busca/),
  ).toBeTruthy();

  // Profile back in the search, but its only service is still hidden.
  profile.hiddenByModerationAt = null;
  await servicesList();
  await testRouter.push("/provider");
  expect(
    await screen.findByText(/A equipe Omini ocultou seus serviços ativos/),
  ).toBeTruthy();
  expect(
    screen.queryByText("Seu cadastro está visível para clientes"),
  ).toBeNull();

  service.hiddenByModerationAt = null;
  await servicesList();
  expect(screen.queryByText("Oculto pela equipe")).toBeNull();
  await testRouter.push("/provider");
  expect(
    await screen.findByText("Seu cadastro está visível para clientes"),
  ).toBeTruthy();
  expect(screen.queryByText("Oculto pela equipe Omini")).toBeNull();
});
test("contextual help remains available before and after first setup and closes without mandatory tutorial", async () => {
  await providerEntry();
  expect(screen.queryByText("Por onde começo?")).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Ajuda" }));
  expect(screen.getByText("Por onde começo?")).toBeTruthy();
  await fireEvent.press(screen.getByText("Entendi"));
  await servicesList();
  await fireEvent.press(screen.getByRole("button", { name: "Ajuda" }));
  for (const title of [
    "Como cadastrar?",
    "Como editar?",
    "Como desativar?",
    "Como reativar?",
  ])
    expect(screen.getByText(title)).toBeTruthy();
  await fireEvent.press(screen.getByText("Entendi"));
  await fireEvent.press(screen.getByText("Adicionar serviço"));
  await customServiceForm();
  await fireEvent.changeText(
    screen.getByLabelText("Título do serviço"),
    "Troca de tomadas",
  );
  await fireEvent.press(screen.getByRole("button", { name: "Ajuda" }));
  expect(screen.getByText("Descrição opcional")).toBeTruthy();
  await fireEvent.press(screen.getByText("Entendi"));
  expect(screen.getByLabelText("Título do serviço")).toHaveDisplayValue(
    "Troca de tomadas",
  );
  await fireEvent.press(screen.getByText("Cancelar"));
  await fireEvent.press(await screen.findByText("Descartar alterações"));
  completeFixture();
  await testRouter.push("/provider");
  await screen.findByText("Seu cadastro está visível para clientes");
  await fireEvent.press(screen.getByRole("button", { name: "Ajuda" }));
  expect(screen.getByText("Quando apareço na busca?")).toBeTruthy();
  await fireEvent.press(screen.getByText("Entendi"));
});
test("modified forms preserve drafts on back/cancel and discard only after explicit confirmation", async () => {
  await providerEntry();
  await servicesList();
  expect(screen.queryByLabelText("Título do serviço")).toBeNull();
  await fireEvent.press(screen.getByText("Adicionar serviço"));
  await customServiceForm();
  await fireEvent.changeText(
    screen.getByLabelText("Título do serviço"),
    "Rascunho de instalação",
  );
  await fireEvent.press(screen.getByLabelText("Voltar"));
  expect(await screen.findByText("Sair sem salvar?")).toBeTruthy();
  await fireEvent.press(screen.getByText("Continuar editando"));
  expect(screen.getByLabelText("Título do serviço")).toHaveDisplayValue(
    "Rascunho de instalação",
  );
  await fireEvent.press(screen.getByText("Cancelar"));
  await fireEvent.press(await screen.findByText("Descartar alterações"));
  await screen.findByText("Seu primeiro serviço começa aqui");
  expect(requests.filter((r) => r.method !== "GET")).toHaveLength(0);
  await fireEvent.press(screen.getByText("Adicionar serviço"));
  expect(await customServiceForm()).toHaveDisplayValue("");
  await fireEvent.press(screen.getByText("Cancelar"));
  expect(
    await screen.findByText("Seu primeiro serviço começa aqui"),
  ).toBeTruthy();
  expect(screen.queryByText("Sair sem salvar?")).toBeNull();
});
test("manage menu is explicit and canceling visibility confirmation never mutates a service", async () => {
  completeFixture();
  await providerEntry();
  await servicesList();
  expect(screen.queryByLabelText("Título do serviço")).toBeNull();
  expect(screen.queryByText("Editar serviço")).toBeNull();
  await fireEvent.press(
    await screen.findByRole("button", {
      name: /^Editar serviço Reparo elétrico/,
    }),
  );
  expect(screen.getByRole("button", { name: "Editar serviço" })).toBeTruthy();
  await fireEvent.press(screen.getByText("Desativar serviço"));
  expect(
    screen.getByText(
      "Este serviço deixará de aparecer para clientes, mas continuará salvo. Você pode reativá-lo depois.",
    ),
  ).toBeTruthy();
  await fireEvent.press(screen.getByText("Cancelar"));
  expect(profile.services[0].isActive).toBe(true);
  expect(requests.filter((r) => r.method === "PATCH")).toHaveLength(0);
  await fireEvent.press(
    screen.getByRole("button", { name: /^Editar serviço Reparo elétrico/ }),
  );
  await fireEvent.press(screen.getByText("Desativar serviço"));
  await fireEvent.press(screen.getByText("Confirmar desativação"));
  await screen.findByText("Serviço desativado.");
  expect(profile.services).toHaveLength(1);
  expect(profile.services[0].isActive).toBe(false);
});
test("area management edits a saved record, supports whole-city coverage and keeps account data separate", async () => {
  completeFixture();
  await providerEntry();
  await testRouter.push("/provider/profile");
  await screen.findByText("Editar meu perfil profissional");
  expect(screen.queryByText("pessoa@example.test")).toBeNull();
  expect(screen.queryByLabelText("Bairro atendido")).toBeNull();
  await testRouter.push("/provider/areas");
  await fireEvent.press(
    await screen.findByRole("button", {
      name: /^Editar cidade Araranguá — SC/,
    }),
  );
  await fireEvent.press(screen.getByText("Editar cidade"));
  expect(await screen.findByLabelText("Cidade atendida")).toHaveDisplayValue(
    "Araranguá",
  );
  expect(screen.queryByLabelText("Bairro atendido")).toBeNull();
  await fireEvent.changeText(
    screen.getByLabelText("Cidade atendida"),
    "Criciúma",
  );
  expect(
    screen.getByText("Esta cidade será atendida integralmente."),
  ).toBeTruthy();
  await saveArea();
  await screen.findByText("Cidade de atendimento salva.");
  expect(
    await screen.findByRole("button", {
      name: "Editar cidade Criciúma — SC. Atendimento em toda a cidade",
    }),
  ).toBeTruthy();
  expect(profile.areas).toHaveLength(1);
  expect(profile.areas[0].city).toBe("Criciúma");
  await testRouter.push("/provider/profile");
  await fireEvent.press(screen.getByText("Minha conta"));
  expect(await screen.findByText("pessoa@example.test")).toBeTruthy();
  expect(screen.queryByLabelText("Nome profissional")).toBeNull();
});
test("form loading/retry/errors are clear and failed saves preserve the typed draft", async () => {
  await providerEntry();
  await servicesList();
  failed = true;
  await fireEvent.press(screen.getByText("Adicionar serviço"));
  await screen.findByText("Não foi possível conectar ao catálogo.");
  expect(screen.queryByLabelText("Título do serviço")).toBeNull();
  expect(screen.getByRole("button", { name: "Ajuda" })).toBeTruthy();
  failed = false;
  await fireEvent.press(screen.getByText("Tentar novamente"));
  await customServiceForm();
  await customServiceForm();
  await fireEvent.changeText(
    screen.getByLabelText("Título do serviço"),
    "Serviço que não pode ser perdido",
  );
  failed = true;
  await saveService();
  await screen.findByText("Não foi possível conectar ao catálogo.");
  expect(screen.getByText("Serviço que não pode ser perdido")).toBeTruthy();
  expect(profile.services).toHaveLength(0);
  expect(serviceSaveButton()).toBeEnabled();
});
test("saving prevents duplicate submissions and leaving while the request is pending", async () => {
  await providerEntry();
  await servicesList();
  await fireEvent.press(screen.getByText("Adicionar serviço"));
  await customServiceForm();
  await customServiceForm();
  await fireEvent.changeText(
    screen.getByLabelText("Título do serviço"),
    "Instalação de tomadas",
  );
  await prepareServiceSelection();
  let release!: () => void;
  block = new Promise<void>((resolve) => {
    release = resolve;
  });
  await saveService();
  expect(serviceSaveButton()).toBeDisabled();
  await saveService();
  await fireEvent.press(screen.getByLabelText("Voltar"));
  await screen.findByText("Salvando alterações");
  expect(screen.queryByText("Descartar alterações")).toBeNull();
  await fireEvent.press(screen.getByText("Continuar aqui"));
  await act(async () => {
    release();
  });
  await serviceSaved();
  expect(
    requests.filter(
      (r) => r.method === "POST" && r.path === "provider/me/services/batch",
    ),
  ).toHaveLength(1);
  expect(profile.services).toHaveLength(1);
});
test("dedicated provider forms cannot be opened anonymously or from a client-only account", async () => {
  await renderRouter(routes, { initialUrl: "/provider-setup/service" });
  await screen.findByText("Que bom ter você aqui");
  expect(screen.queryByLabelText("Título do serviço")).toBeNull();
  await login();
  await act(async () => router.push("/provider-setup/area"));
  expect(await screen.findByText("Adicionar perfil de prestador")).toBeTruthy();
  expect(screen.queryByLabelText("Cidade atendida")).toBeNull();
  expect(requests.filter((r) => r.path.startsWith("provider/me"))).toHaveLength(
    0,
  );
});

test("the first service leads to coverage and back to the completed professional checklist", async () => {
  await providerEntry();
  await fireEvent.press(
    await screen.findByRole("button", { name: "Adicionar serviço" }),
  );
  await customServiceForm();
  await customServiceForm();
  await fireEvent.changeText(
    screen.getByLabelText("Título do serviço"),
    "Instalação de tomadas",
  );
  await saveService();
  await serviceSaved();
  // Saving the first services opens the cities form directly.
  await screen.findByLabelText("Cidade atendida");
  expect(screen.queryByLabelText("Bairro atendido")).toBeNull();
  await fireEvent.changeText(
    screen.getByLabelText("Cidade atendida"),
    "Araranguá",
  );
  await selectTypedCity("SC");
  await saveArea();
  expect(screen.queryByRole("button", { name: "Ver meu painel" })).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Painel" }));
  expect(
    await screen.findByText("Seu cadastro está visível para clientes"),
  ).toBeTruthy();
  expect(
    screen.getByRole("button", {
      name: "Onde atendo. Concluído. Abrir etapa.",
    }),
  ).toBeTruthy();
});

async function nativeBack() {
  // Dispatches the same GO_BACK navigation intent used by native back; it does not exercise an iOS gesture recognizer.
  await act(async () => router.back());
}
const providerSections = [
  { path: "/provider/services", step: "Meus serviços", title: "Meus serviços" },
  { path: "/provider/profile", step: "Meu perfil", title: "Meu perfil" },
  { path: "/provider/areas", step: "Onde atendo", title: "Onde atendo" },
] as const;

test("every provider section opens as a stack page and native back returns to the dashboard without changing saved data", async () => {
  completeFixture();
  const saved = clone(profile);
  await providerEntry();
  for (const section of providerSections) {
    await fireEvent.press(
      await screen.findByRole("button", {
        name: `${section.step}. Concluído. Abrir etapa.`,
      }),
    );
    await screen.findByRole("header", { name: section.title });
    expect(screen).toHavePathname(section.path);
    expect(screen.getByRole("button", { name: "Voltar" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Painel" })).toBeNull();
    await nativeBack();
    expect(
      await screen.findByRole("header", { name: "Meu espaço profissional" }),
    ).toBeTruthy();
    expect(screen).toHavePathname("/provider");
  }
  expect(profile).toEqual(saved);
  expect(requests.filter((request) => request.method !== "GET")).toHaveLength(
    0,
  );
});

test.each(["services", "profile", "areas"] as const)(
  "saving the %s form returns to its own section, then back returns to dashboard",
  async (section) => {
    // With a city already saved, new services return to their own list.
    if (section === "services")
      profile.areas = [
        {
          id: "50000000-0000-4000-8000-000000000001",
          city: "Araranguá",
          state: "SC",
          neighborhood: "",
          isActive: true,
        },
      ];
    await providerEntry();
    const target = providerSections.find((item) =>
      item.path.endsWith(section),
    )!;
    await fireEvent.press(
      await screen.findByRole("button", {
        name: new RegExp(`^${target.step}\\.`),
      }),
    );
    await screen.findByRole("header", { name: target.title });
    if (section === "services") {
      await fireEvent.press(
        screen.getByRole("button", { name: "Adicionar serviço" }),
      );
      await customServiceForm();
      await fireEvent.changeText(
        screen.getByLabelText("Título do serviço"),
        "Instalação de tomadas",
      );
      await saveService();
      await serviceSaved();
      expect(profile.services).toHaveLength(1);
    } else if (section === "profile") {
      await fireEvent.press(
        await screen.findByText("Editar meu perfil profissional"),
      );
      await screen.findByLabelText("Nome profissional");
      await fireEvent.changeText(
        screen.getByLabelText("Nome profissional"),
        "João Elétrica",
      );
      await fireEvent.press(
        screen.getByRole("button", { name: "Salvar perfil" }),
      );
      await screen.findByText("Perfil profissional salvo.");
      expect(profile.professionalName).toBe("João Elétrica");
    } else {
      await fireEvent.press(
        screen.getByRole("button", { name: "Adicionar cidades" }),
      );
      await screen.findByLabelText("Cidade atendida");
      await fireEvent.changeText(
        screen.getByLabelText("Cidade atendida"),
        "Araranguá",
      );
      await selectTypedCity("SC");
      await saveArea();
      await screen.findByText("Cidade de atendimento salva.");
      expect(profile.areas).toHaveLength(1);
    }
    expect(screen).toHavePathname(target.path);
    await nativeBack();
    expect(
      await screen.findByRole("header", { name: "Meu espaço profissional" }),
    ).toBeTruthy();
    expect(screen).toHavePathname("/provider");
  },
);

test("account reopens the professional dashboard in the same mode without a client round trip", async () => {
  completeFixture();
  await providerEntry();
  await fireEvent.press(screen.getByRole("button", { name: "Minha conta" }));
  await screen.findByText("pessoa@example.test");
  expect(
    screen.getByRole("button", { name: "Mudar para cliente" }),
  ).toBeTruthy();
  expect(
    screen.queryByRole("button", { name: "Mudar para prestador" }),
  ).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Painel" }));
  await screen.findByRole("header", { name: "Meu espaço profissional" });
  expect(screen).toHavePathname("/provider");
  await fireEvent.press(
    screen.getByRole("button", {
      name: "Meus serviços. Concluído. Abrir etapa.",
    }),
  );
  await screen.findByRole("header", { name: "Meus serviços" });
  await fireEvent.press(screen.getByRole("button", { name: "Voltar" }));
  await screen.findByRole("header", { name: "Meu espaço profissional" });
  expect(screen).toHavePathname("/provider");
  expect(auth.value.profiles).toEqual({ client: true, provider: true });
});

test("welcome offers explicit professional entry while leaving the selected client experience unchanged until tapped", async () => {
  auth.value.profiles.provider = true;
  await renderRouter(routes, { initialUrl: "/login" });
  await screen.findByText("Que bom ter você aqui");
  await login();
  await testRouter.push("/");
  expect(
    screen.getByRole("button", { name: "Meu espaço profissional" }),
  ).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Minha conta" }));
  expect(
    await screen.findByRole("button", { name: "Mudar para prestador" }),
  ).toBeTruthy();
  await nativeBack();
  await fireEvent.press(
    screen.getByRole("button", { name: "Meu espaço profissional" }),
  );
  expect(
    await screen.findByRole("header", { name: "Meu espaço profissional" }),
  ).toBeTruthy();
  expect(screen).toHavePathname("/provider");
  await fireEvent.press(screen.getByRole("button", { name: "Minha conta" }));
  await fireEvent.press(
    await screen.findByRole("button", { name: "Mudar para cliente" }),
  );
  await screen.findByText("De que você precisa hoje?");
  await testRouter.push("/client/profile");
  await fireEvent.press(
    await screen.findByRole("button", { name: "Meu espaço profissional" }),
  );
  expect(
    await screen.findByRole("header", { name: "Meu espaço profissional" }),
  ).toBeTruthy();
});

test("explicit professional entry from demo account restores the real catalog without changing modes automatically", async () => {
  await providerEntry();
  await fireEvent.press(screen.getByRole("button", { name: "Minha conta" }));
  await fireEvent.press(await screen.findByText("Voltar às boas-vindas"));
  await fireEvent.press(screen.getByText("Explorar Omini"));
  await fireEvent.press(screen.getByText("Conhecer o modo prestador"));
  await screen.findByText("Seu talento faz a diferença.");
  await fireEvent.press(screen.getByRole("button", { name: "Minha conta" }));
  await fireEvent.press(
    await screen.findByRole("button", { name: "Abrir meu cadastro real" }),
  );
  expect(
    await screen.findByRole("header", { name: "Meu espaço profissional" }),
  ).toBeTruthy();
  expect(screen.queryByText("Painel demonstrativo")).toBeNull();
  await fireEvent.press(
    await screen.findByRole("button", {
      name: "Meus serviços. Pendente. Abrir etapa.",
    }),
  );
  expect(
    await screen.findByText("Seu primeiro serviço começa aqui"),
  ).toBeTruthy();
});

const directProviderRoutes = [
  { path: "/provider/account", section: "Minha conta", form: false },
  { path: "/provider/services", section: "Meus serviços", form: false },
  { path: "/provider/profile", section: "Meu perfil", form: false },
  { path: "/provider/areas", section: "Onde atendo", form: false },
  { path: "/provider/services/edit", section: "Meus serviços", form: true },
  { path: "/provider/profile/edit", section: "Meu perfil", form: true },
  { path: "/provider/areas/edit", section: "Onde atendo", form: true },
  {
    path: "/provider-setup/service?id=40000000-0000-4000-8000-000000000001",
    section: "Meus serviços",
    form: true,
  },
  { path: "/provider-setup/profile", section: "Meu perfil", form: true },
  {
    path: "/provider-setup/area?id=50000000-0000-4000-8000-000000000001",
    section: "Onde atendo",
    form: true,
  },
  { path: "/provider-setup/areas", section: "Onde atendo", form: false },
];
test.each(directProviderRoutes)(
  "cold restored deep link $path has a section/dashboard back hierarchy without account history",
  async ({ path, section, form }) => {
    completeFixture();
    const saved = clone(profile);
    auth.value.profiles = { client: false, provider: true };
    const read = jest.mocked(SecureStore.getItemAsync);
    read.mockResolvedValue(
      JSON.stringify({ token: "x".repeat(43), intent: "refresh" }),
    );
    try {
      await renderRouter(routes, { initialUrl: path });
      if (form) {
        const label =
          section === "Meus serviços"
            ? "Título do serviço"
            : section === "Meu perfil"
              ? "Nome profissional"
              : "Cidade atendida";
        if (label === "Título do serviço") await customServiceForm();
        else await screen.findByLabelText(label);
        if (path.includes("?id="))
          expect(screen.getByLabelText(label)).toHaveDisplayValue(
            section === "Meus serviços" ? "Reparo elétrico" : "Araranguá",
          );
        await nativeBack();
      }
      await screen.findByRole("header", { name: section });
      await nativeBack();
      expect(
        await screen.findByRole("header", { name: "Meu espaço profissional" }),
      ).toBeTruthy();
      expect(screen).toHavePathname("/provider");
      expect(profile).toEqual(saved);
      expect(requests.filter((r) => r.method !== "GET")).toHaveLength(0);
    } finally {
      read.mockResolvedValue(null);
    }
  },
);

test("native back and dashboard dismissal both protect a dirty form until discard is confirmed", async () => {
  completeFixture();
  const saved = clone(profile);
  await providerEntry();
  await servicesList();
  await fireEvent.press(screen.getByText("Adicionar serviço"));
  await customServiceForm();
  await fireEvent.changeText(
    screen.getByLabelText("Título do serviço"),
    "Rascunho protegido",
  );
  await nativeBack();
  await fireEvent.press(await screen.findByText("Continuar editando"));
  expect(screen.getByLabelText("Título do serviço")).toHaveDisplayValue(
    "Rascunho protegido",
  );
  await act(async () => router.dismissTo("/provider"));
  await fireEvent.press(await screen.findByText("Descartar alterações"));
  expect(screen).toHavePathname("/provider");
  expect(
    await screen.findByRole("header", { name: "Meu espaço profissional" }),
  ).toBeTruthy();
  expect(screen).toHavePathname("/provider");
  expect(profile).toEqual(saved);
  expect(requests.filter((r) => r.method !== "GET")).toHaveLength(0);
});

test("continuing from the first service to coverage replaces the section so back after saving still reaches dashboard", async () => {
  await providerEntry();
  await fireEvent.press(
    await screen.findByRole("button", { name: "Adicionar serviço" }),
  );
  await customServiceForm();
  await fireEvent.changeText(
    screen.getByLabelText("Título do serviço"),
    "Instalação de tomadas",
  );
  await saveService();
  await serviceSaved();
  // Saving the first services opens the cities form directly.
  await screen.findByLabelText("Cidade atendida");
  await fireEvent.changeText(
    screen.getByLabelText("Cidade atendida"),
    "Araranguá",
  );
  await selectTypedCity("SC");
  await saveArea();
  await screen.findByText("Cidade de atendimento salva.");
  expect(screen).toHavePathname("/provider/areas");
  await nativeBack();
  await screen.findByRole("header", { name: "Meu espaço profissional" });
  expect(screen).toHavePathname("/provider");
  expect(profile.services).toHaveLength(1);
  expect(profile.areas).toHaveLength(1);
});

test("professional profile no longer duplicates coverage; cities open from the dashboard", async () => {
  completeFixture();
  await providerEntry();
  await fireEvent.press(
    await screen.findByRole("button", {
      name: "Meu perfil. Concluído. Abrir etapa.",
    }),
  );
  await screen.findByRole("header", { name: "Meu perfil" });
  expect(screen.queryByRole("button", { name: "Onde atendo" })).toBeNull();
  await nativeBack();
  await fireEvent.press(
    await screen.findByRole("button", {
      name: "Onde atendo. Concluído. Abrir etapa.",
    }),
  );
  await screen.findByRole("header", { name: "Onde atendo" });
  expect(screen.getByRole("header", { name: "Santa Catarina" })).toBeTruthy();
  expect(screen.getByText("1 cidade cadastrada · 1 ativa")).toBeTruthy();
  await nativeBack();
  await screen.findByRole("header", { name: "Meu espaço profissional" });
  expect(screen).toHavePathname("/provider");
});

test("professional bottom navigation is unique, labelled and keeps the three approved dashboard steps", async () => {
  completeFixture();
  await providerEntry();
  expect(
    screen.getAllByLabelText("Navegação do espaço profissional"),
  ).toHaveLength(1);
  for (const name of ["Painel", "Solicitações", "Minha conta"])
    expect(screen.getAllByRole("button", { name })).toHaveLength(1);
  expect(
    screen.getByRole("button", { name: "Painel", selected: true }),
  ).toBeTruthy();
  for (const step of ["Meu perfil", "Meus serviços", "Onde atendo"])
    expect(
      await screen.findByRole("button", {
        name: `${step}. Concluído. Abrir etapa.`,
      }),
    ).toBeTruthy();
  expect(
    screen.queryByRole("button", { name: "Solicitações recebidas" }),
  ).toBeNull();
  await fireEvent.press(
    screen.getByRole("button", {
      name: "Meus serviços. Concluído. Abrir etapa.",
    }),
  );
  await screen.findByRole("header", { name: "Meus serviços" });
  expect(
    screen.getByRole("button", { name: "Painel", selected: true }),
  ).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Painel" }));
  await screen.findByRole("header", { name: "Meu espaço profissional" });
  expect(screen).toHavePathname("/provider");
});

test.each([
  {
    first: "Minha conta",
    second: "Solicitações",
    path: "/provider/requests",
    heading: "Solicitações recebidas",
  },
  {
    first: "Solicitações",
    second: "Minha conta",
    path: "/provider/account",
    heading: "Minha conta",
  },
])(
  "bottom navigation $first to $second preserves dashboard as native back destination",
  async ({ first, second, path, heading }) => {
    completeFixture();
    const saved = clone(profile);
    await providerEntry();
    await fireEvent.press(screen.getByRole("button", { name: first }));
    await screen.findByRole("button", { name: first, selected: true });
    await fireEvent.press(screen.getByRole("button", { name: second }));
    await screen.findByRole("header", { name: heading });
    expect(screen).toHavePathname(path);
    expect(
      screen.getByRole("button", { name: second, selected: true }),
    ).toBeTruthy();
    // Re-selecting the current item must not push another screen.
    await fireEvent.press(screen.getByRole("button", { name: second }));
    await nativeBack();
    await screen.findByRole("header", { name: "Meu espaço profissional" });
    expect(screen).toHavePathname("/provider");
    expect(profile).toEqual(saved);
    expect(requests.filter((r) => r.method !== "GET")).toHaveLength(0);
  },
);

test("all professional forms hide bottom navigation and restore it when canceled without losing stack hierarchy", async () => {
  completeFixture();
  await providerEntry();
  for (const item of [
    {
      section: "Meus serviços",
      open: "Adicionar serviço",
      label: "Título do serviço",
    },
    {
      section: "Meu perfil",
      open: "Editar meu perfil profissional",
      label: "Nome profissional",
    },
    {
      section: "Onde atendo",
      open: "Adicionar cidades",
      label: "Cidade atendida",
    },
  ]) {
    await fireEvent.press(
      await screen.findByRole("button", {
        name: `${item.section}. Concluído. Abrir etapa.`,
      }),
    );
    await fireEvent.press(
      await screen.findByRole("button", { name: item.open }),
    );
    if (item.label === "Título do serviço") await customServiceForm();
    else await screen.findByLabelText(item.label);
    expect(
      screen.queryByLabelText("Navegação do espaço profissional"),
    ).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Cancelar" }));
    await screen.findByRole("header", { name: item.section });
    expect(
      screen.getByLabelText("Navegação do espaço profissional"),
    ).toBeTruthy();
    await nativeBack();
    await screen.findByRole("header", { name: "Meu espaço profissional" });
  }
});

test("enlarged text on a narrow screen keeps every bottom destination available and functional", async () => {
  jest
    .spyOn(ReactNative, "useWindowDimensions")
    .mockReturnValue({ width: 320, height: 568, scale: 2, fontScale: 2 });
  await providerEntry();
  for (const name of ["Painel", "Solicitações", "Minha conta"])
    expect(screen.getByRole("button", { name })).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Minha conta" }));
  await screen.findByRole("header", { name: "Minha conta" });
  expect(
    screen.queryByRole("button", { name: "Meu espaço profissional" }),
  ).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Painel" }));
  await screen.findByRole("header", { name: "Meu espaço profissional" });
  expect(screen).toHavePathname("/provider");
});

test("professional profile and public real catalog query empty reviews without invented scores or publication requests", async () => {
  completeFixture();
  await providerEntry();
  await fireEvent.press(
    await screen.findByRole("button", {
      name: "Meu perfil. Concluído. Abrir etapa.",
    }),
  );
  expect(
    await screen.findByRole("header", { name: "Avaliações" }),
  ).toBeTruthy();
  expect(await screen.findByText("Ainda não há avaliações.")).toBeTruthy();
  expect(
    screen.getByText(
      "Depois de realizar serviços pelo Omini, seus clientes poderão avaliar seu atendimento.",
    ),
  ).toBeTruthy();
  expect(screen.queryByText(/⭐ ·/)).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Minha conta" }));
  await fireEvent.press(
    await screen.findByRole("button", { name: "Mudar para cliente" }),
  );
  await screen.findByText("De que você precisa hoje?");
  await fireEvent.press(
    await screen.findByRole("button", { name: "Eletricista" }),
  );
  await fireEvent.press(
    await screen.findByRole("button", { name: "Ver perfil de João Elétrica" }),
  );
  expect(
    await screen.findByRole("header", { name: "Avaliações" }),
  ).toBeTruthy();
  expect(await screen.findByText("Ainda não há avaliações.")).toBeTruthy();
  expect(screen.queryByText(/⭐ ·/)).toBeNull();
  expect(
    requests.some(
      (request) => /reviews/.test(request.path) && request.method !== "GET",
    ),
  ).toBe(false);
  expect(
    requests.some((request) => request.path.startsWith("reviews/providers/")),
  ).toBe(true);
});

test("legacy districts render as one active municipality and deactivate/reactivate together without account or Stack regressions", async () => {
  completeFixture();
  profile.areas[0].isActive = false;
  profile.areas.push({
    ...profile.areas[0],
    id: "50000000-0000-4000-8000-000000000002",
    neighborhood: "Polícia rodoviária",
    isActive: true,
  });
  await providerEntry();
  await testRouter.push("/provider/areas");
  await screen.findByRole("header", { name: "Onde atendo" });
  expect(
    screen.getAllByRole("button", { name: /^Editar cidade Araranguá — SC/ }),
  ).toHaveLength(1);
  expect(screen.queryByText(/Polícia rodoviária|Centro/)).toBeNull();
  await fireEvent.press(
    screen.getByRole("button", { name: /^Editar cidade Araranguá — SC/ }),
  );
  await fireEvent.press(screen.getByText("Desativar cidade"));
  await fireEvent.press(screen.getByText("Confirmar desativação"));
  await screen.findByText("Cidade desativada.");
  expect(profile.areas.every((a) => !a.isActive)).toBe(true);
  await fireEvent.press(
    screen.getByRole("button", { name: /^Editar cidade Araranguá — SC/ }),
  );
  await fireEvent.press(screen.getByText("Reativar cidade"));
  await fireEvent.press(screen.getByText("Confirmar reativação"));
  await screen.findByText("Cidade reativada.");
  expect(profile.areas.every((a) => a.isActive)).toBe(true);
  expect(profile.areas.map((a) => a.neighborhood)).toEqual([
    "Centro",
    "Polícia rodoviária",
  ]);
  await fireEvent.press(screen.getByRole("button", { name: "Painel" }));
  await screen.findByRole("header", { name: "Meu espaço profissional" });
});

test("multiple categories and specialties keep editable descriptions and save once as separate services", async () => {
  categoryRows.push({
    id: "20000000-0000-4000-8000-000000000002",
    name: "Encanador",
    slug: "hidraulica",
    isActive: true,
  });
  await providerEntry();
  await servicesList();
  await fireEvent.press(screen.getByText("Adicionar serviço"));
  await fireEvent.press(
    await screen.findByRole("radio", { name: "Eletricista" }),
  );
  await fireEvent.press(screen.getByText("Escolher serviços"));
  for (const name of ["Eletricista residencial", "Eletricista predial"])
    await fireEvent.press(screen.getByRole("checkbox", { name }));
  expect(
    screen.getByRole("checkbox", { name: "Eletricista residencial" }).props
      .accessibilityState.checked,
  ).toBe(true);
  await fireEvent.press(screen.getByText("Escolher outra categoria"));
  await fireEvent.press(screen.getByRole("radio", { name: "Encanador" }));
  await fireEvent.press(screen.getByText("Escolher serviços"));
  await fireEvent.press(
    screen.getByRole("checkbox", { name: "Reparo de vazamentos" }),
  );
  await fireEvent.press(screen.getByText("Revisar descrições"));
  expect(screen.getByText("3 serviços selecionados")).toBeTruthy();
  expect(
    screen.getByLabelText("Descrição de Eletricista residencial").props.value,
  ).toMatch(/tomadas/);
  await fireEvent.changeText(
    screen.getByLabelText("Descrição de Eletricista residencial"),
    "Descrição individual escolhida por mim.",
  );
  await fireEvent.changeText(
    screen.getByLabelText("Descrição de Reparo de vazamentos"),
    "",
  );
  await fireEvent.press(screen.getByText("Adicionar outra categoria"));
  await fireEvent.press(screen.getByText("Revisar descrições"));
  expect(
    screen.getByLabelText("Descrição de Eletricista residencial"),
  ).toHaveDisplayValue("Descrição individual escolhida por mim.");
  expect(
    screen.getByLabelText("Descrição de Reparo de vazamentos"),
  ).toHaveDisplayValue("");
  let release!: () => void;
  block = new Promise<void>((r) => {
    release = r;
  });
  try {
    const button = screen.getByRole("button", {
      name: "Salvar serviços selecionados",
    });
    await fireEvent.press(button);
    await fireEvent.press(button);
    expect(
      requests.filter((r) => r.method === "POST" && r.path.endsWith("/batch")),
    ).toHaveLength(1);
    await act(async () => {
      release();
    });
    await screen.findByText("Serviços salvos.");
    expect(profile.services).toHaveLength(3);
    expect(new Set(profile.services.map((s) => s.id)).size).toBe(3);
    expect(
      profile.services.find((s) => s.title === "Eletricista residencial")
        ?.description,
    ).toBe("Descrição individual escolhida por mim.");
    expect(
      profile.services.find((s) => s.title === "Reparo de vazamentos")
        ?.description,
    ).toBeNull();
  } finally {
    release();
    block = null;
  }
});

test("my services are grouped by category and add-in-category opens that category's services", async () => {
  const plumbing: CatalogCategory = {
    id: "20000000-0000-4000-8000-000000000002",
    name: "Encanador",
    slug: "hidraulica",
    isActive: true,
  };
  categoryRows.push(plumbing);
  const service = (
    n: number,
    cat: CatalogCategory,
    title: string,
    isActive = true,
  ) => ({
    id: `40000000-0000-4000-8000-00000000000${n}`,
    categoryId: cat.id,
    title,
    description: `Descrição ${n}.`,
    isActive,
    category: cat,
  });
  profile.services = [
    service(1, category, "Eletricista residencial"),
    service(2, plumbing, "Reparo de vazamentos", false),
    service(3, category, "Eletricista predial"),
    service(4, plumbing, "Reparos hidráulicos"),
  ];
  await providerEntry();
  await servicesList();
  const headers = screen
    .getAllByRole("header")
    .map((h) => h.props.children)
    .filter((t) => t === "Eletricista" || t === "Encanador");
  expect(headers).toEqual(["Eletricista", "Encanador"]);
  // Collapsed: a one-line summary per category and no management rows.
  expect(screen.getByText("2 serviços · 2 de 2 ativos")).toBeTruthy();
  expect(screen.getByText("2 serviços · 1 de 2 ativos")).toBeTruthy();
  expect(
    screen.getByText("Eletricista residencial · Eletricista predial"),
  ).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Editar serviço / })).toBeNull();
  expect(screen.queryByText("+ Adicionar em Encanador")).toBeNull();
  const electric = screen.getByRole("button", { name: /^Eletricista\. / });
  expect(electric.props.accessibilityState.expanded).toBe(false);
  await fireEvent.press(electric);
  expect(
    screen.getByRole("button", { name: /^Eletricista\. / }).props
      .accessibilityState.expanded,
  ).toBe(true);
  expect(
    screen.getAllByRole("button", { name: /^Editar serviço / }),
  ).toHaveLength(2);
  await fireEvent.press(screen.getByRole("button", { name: /^Encanador\. / }));
  expect(screen.getAllByText("Inativo")).toHaveLength(1);
  expect(screen.queryByText("Ativo")).toBeNull();
  const order = screen
    .getAllByRole("button", { name: /^Editar serviço / })
    .map((b) => b.props.accessibilityLabel.split(".")[0]);
  expect(order).toEqual([
    "Editar serviço Eletricista residencial",
    "Editar serviço Eletricista predial",
    "Editar serviço Reparos hidráulicos",
    "Editar serviço Reparo de vazamentos",
  ]);
  await fireEvent.press(screen.getByText("+ Adicionar em Encanador"));
  expect(
    await screen.findByText("Encanador · escolha quantos serviços quiser"),
  ).toBeTruthy();
  const leak = screen.getByRole("checkbox", { name: "Reparo de vazamentos" });
  expect(leak.props.accessibilityState.disabled).toBe(true);
  expect(
    screen.getByRole("checkbox", { name: "Troca de torneiras e registros" })
      .props.accessibilityState.disabled,
  ).toBe(false);
  expect(screen.queryByRole("radio", { name: "Eletricista" })).toBeNull();
});

test("lost batch response repeats the same snapshot without duplicate or overwritten records", async () => {
  await providerEntry();
  await servicesList();
  await fireEvent.press(screen.getByText("Adicionar serviço"));
  await fireEvent.press(
    await screen.findByRole("radio", { name: "Eletricista" }),
  );
  await fireEvent.press(screen.getByText("Escolher serviços"));
  await fireEvent.press(
    screen.getByRole("checkbox", { name: "Eletricista residencial" }),
  );
  await fireEvent.press(screen.getByText("Revisar descrições"));
  const original = ProviderApi.prototype.createServicesBatch;
  let first = true;
  const create = jest
    .spyOn(ProviderApi.prototype, "createServicesBatch")
    .mockImplementation(async function (this: ProviderApi, input) {
      const result = await original.call(this, input);
      if (first) {
        first = false;
        throw new AuthFailure(0, "NETWORK", "Resposta não confirmada.");
      }
      return result;
    });
  await fireEvent.press(screen.getByText("Salvar serviços selecionados"));
  await screen.findByText("Resposta não confirmada.");
  expect(profile.services).toHaveLength(1);
  profile.services[0].description = "Editado em outro momento.";
  expect(
    screen.getByLabelText("Descrição de Eletricista residencial").props
      .editable,
  ).toBe(false);
  await fireEvent.press(screen.getByText("Salvar serviços selecionados"));
  await screen.findByText("Serviços salvos.");
  expect(create.mock.calls[1]).toEqual(create.mock.calls[0]);
  expect(profile.services).toHaveLength(1);
  expect(profile.services[0].description).toBe("Editado em outro momento.");
});

test("an unmapped real category offers a manual specialty with an editable filled suggestion", async () => {
  categoryRows.push({
    id: "20000000-0000-4000-8000-000000000003",
    name: "Restauração",
    slug: "restauracao",
    isActive: true,
  });
  await providerEntry();
  await servicesList();
  await fireEvent.press(screen.getByText("Adicionar serviço"));
  await fireEvent.press(
    await screen.findByRole("radio", { name: "Restauração" }),
  );
  await fireEvent.press(screen.getByText("Escolher serviços"));
  await fireEvent.changeText(
    screen.getByLabelText("Título do serviço"),
    "Restauração de vitrais",
  );
  await fireEvent.press(screen.getByText("Adicionar à seleção"));
  await fireEvent.press(screen.getByText("Revisar descrições"));
  expect(
    screen.getByLabelText("Descrição de Restauração de vitrais").props.value,
  ).toMatch(/restauração de vitrais/);
  await fireEvent.press(screen.getByText("Salvar serviços selecionados"));
  await screen.findByText("Serviços salvos.");
  expect(profile.services[0].categoryId).toBe(categoryRows[1].id);
});

test("an already registered paused specialty is not duplicated or reactivated by the selection UI", async () => {
  completeFixture();
  profile.services[0].title = "Eletricista residencial";
  profile.services[0].isActive = false;
  const before = clone(profile.services);
  await providerEntry();
  await servicesList();
  await fireEvent.press(screen.getByText("Adicionar serviço"));
  await fireEvent.press(
    await screen.findByRole("radio", { name: "Eletricista" }),
  );
  await fireEvent.press(screen.getByText("Escolher serviços"));
  expect(
    screen.getByRole("checkbox", { name: "Eletricista residencial" }),
  ).toBeDisabled();
  await fireEvent.press(
    screen.getByRole("checkbox", { name: "Eletricista residencial" }),
  );
  expect(screen.getByText("0 serviços selecionados")).toBeTruthy();
  expect(profile.services).toEqual(before);
});

test("manual specialty drafts survive category changes and cannot be silently omitted from a saved batch", async () => {
  categoryRows.push({
    id: "20000000-0000-4000-8000-000000000002",
    name: "Encanador",
    slug: "hidraulica",
    isActive: true,
  });
  await providerEntry();
  await servicesList();
  await fireEvent.press(screen.getByText("Adicionar serviço"));
  await fireEvent.press(
    await screen.findByRole("radio", { name: "Eletricista" }),
  );
  await fireEvent.press(screen.getByText("Escolher serviços"));
  await fireEvent.press(
    screen.getByRole("checkbox", { name: "Eletricista residencial" }),
  );
  await fireEvent.press(screen.getByText("Outro serviço"));
  await fireEvent.changeText(
    screen.getByLabelText("Título do serviço"),
    "Automação residencial",
  );
  await fireEvent.changeText(
    screen.getByLabelText("Descrição do serviço"),
    "Meu escopo personalizado.",
  );
  await fireEvent.press(screen.getByText("Escolher outra categoria"));
  await fireEvent.press(screen.getByRole("radio", { name: "Encanador" }));
  await fireEvent.press(screen.getByText("Escolher serviços"));
  await fireEvent.press(screen.getByText("Revisar descrições"));
  expect(
    screen.getByText(
      "Adicione o outro serviço à seleção ou limpe seus campos antes de revisar.",
    ),
  ).toBeTruthy();
  expect(screen.getByLabelText("Título do serviço")).toHaveDisplayValue(
    "Automação residencial",
  );
  expect(screen.getByLabelText("Descrição do serviço")).toHaveDisplayValue(
    "Meu escopo personalizado.",
  );
  await fireEvent.press(screen.getByText("Adicionar à seleção"));
  await fireEvent.press(screen.getByText("Revisar descrições"));
  expect(
    screen.getByLabelText("Descrição de Automação residencial"),
  ).toHaveDisplayValue("Meu escopo personalizado.");
  await fireEvent.press(screen.getByText("Salvar serviços selecionados"));
  await screen.findByText("Serviços salvos.");
  expect(profile.services).toHaveLength(2);
  expect(profile.services.every((s) => s.categoryId === category.id)).toBe(
    true,
  );
});

test("a typed town without a selected suggestion cannot be saved and a selected code fills the UF", async () => {
  await providerEntry();
  await testRouter.push("/provider/areas/edit");
  await fireEvent.changeText(
    await screen.findByLabelText("Cidade atendida"),
    "Ararangua",
  );
  await fireEvent.press(screen.getByText("Salvar cidade"));
  expect(
    await screen.findByText(
      "Selecione um município nas sugestões. A UF será preenchida automaticamente.",
    ),
  ).toBeTruthy();
  expect(profile.areas).toHaveLength(0);
  await fireEvent.press(
    screen.getByRole("checkbox", { name: "Araranguá — SC" }),
  );
  expect(screen.getByText("1 cidade selecionada")).toBeTruthy();
  await fireEvent.press(screen.getByText("Salvar cidade"));
  await screen.findByText("Cidade de atendimento salva.");
  const write = requests.find(
    (r) => r.method === "POST" && r.path === "provider/me/areas",
  );
  expect(write?.body).toMatchObject({
    city: "Araranguá",
    state: "SC",
    municipalityCode: "4201406",
  });
});

test("editing a saved city keeps a single choice and fills the UF", async () => {
  completeFixture();
  await providerEntry();
  await testRouter.push(
    "/provider/areas/edit?id=50000000-0000-4000-8000-000000000001",
  );
  expect(await screen.findByLabelText("Estado atendido")).toHaveTextContent(
    "UF: SC",
  );
  await fireEvent.press(screen.getByLabelText("Alterar município"));
  await fireEvent.changeText(screen.getByLabelText("Cidade atendida"), "crici");
  await fireEvent.press(screen.getByRole("button", { name: "Criciúma — SC" }));
  expect(screen.getByLabelText("Estado atendido")).toHaveTextContent("UF: SC");
  await fireEvent.press(screen.getByText("Salvar cidade"));
  await screen.findByText("Cidade de atendimento salva.");
  expect(profile.areas.map((a) => a.city)).toEqual(["Criciúma"]);
});

test("several cities are marked from the dropdown and saved in one step, skipping registered ones", async () => {
  completeFixture();
  await providerEntry();
  await testRouter.push("/provider/areas/edit");
  const field = await screen.findByLabelText("Cidade atendida");
  // Nothing is listed until the provider types.
  expect(screen.queryByRole("checkbox")).toBeNull();
  await fireEvent.changeText(field, "arara");
  const registered = screen.getByRole("checkbox", { name: "Araranguá — SC" });
  expect(registered.props.accessibilityState.disabled).toBe(true);
  // Each mark clears the field so the next search starts without saving.
  for (const [typed, name] of [
    ["crici", "Criciúma — SC"],
    ["icara", "Içara — SC"],
    ["sombrio", "Sombrio — SC"],
  ]) {
    await fireEvent.changeText(field, typed);
    await fireEvent.press(screen.getByRole("checkbox", { name }));
    expect(field.props.value).toBe("");
    expect(screen.queryByRole("checkbox")).toBeNull();
  }
  expect(screen.getByText("3 cidades selecionadas")).toBeTruthy();
  await fireEvent.press(
    screen.getByRole("button", { name: "Remover Içara — SC" }),
  );
  expect(screen.getByText("2 cidades selecionadas")).toBeTruthy();
  await fireEvent.press(screen.getByText("Salvar 2 cidades"));
  await screen.findByText("2 cidades de atendimento salvas.");
  expect(screen).toHavePathname("/provider/areas");
  expect(profile.areas.map((a) => a.city).sort()).toEqual([
    "Araranguá",
    "Criciúma",
    "Sombrio",
  ]);
});

test("a failed city in a batch keeps only the unsaved ones marked and a retry does not duplicate", async () => {
  await providerEntry();
  await testRouter.push("/provider/areas/edit");
  const field = await screen.findByLabelText("Cidade atendida");
  await fireEvent.changeText(field, "criciuma");
  await fireEvent.press(
    screen.getByRole("checkbox", { name: "Criciúma — SC" }),
  );
  await fireEvent.changeText(field, "sombrio");
  await fireEvent.press(screen.getByRole("checkbox", { name: "Sombrio — SC" }));
  const original = ProviderApi.prototype.createArea;
  let calls = 0;
  jest
    .spyOn(ProviderApi.prototype, "createArea")
    .mockImplementation(async function (this: ProviderApi, input) {
      calls++;
      if (calls === 2) {
        // The write lands but the response is lost.
        await original.call(this, input);
        throw new AuthFailure(0, "NETWORK", "Resposta não confirmada.");
      }
      return original.call(this, input);
    });
  await fireEvent.press(screen.getByText("Salvar 2 cidades"));
  await screen.findByText(
    "1 cidade salva. As demais continuam marcadas. Resposta não confirmada.",
  );
  expect(screen.getByText("1 cidade selecionada")).toBeTruthy();
  await fireEvent.press(screen.getByText("Salvar cidade"));
  await screen.findByText("2 cidades de atendimento salvas.");
  expect(profile.areas.map((a) => a.city)).toEqual(["Criciúma", "Sombrio"]);
});

test("first services go straight to choosing cities, with a clear remove action in the review", async () => {
  await providerEntry();
  await servicesList();
  await fireEvent.press(screen.getByText("Adicionar serviço"));
  await fireEvent.press(
    await screen.findByRole("radio", { name: "Eletricista" }),
  );
  await fireEvent.press(screen.getByText("Escolher serviços"));
  for (const name of ["Eletricista residencial", "Eletricista predial"])
    await fireEvent.press(screen.getByRole("checkbox", { name }));
  await fireEvent.press(screen.getByText("Revisar descrições"));
  await fireEvent.press(
    screen.getByRole("button", { name: "Remover Eletricista predial" }),
  );
  expect(screen.getByText("1 serviços selecionados")).toBeTruthy();
  await fireEvent.press(screen.getByText("Salvar serviços selecionados"));
  await screen.findByRole("header", { name: "Onde você atende?" });
  expect(screen).toHavePathname("/provider/areas/edit");
  expect(screen.getByText("Serviços salvos.")).toBeTruthy();
  expect(profile.services.map((s) => s.title)).toEqual([
    "Eletricista residencial",
  ]);
});
test("signed-in client searches in the home city, switches per search and edits it in the profile", async () => {
  completeFixture();
  auth.value.homeCity = { city: "Criciúma", state: "SC" };
  await renderRouter(routes, { initialUrl: "/login" });
  await screen.findByText("Que bom ter você aqui");
  await login();
  const bar = (city: string) =>
    screen.findByRole("button", {
      name: `Cidade da busca: ${city} — SC. Alterar cidade`,
    });
  await bar("Criciúma");
  expect(screen.getByText("Sua cidade")).toBeTruthy();
  await fireEvent.press(await bar("Criciúma"));
  // Already at home: no shortcut back, but the registered city is explained.
  expect(
    screen.queryByRole("button", { name: /^Usar minha cidade/ }),
  ).toBeNull();
  expect(
    screen.getByText(/Sua cidade cadastrada é Criciúma — SC/),
  ).toBeTruthy();
  await fireEvent.changeText(
    screen.getByLabelText("Cidade da busca"),
    "ararangua",
  );
  await fireEvent.press(
    await screen.findByRole("button", { name: "Araranguá — SC" }),
  );
  expect(screen.getByText("Outra cidade, só nesta busca")).toBeTruthy();
  await fireEvent.press(await bar("Araranguá"));
  await fireEvent.press(
    screen.getByRole("button", { name: "Usar minha cidade: Criciúma — SC" }),
  );
  await bar("Criciúma");
  await fireEvent.press(screen.getByRole("button", { name: "Eletricista" }));
  await screen.findByText("0 profissionais de Eletricista em Criciúma");
  expect(lastProviderQuery().params.get("city")).toBe("Criciúma");
  await testRouter.push("/client/profile");
  await fireEvent.press(
    await screen.findByRole("button", {
      name: "Editar minha cidade: Criciúma — SC",
    }),
  );
  await fireEvent.changeText(
    screen.getByLabelText("Cidade onde você mora"),
    "florianopolis",
  );
  await fireEvent.press(
    await screen.findByRole("button", { name: "Florianópolis — SC" }),
  );
  await fireEvent.press(screen.getByRole("button", { name: "Salvar cidade" }));
  expect(await screen.findByText("Cidade atualizada.")).toBeTruthy();
  expect(auth.homeCityCalls).toEqual(["4205407"]);
  expect(
    screen.getByRole("button", {
      name: "Editar minha cidade: Florianópolis — SC",
    }),
  ).toBeTruthy();
  await testRouter.push("/client");
  await bar("Florianópolis");
});
test("select all marks every new service of the category, shows the partial state and can clear it", async () => {
  await providerEntry();
  await servicesList();
  await fireEvent.press(screen.getByText("Adicionar serviço"));
  await fireEvent.press(
    await screen.findByRole("radio", { name: "Eletricista" }),
  );
  await fireEvent.press(screen.getByText("Escolher serviços"));
  const props = (name: string) =>
    screen.getByRole("checkbox", { name }).props.accessibilityState;
  // Already registered services stay disabled and are never selected in bulk.
  const open = serviceSuggestions("eletrica")
    .map((s) => s.title)
    .filter((name) => !props(name).disabled);
  expect(open.length).toBeGreaterThan(1);
  expect(props("Marcar todos").checked).toBe(false);
  await fireEvent.press(screen.getByRole("checkbox", { name: open[0] }));
  expect(props("Marcar todos").checked).toBe("mixed");
  await fireEvent.press(screen.getByRole("checkbox", { name: "Marcar todos" }));
  expect(open.every((name) => props(name).checked === true)).toBe(true);
  expect(
    screen.getByText(`${open.length} serviços selecionados`),
  ).toBeTruthy();
  expect(props("Desmarcar todos").checked).toBe(true);
  await fireEvent.press(
    screen.getByRole("checkbox", { name: "Desmarcar todos" }),
  );
  expect(open.every((name) => props(name).checked === false)).toBe(true);
  expect(screen.getByText("0 serviços selecionados")).toBeTruthy();
});
