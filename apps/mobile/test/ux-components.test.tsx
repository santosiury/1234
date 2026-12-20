import { render, screen, fireEvent } from "@testing-library/react-native";
import { PasswordInput } from "../src/components/PasswordInput";
import { OminiInput } from "../src/components/ui";
import { CityPicker } from "../src/location/CityPicker";
import * as locations from "../src/location/municipalities";
import { passwordProblem } from "@omini/shared";
import { ProviderApi, MarketplaceHttp } from "../src/marketplace/api";
import { SessionManager } from "../src/auth/session-manager";
import { FakeAuthApi, FakeStorage, user } from "./support/auth-fakes";
import { RequestsApi } from "../src/requests/api";
afterEach(() => jest.restoreAllMocks());
test("password visibility leaves its controlled value intact and offers native credential hints", async () => {
  const change = jest.fn();
  await render(
    <PasswordInput label="Senha" value="rio lago" onChangeText={change} />,
  );
  const input = screen.getByLabelText("Senha");
  expect(input.props.secureTextEntry).toBe(true);
  expect(input.props.autoComplete).toBe("current-password");
  expect(input.props.textContentType).toBe("password");
  await fireEvent.press(screen.getByRole("button", { name: "Mostrar senha" }));
  expect(screen.getByLabelText("Senha").props.secureTextEntry).toBe(false);
  expect(screen.getByLabelText("Senha")).toHaveDisplayValue("rio lago");
  expect(change).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole("button", { name: "Ocultar senha" }));
  expect(screen.getByLabelText("Senha").props.secureTextEntry).toBe(true);
});
test("new and confirmation credentials are concealed independently", async () => {
  await render(
    <>
      <PasswordInput label="Nova senha" value="rio lago" newPassword />
      <PasswordInput
        label="Confirmar nova senha"
        value="rio lago"
        newPassword
        confirmation
      />
    </>,
  );
  await fireEvent.press(
    screen.getByRole("button", { name: "Mostrar nova senha" }),
  );
  expect(screen.getByLabelText("Nova senha").props.autoComplete).toBe(
    "new-password",
  );
  expect(screen.getByLabelText("Nova senha").props.secureTextEntry).toBe(false);
  expect(
    screen.getByLabelText("Confirmar nova senha").props.secureTextEntry,
  ).toBe(true);
});
test("password policy accepts a simple exclusive phrase without composition requirements", () => {
  expect(passwordProblem("rio lag")).toMatch(/8 a 128/);
  expect(passwordProblem("rio lago")).toBeNull();
  expect(passwordProblem("uma frase maior e exclusiva")).toBeNull();
  expect(passwordProblem("password123")).toMatch(/comum/);
});
test("municipality catalog has unique official codes, automatic UF and accent-insensitive bounded suggestions", () => {
  expect(locations.municipalities).toHaveLength(5571);
  expect(new Set(locations.municipalities.map((v) => v.id)).size).toBe(5571);
  expect(new Set(locations.municipalities.map((v) => v.state)).size).toBe(27);
  const stateByPrefix: Record<string, string> = {
    "11": "RO",
    "12": "AC",
    "13": "AM",
    "14": "RR",
    "15": "PA",
    "16": "AP",
    "17": "TO",
    "21": "MA",
    "22": "PI",
    "23": "CE",
    "24": "RN",
    "25": "PB",
    "26": "PE",
    "27": "AL",
    "28": "SE",
    "29": "BA",
    "31": "MG",
    "32": "ES",
    "33": "RJ",
    "35": "SP",
    "41": "PR",
    "42": "SC",
    "43": "RS",
    "50": "MS",
    "51": "MT",
    "52": "GO",
    "53": "DF",
  };
  for (const town of locations.municipalities) {
    expect(town.id).toMatch(/^\d{7}$/);
    expect(town.city.length).toBeGreaterThan(1);
    expect(town.state).toBe(stateByPrefix[town.id.slice(0, 2)]);
  }
  expect(locations.searchMunicipalities("ARARANGUA")[0]).toMatchObject({
    id: "4201406",
    city: "Araranguá",
    state: "SC",
  });
  const sameName = locations
    .searchMunicipalities("bom jesus", 20)
    .filter((v) => v.city === "Bom Jesus");
  expect(sameName.some((v) => v.state === "SC")).toBe(true);
  expect(sameName.some((v) => v.state === "RS")).toBe(true);
  expect(locations.searchMunicipalities("sa")).toHaveLength(8);
  expect(locations.searchMunicipalities("Município inexistente xyz")).toEqual(
    [],
  );
  expect(locations.searchMunicipalities("A")).toEqual([]);
});
test("typing alone never selects a town, and selecting a suggestion yields the matched UF", async () => {
  const change = jest.fn();
  await render(<CityPicker value={null} onChange={change} />);
  await fireEvent.changeText(
    screen.getByLabelText("Cidade atendida"),
    "Ararangua",
  );
  expect(change).toHaveBeenLastCalledWith(null);
  await fireEvent.press(screen.getByRole("button", { name: "Araranguá — SC" }));
  expect(change).toHaveBeenLastCalledWith({
    id: "4201406",
    city: "Araranguá",
    state: "SC",
  });
});
test("missing municipality source fails closed without accepting free text or exposing an internal error", async () => {
  const change = jest.fn();
  await render(
    <CityPicker
      value={null}
      onChange={change}
      search={() => {
        throw Error("private source error");
      }}
    />,
  );
  await fireEvent.changeText(screen.getByLabelText("Cidade atendida"), "Arara");
  expect(
    screen.getByText(
      "Não foi possível consultar os municípios. Tente novamente.",
    ),
  ).toBeTruthy();
  expect(screen.queryByText("private source error")).toBeNull();
  expect(change).toHaveBeenLastCalledWith(null);
});
test.each([false, true])(
  "a retained service batch adapter cannot save under a new login (different account=%s)",
  async (different) => {
    const auth = new FakeAuthApi(),
      manager = new SessionManager(auth, new FakeStorage());
    await manager.login(user.email, "fixture");
    const old = new ProviderApi(manager);
    await manager.logout();
    if (different)
      auth.value = {
        ...auth.value,
        id: "10000000-0000-4000-8000-000000000002",
      };
    await manager.login(user.email, "fixture");
    const http = jest.spyOn(MarketplaceHttp.prototype, "request");
    await expect(
      old.createServicesBatch({
        services: [
          {
            categoryId: "20000000-0000-4000-8000-000000000001",
            title: "Eletricista residencial",
          },
        ],
      }),
    ).rejects.toMatchObject({ code: "ACCOUNT_CHANGED" });
    expect(http).not.toHaveBeenCalled();
  },
);
test.each([false, true])(
  "a retained request adapter cannot create a request under a new login (different account=%s)",
  async (different) => {
    const auth = new FakeAuthApi(),
      manager = new SessionManager(auth, new FakeStorage());
    await manager.login(user.email, "fixture");
    const old = new RequestsApi(manager);
    await manager.logout();
    if (different)
      auth.value = {
        ...auth.value,
        id: "10000000-0000-4000-8000-000000000002",
      };
    await manager.login(user.email, "fixture");
    const http = jest.spyOn(MarketplaceHttp.prototype, "request");
    await expect(old.byKey("fixture-key")).rejects.toMatchObject({
      code: "ACCOUNT_CHANGED",
    });
    expect(http).not.toHaveBeenCalled();
  },
);

test("a wrapping field shows long text on more lines, closes on Enter and never stores a line break", async () => {
  const change = jest.fn();
  await render(
    <>
      <OminiInput label="Descrição" wrap value="" onChangeText={change} />
      <OminiInput label="E-mail" value="" onChangeText={() => {}} />
    </>,
  );
  const wrapped = screen.getByLabelText("Descrição");
  expect(wrapped.props.multiline).toBe(true);
  expect(wrapped.props.scrollEnabled).toBe(false);
  expect(wrapped.props.submitBehavior).toBe("blurAndSubmit");
  expect(wrapped.props.returnKeyType).toBe("done");
  await fireEvent.changeText(wrapped, "Tomada para\nar-condicionado\r\n e chuveiro");
  expect(change).toHaveBeenLastCalledWith("Tomada para ar-condicionado  e chuveiro");
  // Other fields keep one line.
  expect(screen.getByLabelText("E-mail").props.multiline).toBeFalsy();
});
