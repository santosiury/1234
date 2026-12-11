import { render, screen, fireEvent } from "@testing-library/react-native";
import type { SuspensionNotice } from "@omini/shared";
import { AuthApi, AuthFailure } from "../src/auth/api";
import { SuspendedNotice, suspensionOf } from "../src/moderation/suspension";
const response = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
const notice = (extra: Partial<SuspensionNotice> = {}): SuspensionNotice => ({
  reason: "HARASSMENT",
  createdAt: "2026-12-10T12:00:00.000Z",
  endsAt: "2026-12-17T12:00:00.000Z",
  appeal: null,
  appealToken: "a.b.c",
  ...extra,
});
afterEach(() => jest.restoreAllMocks());
test("a suspended login keeps the notice and the appeal goes to its own route", async () => {
  const fetch = jest
    .spyOn(global, "fetch")
    .mockResolvedValueOnce(
      response({ code: "ACCOUNT_SUSPENDED", details: notice() }, 403),
    )
    .mockResolvedValueOnce(response({ status: "OPEN" }, 201));
  const api = new AuthApi(() => "http://192.168.1.100:3000/api");
  const error = await api.login("p@example.test", "senha").catch((e) => e);
  expect(error).toBeInstanceOf(AuthFailure);
  expect(error.message).toBe("Sua conta está suspensa.");
  expect(suspensionOf(error)).toEqual(notice());
  await api.appeal("a.b.c", "Peço a revisão desta suspensão, por favor.");
  expect(fetch.mock.calls[1][0]).toBe(
    "http://192.168.1.100:3000/api/auth/suspension/appeal",
  );
  expect(JSON.parse(String(fetch.mock.calls[1][1]?.body))).toEqual({
    appealToken: "a.b.c",
    message: "Peço a revisão desta suspensão, por favor.",
  });
});
test("malformed or unrelated errors are not treated as a suspension", () => {
  expect(suspensionOf(new AuthFailure(401, "INVALID_CREDENTIALS", "x"))).toBe(
    null,
  );
  for (const details of [
    undefined,
    { ...notice(), reason: "OTHER" },
    { ...notice(), endsAt: "amanhã" },
    { ...notice(), appeal: { status: "?", createdAt: notice().createdAt } },
  ])
    expect(
      suspensionOf(new AuthFailure(403, "ACCOUNT_SUSPENDED", "x", 0, details)),
    ).toBe(null);
});
test("suspension screen explains the end date and sends a single review request", async () => {
  const appeal = jest.fn(async () => undefined);
  const back = jest.fn();
  await render(
    <SuspendedNotice notice={notice()} onBack={back} api={{ appeal }} />,
  );
  expect(screen.getByText("Sua conta está suspensa")).toBeTruthy();
  expect(screen.getByText(/A suspensão termina em 17\/12\/2026/)).toBeTruthy();
  await fireEvent.changeText(
    screen.getByLabelText("Pedido de revisão"),
    "curto",
  );
  await fireEvent.press(screen.getByRole("button", { name: "Pedir revisão" }));
  expect(appeal).not.toHaveBeenCalled();
  expect(screen.getByText(/pelo menos 20 caracteres/)).toBeTruthy();
  await fireEvent.changeText(
    screen.getByLabelText("Pedido de revisão"),
    "  A conversa foi mal interpretada.  ",
  );
  await fireEvent.press(screen.getByRole("button", { name: "Pedir revisão" }));
  expect(appeal).toHaveBeenCalledWith(
    "a.b.c",
    "A conversa foi mal interpretada.",
  );
  expect(screen.getByText("Em análise")).toBeTruthy();
  expect(screen.queryByLabelText("Pedido de revisão")).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Voltar" }));
  expect(back).toHaveBeenCalled();
});
test("indefinite suspension with a decided appeal shows no form", async () => {
  await render(
    <SuspendedNotice
      notice={notice({
        endsAt: null,
        appealToken: null,
        appeal: { status: "REJECTED", createdAt: notice().createdAt },
      })}
      onBack={() => undefined}
      api={{ appeal: jest.fn() }}
    />,
  );
  expect(
    screen.getByText("A suspensão não tem data para terminar."),
  ).toBeTruthy();
  expect(screen.getByText(/manteve a suspensão/)).toBeTruthy();
  expect(screen.queryByLabelText("Pedido de revisão")).toBeNull();
});
