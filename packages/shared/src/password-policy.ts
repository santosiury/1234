export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;
/** Compare only: never normalize or trim the credential used for hashing/login. */
export const passwordComparison = (value: string) =>
  value.normalize("NFKC").trim().toLowerCase();
/** Words people in Brazil often use as the whole password, alone or with
 * numbers: teams, faith, love, family, cities, keyboard rows and the most common
 * first names. Compared without accents and spaces. */
const COMMON_WORDS = [
  // teams and football
  "flamengo",
  "mengo",
  "mengao",
  "corinthians",
  "timao",
  "palmeiras",
  "verdao",
  "saopaulo",
  "tricolor",
  "vasco",
  "vascodagama",
  "gremio",
  "internacional",
  "colorado",
  "cruzeiro",
  "atletico",
  "galo",
  "santos",
  "peixe",
  "botafogo",
  "fluminense",
  "bahia",
  "vitoria",
  "sport",
  "fortaleza",
  "ceara",
  "futebol",
  // faith
  "deus",
  "jesus",
  "jesuscristo",
  "deusefiel",
  "deuseamor",
  "gloriaadeus",
  "senhor",
  "abencoado",
  "abencoada",
  "aleluia",
  "jeova",
  "nossasenhora",
  // love and family
  "amor",
  "meuamor",
  "amorzinho",
  "teamo",
  "euteamo",
  "teamomuito",
  "amomuito",
  "paixao",
  "familia",
  "mamae",
  "papai",
  "mae",
  "pai",
  "filho",
  "filha",
  "filhos",
  "minhavida",
  "vida",
  "felicidade",
  "saudade",
  "princesa",
  "princesinha",
  "gatinha",
  "gatinho",
  "docinho",
  "bebe",
  "querida",
  "querido",
  // everyday words
  "senha",
  "minhasenha",
  "mudar",
  "mudarsenha",
  "trocar",
  "trocarsenha",
  "acesso",
  "entrar",
  "brasil",
  "brasileiro",
  "brasileira",
  "omini",
  "chocolate",
  "morango",
  "estrela",
  "beleza",
  "guerreiro",
  "guerreira",
  "cachorro",
  "gato",
  "casa",
  "carro",
  "trabalho",
  "servico",
  "cliente",
  "prestador",
  "dinheiro",
  "sucesso",
  "vencedor",
  "teste",
  "usuario",
  // cities
  "riodejaneiro",
  "salvador",
  "recife",
  "curitiba",
  "manaus",
  "belem",
  "goiania",
  "campinas",
  "natal",
  "florianopolis",
  "portoalegre",
  "belohorizonte",
  "brasilia",
  "fortaleza",
  "maceio",
  "teresina",
  "joaopessoa",
  // keyboard rows and sequences written with letters
  "qwerty",
  "qwertyui",
  "qwertyuiop",
  "asdfgh",
  "asdfghjk",
  "asdfghjkl",
  "zxcvbnm",
  "abcdef",
  "abcdefgh",
  "abcd",
  "abc",
  // most common first names
  "maria",
  "jose",
  "joao",
  "ana",
  "antonio",
  "francisco",
  "carlos",
  "paulo",
  "pedro",
  "lucas",
  "luiz",
  "luis",
  "marcos",
  "gabriel",
  "rafael",
  "daniel",
  "marcelo",
  "bruno",
  "eduardo",
  "felipe",
  "raimundo",
  "rodrigo",
  "manoel",
  "mateus",
  "matheus",
  "andre",
  "fernando",
  "fabio",
  "leonardo",
  "gustavo",
  "guilherme",
  "juliana",
  "adriana",
  "marcia",
  "fernanda",
  "patricia",
  "aline",
  "sandra",
  "camila",
  "amanda",
  "bruna",
  "jessica",
  "leticia",
  "julia",
  "luciana",
  "vanessa",
  "mariana",
  "gabriela",
  "beatriz",
  "larissa",
  "sofia",
  "alice",
  "helena",
  "miguel",
  "arthur",
  "heitor",
  "davi",
  "bernardo",
];
/** Letters without accents, digits and symbols, with no spaces. */
const plain = (value: string) =>
  passwordComparison(value)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\s+/gu, "");
const words = (list: readonly string[]) =>
  list
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .sort((a, b) => b.length - a.length)
    .join("|");
const COMMON = new RegExp(
  `^[\\d\\W_]*(?:${words(COMMON_WORDS)})+[\\d\\W_]*$`,
  "u",
);
const SEQUENCES = [
  "01234567890",
  "09876543210",
  "qwertyuiopasdfghjklzxcvbnm",
  "1q2w3e4r5t6y7u8i9o0p",
  "q1w2e3r4t5y6u7i8o9p0",
  "a1b2c3d4e5f6g7h8i9",
];
/** Parts of the person's e-mail and name, with 3 letters or more. */
function personal(context: readonly string[]) {
  return context
    .flatMap((v) => plain(v.split("@")[0] ?? "").split(/[^a-z0-9]+/u))
    .filter((v) => v.length >= 3);
}
/**
 * @param context the person's e-mail and name, so the password is not just
 * one of them with numbers.
 */
export function passwordProblem(
  value: string,
  context: readonly string[] = [],
): string | null {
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
  const flat = plain(value);
  const own = personal(context);
  if (
    own.length &&
    new RegExp(`^[\\d\\W_]*(?:${words(own)})+[\\d\\W_]*$`, "u").test(flat)
  )
    return "A senha não pode ser o seu nome ou o seu e-mail. Escolha outra, de preferência uma frase.";
  if (/^\d+$/u.test(flat) && flat.length < 12)
    return "Senha só com números é fácil de adivinhar, como datas e telefones. Use palavras, de preferência uma frase.";
  if (
    COMMON.test(flat) ||
    SEQUENCES.some((s) => flat.length >= 6 && s.includes(flat)) ||
    /^(.{1,4})\1+$/u.test(flat)
  )
    return "Esta senha é muito fácil de adivinhar. Junte três ou mais palavras, como uma frase.";
  return null;
}
