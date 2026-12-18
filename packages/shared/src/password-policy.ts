export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;
/** Compare only: never normalize or trim the credential used for hashing/login. */
export const passwordComparison = (value: string) =>
  value.normalize("NFKC").trim().toLowerCase();
export function passwordProblem(value: string): string | null {
  if (value.length < PASSWORD_MIN_LENGTH || value.length > PASSWORD_MAX_LENGTH)
    return "Use uma senha de 8 a 128 caracteres.";
  const comparable = passwordComparison(value);
  if (
    !/\S/.test(value) ||
    /^(.)\1+$/u.test(comparable) ||
    /^(?:senha|password|qwerty|admin|welcome|bemvindo|iloveyou|letmein|abc123|12345678|87654321)[\d!@#$%*._-]*$/u.test(
      comparable,
    )
  )
    return "Esta senha é muito comum. Escolha outra, de preferência uma frase exclusiva.";
  return null;
}
