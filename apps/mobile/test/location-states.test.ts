import { groupByState, stateName } from "../src/location/states";

test("groups cities by state, both in alphabetical order ignoring accents", () => {
  const groups = groupByState([
    { id: "1", city: "Tubarão", state: "SC" },
    { id: "2", city: "Porto Alegre", state: "RS" },
    { id: "3", city: "Araranguá", state: "SC" },
    { id: "4", city: "Criciúma", state: "sc" },
    { id: "5", city: "Curitiba", state: "PR" },
  ]);
  expect(groups.map((g) => g.name)).toEqual([
    "Paraná",
    "Rio Grande do Sul",
    "Santa Catarina",
  ]);
  expect(groups[2].state).toBe("SC");
  expect(groups[2].items.map((a) => a.city)).toEqual([
    "Araranguá",
    "Criciúma",
    "Tubarão",
  ]);
});

test("unknown state codes fall back to the code itself", () => {
  expect(stateName("sc")).toBe("Santa Catarina");
  expect(stateName("xx")).toBe("XX");
});
