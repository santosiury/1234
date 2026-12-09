/** Suggestions are editable user input, not invented records from the live catalog. */
const catalog: Record<string, readonly (readonly [string, string])[]> = {
  eletrica: [
    [
      "Eletricista residencial",
      "Realizo instalações e manutenções elétricas residenciais, incluindo tomadas, interruptores, iluminação e identificação de problemas elétricos.",
    ],
    [
      "Eletricista predial",
      "Realizo instalações, manutenção e reparos elétricos em edifícios, condomínios e áreas comuns.",
    ],
    [
      "Eletricista industrial",
      "Realizo instalação e manutenção elétrica em ambientes industriais, conforme a necessidade e as condições técnicas do atendimento.",
    ],
    [
      "Instalação de tomadas e interruptores",
      "Instalo e substituo tomadas e interruptores conforme as condições da instalação elétrica.",
    ],
    [
      "Instalação de chuveiros",
      "Realizo instalação e substituição de chuveiros elétricos, conforme a compatibilidade da instalação.",
    ],
    [
      "Instalação de iluminação",
      "Instalo luminárias e pontos de iluminação conforme as características do ambiente.",
    ],
    [
      "Manutenção elétrica",
      "Identifico falhas e realizo manutenção de instalações elétricas conforme a necessidade do atendimento.",
    ],
  ],
  hidraulica: [
    [
      "Reparos hidráulicos",
      "Realizo reparos em instalações hidráulicas residenciais conforme a necessidade do atendimento.",
    ],
    [
      "Troca de torneiras e registros",
      "Instalo e substituo torneiras, registros e seus componentes, verificando o funcionamento e possíveis vazamentos.",
    ],
    [
      "Reparo de vazamentos",
      "Identifico e reparo vazamentos em tubulações e conexões acessíveis, conforme as condições do local.",
    ],
    [
      "Instalação de louças sanitárias",
      "Realizo instalação e substituição de vasos sanitários, pias e conexões hidráulicas.",
    ],
  ],
  climatizacao: [
    [
      "Instalação de ar-condicionado",
      "Realizo instalação de aparelhos de ar-condicionado conforme as condições técnicas do local e do equipamento.",
    ],
    [
      "Limpeza de ar-condicionado",
      "Realizo limpeza e higienização de aparelhos de ar-condicionado conforme suas características.",
    ],
    [
      "Manutenção de ar-condicionado",
      "Realizo diagnóstico e manutenção de aparelhos de ar-condicionado conforme a necessidade identificada.",
    ],
  ],
  jardinagem: [
    [
      "Manutenção de jardins",
      "Realizo manutenção de jardins, canteiros e áreas verdes conforme o cuidado necessário.",
    ],
    [
      "Corte de grama",
      "Realizo corte de grama e acabamento de áreas verdes conforme as condições do terreno.",
    ],
  ],
};
export function serviceSuggestions(slug: string) {
  return (catalog[slug] ?? []).map(([title, description]) => ({
    title,
    description,
  }));
}
