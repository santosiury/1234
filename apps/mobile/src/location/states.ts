/** Brazilian federative units, used to label grouped city lists. */
export const STATE_NAMES: Readonly<Record<string, string>> = {
  AC: "Acre",
  AL: "Alagoas",
  AP: "Amapá",
  AM: "Amazonas",
  BA: "Bahia",
  CE: "Ceará",
  DF: "Distrito Federal",
  ES: "Espírito Santo",
  GO: "Goiás",
  MA: "Maranhão",
  MT: "Mato Grosso",
  MS: "Mato Grosso do Sul",
  MG: "Minas Gerais",
  PA: "Pará",
  PB: "Paraíba",
  PR: "Paraná",
  PE: "Pernambuco",
  PI: "Piauí",
  RJ: "Rio de Janeiro",
  RN: "Rio Grande do Norte",
  RS: "Rio Grande do Sul",
  RO: "Rondônia",
  RR: "Roraima",
  SC: "Santa Catarina",
  SP: "São Paulo",
  SE: "Sergipe",
  TO: "Tocantins",
};

export function stateName(uf: string) {
  return STATE_NAMES[uf.toUpperCase()] ?? uf.toUpperCase();
}

const collator = (a: string, b: string) =>
  a.localeCompare(b, "pt-BR", { sensitivity: "base" });

/** Groups cities by state; states and cities in alphabetical order. */
export function groupByState<T extends { city: string; state: string }>(
  items: readonly T[],
): { state: string; name: string; items: T[] }[] {
  const byState = new Map<string, T[]>();
  for (const item of items) {
    const uf = item.state.toUpperCase();
    byState.set(uf, [...(byState.get(uf) ?? []), item]);
  }
  return [...byState.entries()]
    .map(([state, list]) => ({
      state,
      name: stateName(state),
      items: list.sort((a, b) => collator(a.city, b.city)),
    }))
    .sort((a, b) => collator(a.name, b.name));
}
