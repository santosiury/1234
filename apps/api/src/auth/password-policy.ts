import { createHash } from "node:crypto";
import { passwordComparison, passwordProblem } from "@omini/shared";
import { compromisedPasswordHashes } from "./data/compromised-passwords";
export function newPasswordProblem(
  value: string,
  context: readonly string[] = [],
): string | null {
  const problem = passwordProblem(value, context);
  if (problem) return problem;
  const digest = createHash("sha256")
    .update(passwordComparison(value))
    .digest("hex");
  return compromisedPasswordHashes.has(digest)
    ? "Esta senha aparece em listas públicas de senhas comuns. Escolha uma senha exclusiva."
    : null;
}
