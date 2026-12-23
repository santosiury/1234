import { test } from "node:test";
import assert from "node:assert/strict";
import { passwordProblem } from "@omini/shared";
import { registerSchema } from "../src/auth/auth.validation";
import { resetPasswordSchema } from "../src/auth/identity.validation";
test("common Brazilian words with numbers, number-only and keyboard passwords are refused", () => {
  for (const value of [
    "flamengo2024",
    "Corinthians10",
    "Maria@123",
    "teamo123",
    "deus é fiel",
    "Jesus1234!",
    "brasil2026",
    "omini2026",
    "15031990",
    "48998765432",
    "1q2w3e4r",
    "asdfghjkl",
    "abcabcabc",
  ])
    assert.ok(passwordProblem(value), value);
});
test("phrases and longer passwords are still accepted", () => {
  for (const value of [
    "rio lago",
    "casa amarela no morro",
    "meu cachorro bolinha",
    "flamengo campeão de 1981",
    "ana e joão foram ao rio",
  ])
    assert.equal(passwordProblem(value), null, value);
});
test("the password cannot be the person's own name or e-mail with numbers", () => {
  const context = ["joao.silva@example.test", "João da Silva"];
  for (const value of ["joaosilva1", "Silva2024!", "João Silva 99"])
    assert.match(passwordProblem(value, context) ?? "", /nome ou o seu e-mail/);
  assert.equal(passwordProblem("silva e o mar azul", context), null);
});
test("register and reset check the person's own e-mail and name on the server", () => {
  const register = registerSchema.safeParse({
    displayName: "Pessoa Teste",
    email: "fulano.tal@example.test",
    password: "fulanotal123",
    profiles: ["provider"],
  });
  assert.equal(register.success, false);
  assert.deepEqual(register.error?.issues[0].path, ["password"]);
  const reset = resetPasswordSchema.safeParse({
    email: "fulano.tal@example.test",
    code: "123456",
    password: "Fulano@2026",
  });
  assert.equal(reset.success, false);
  assert.equal(
    resetPasswordSchema.safeParse({
      email: "fulano.tal@example.test",
      code: "123456",
      password: "uma frase só minha",
    }).success,
    true,
  );
});
