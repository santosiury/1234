import { test } from "node:test";
import assert from "node:assert/strict";
import {
  brlInWords,
  financeIssuerProblems,
  formatReceiptCode,
  formatReceiptNumber,
  EXPENSE_CATEGORIES,
  addMonthsToDate,
  financeStatusLabel,
  installmentDueDates,
  splitInstallments,
  FINANCE_AMOUNT_MAX_CENTS,
  INCOME_CATEGORIES,
  addDays,
  addMonths,
  centsFromDigits,
  financeEntryProblems,
  financeToday,
  formatBrl,
  formatFinanceDate,
  formatFinanceMonth,
  isCalendarDate,
  isFinanceAmount,
  isFinanceMonth,
  monthBounds,
  normalizeFinanceText,
  parseBrl,
  percentChange,
  financeJobNameProblem,
  type FinanceEntryInput,
  cleanFinanceDocument,
  financeClientProblems,
  financeDocumentProblem,
  formatFinanceDocument,
  isValidCnpj,
  isValidCpf,
} from "@omini/shared";

const TODAY = "2026-12-17";
const income: FinanceEntryInput = {
  kind: "INCOME",
  amountCents: 15000,
  occurredOn: "2026-12-10",
  description: "Instalação de chuveiro",
  category: "SERVICE",
  paymentMethod: "PIX",
  clientName: "Maria",
  status: "RECEIVED",
  dueOn: null,
  receivedOn: "2026-12-10",
  paidOn: null,
  requestId: null,
  jobId: null,
  supplierName: null,
};
const expense: FinanceEntryInput = {
  kind: "EXPENSE",
  amountCents: 4590,
  occurredOn: "2026-12-11",
  description: "Fios e disjuntor",
  category: "MATERIAL",
  paymentMethod: null,
  clientName: null,
  status: "PAID",
  dueOn: null,
  receivedOn: null,
  paidOn: "2026-12-11",
  requestId: null,
  jobId: null,
  supplierName: null,
};

test("parseBrl reads what people type and refuses ambiguous values", () => {
  for (const [text, cents] of [
    ["0,01", 1],
    ["1", 100],
    ["80", 8000],
    ["1234,5", 123450],
    ["1.234,56", 123456],
    ["R$ 1.234,56", 123456],
    ["R$ 999.999,99", 99999999],
    ["  12,30 ", 1230],
    ["1.000.000", 100000000],
  ] as const)
    assert.equal(parseBrl(text), cents, text);
  for (const text of [
    "",
    "abc",
    "-10",
    "10.5",
    "1,234",
    "1.23,00",
    "12.34",
    "1,2,3",
    "R$",
    "1e3",
    "9999999999999",
  ])
    assert.equal(parseBrl(text), null, text);
});

test("the keypad mask fills from the cents and caps at the maximum", () => {
  assert.equal(centsFromDigits(""), 0);
  assert.equal(centsFromDigits("1"), 1);
  assert.equal(centsFromDigits("1500"), 1500);
  assert.equal(centsFromDigits("R$ 15,00"), 1500);
  assert.equal(centsFromDigits("0001"), 1);
  assert.equal(centsFromDigits("9999999999999"), FINANCE_AMOUNT_MAX_CENTS);
});

test("formatBrl is deterministic and never uses floating point output", () => {
  assert.equal(formatBrl(0), "R$ 0,00");
  assert.equal(formatBrl(1), "R$ 0,01");
  assert.equal(formatBrl(123456), "R$ 1.234,56");
  assert.equal(formatBrl(99999999), "R$ 999.999,99");
  assert.equal(formatBrl(-4590), "-R$ 45,90");
  assert.equal(formatBrl(4590, { sign: true }), "+R$ 45,90");
  assert.equal(formatBrl(0, { sign: true }), "R$ 0,00");
  // Totals above the SQL INT range still format exactly.
  assert.equal(formatBrl(2_147_483_648_00), "R$ 2.147.483.648,00");
  assert.throws(() => formatBrl(0.1));
  for (const cents of [1, 99, 100, 12345, 99999999])
    assert.equal(parseBrl(formatBrl(cents)), cents);
});

test("amount bounds and percent change", () => {
  assert.ok(isFinanceAmount(1));
  assert.ok(isFinanceAmount(FINANCE_AMOUNT_MAX_CENTS));
  for (const value of [0, -1, 1.5, FINANCE_AMOUNT_MAX_CENTS + 1, "100", NaN])
    assert.ok(!isFinanceAmount(value));
  assert.equal(percentChange(150, 100), 50);
  assert.equal(percentChange(50, 100), -50);
  assert.equal(percentChange(100, 0), null);
  assert.equal(percentChange(-50, -100), 50);
});

test("calendar dates, months and Brasília today", () => {
  assert.ok(isCalendarDate("2028-02-29"));
  assert.ok(!isCalendarDate("2026-02-29"));
  assert.ok(!isCalendarDate("2100-02-29"));
  assert.ok(isCalendarDate("2000-02-29"));
  for (const bad of ["2026-13-01", "2026-04-31", "2026-1-01", "26-01-01", 20260101, null])
    assert.ok(!isCalendarDate(bad), String(bad));
  assert.ok(isFinanceMonth("2026-12"));
  for (const bad of ["2026-13", "2026-00", "1999-12", "2100-01", "2026-1"])
    assert.ok(!isFinanceMonth(bad), bad);
  assert.equal(addMonths("2026-12", 1), "2027-01");
  assert.equal(addMonths("2027-01", -1), "2026-12");
  assert.equal(addMonths("2026-03", -14), "2025-01");
  assert.deepEqual(monthBounds("2026-12"), { start: "2026-12-01", end: "2027-01-01" });
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  // 02:30 UTC on the 18th is still the 17th in Brasília (UTC-3).
  assert.equal(financeToday(new Date("2026-12-18T02:30:00Z")), "2026-12-17");
  assert.equal(financeToday(new Date("2026-12-18T03:00:00Z")), "2026-12-18");
  assert.equal(formatFinanceDate("2026-12-07"), "07/12/2026");
  assert.equal(formatFinanceMonth("2026-03"), "março de 2026");
});

test("text normalisation keeps one tidy line", () => {
  assert.equal(normalizeFinanceText("  Troca   de\tresistência "), "Troca de resistência");
  assert.equal(normalizeFinanceText("Café"), "Café");
});

test("valid income and expense have no problems", () => {
  assert.deepEqual(financeEntryProblems(income, TODAY), {});
  assert.deepEqual(financeEntryProblems(expense, TODAY), {});
  assert.deepEqual(
    financeEntryProblems(
      { ...income, status: "PENDING", receivedOn: null, dueOn: "2027-01-10" },
      TODAY,
    ),
    {},
  );
  // Overdue receivables and advance payments are legitimate.
  assert.deepEqual(
    financeEntryProblems(
      { ...income, status: "PENDING", receivedOn: null, dueOn: "2026-11-01" },
      TODAY,
    ),
    {},
  );
  assert.deepEqual(
    financeEntryProblems({ ...income, receivedOn: "2026-12-01" }, TODAY),
    {},
  );
  assert.deepEqual(
    financeEntryProblems(
      { ...income, requestId: "6f1c2a8e-3b4d-4e5f-9a0b-1c2d3e4f5a6b" },
      TODAY,
    ),
    {},
  );
});

test("each business rule reports the offending field", () => {
  const cases: [Partial<FinanceEntryInput>, keyof FinanceEntryInput][] = [
    [{ amountCents: 0 }, "amountCents"],
    [{ amountCents: 1.5 }, "amountCents"],
    [{ amountCents: FINANCE_AMOUNT_MAX_CENTS + 1 }, "amountCents"],
    [{ occurredOn: "2026-12-18" }, "occurredOn"],
    [{ occurredOn: "1999-12-31" }, "occurredOn"],
    [{ occurredOn: "2026-02-30" }, "occurredOn"],
    [{ description: "" }, "description"],
    [{ description: "a".repeat(121) }, "description"],
    [{ description: "linha 1\nlinha 2" }, "description"],
    [{ category: "MATERIAL" }, "category"],
    [{ paymentMethod: "BOLETO" as never }, "paymentMethod"],
    [{ clientName: "" }, "clientName"],
    [{ clientName: "x".repeat(81) }, "clientName"],
    [{ requestId: "not-a-uuid" }, "requestId"],
    [{ status: "PAID" }, "status"],
    [{ receivedOn: null }, "receivedOn"],
    [{ receivedOn: "2026-12-18" }, "receivedOn"],
    [{ dueOn: "2026-02-30" }, "dueOn"],
    [{ status: "PENDING", receivedOn: null, dueOn: null }, "dueOn"],
    [{ status: "PENDING", dueOn: "2027-01-01" }, "receivedOn"],
  ];
  for (const [patch, field] of cases)
    assert.ok(
      financeEntryProblems({ ...income, ...patch }, TODAY)[field],
      `${JSON.stringify(patch)} → ${field}`,
    );
  const expenseCases: [Partial<FinanceEntryInput>, keyof FinanceEntryInput][] = [
    [{ category: "SERVICE" }, "category"],
    [{ clientName: "Maria" }, "clientName"],
    [{ requestId: "not-a-uuid" }, "requestId"],
    [{ status: "RECEIVED" }, "status"],
    [{ dueOn: "2026-02-30" }, "dueOn"],
    [{ receivedOn: "2026-12-11" }, "receivedOn"],
    [{ paidOn: null }, "paidOn"],
    [{ paidOn: "2026-12-18" }, "paidOn"],
    [{ status: "PENDING", paidOn: null, dueOn: null }, "dueOn"],
    [{ status: "PENDING", dueOn: "2027-01-10" }, "paidOn"],
  ];
  for (const [patch, field] of expenseCases)
    assert.ok(
      financeEntryProblems({ ...expense, ...patch }, TODAY)[field],
      `${JSON.stringify(patch)} → ${field}`,
    );
  assert.ok(financeEntryProblems({ ...income, kind: "LOAN" as never }, TODAY).kind);
  assert.ok(financeEntryProblems({ ...income, paidOn: "2026-12-10" }, TODAY).paidOn);
});

test("expenses may be paid later or linked to a completed request", () => {
  const payable = { ...expense, status: "PENDING" as const, paidOn: null, dueOn: "2027-01-10" };
  assert.deepEqual(financeEntryProblems(payable, TODAY), {});
  // An overdue bill is still a bill.
  assert.deepEqual(financeEntryProblems({ ...payable, dueOn: "2026-11-10" }, TODAY), {});
  assert.deepEqual(
    financeEntryProblems({ ...expense, requestId: "6f1c2a8e-3b4d-4e5f-9a0b-1c2d3e4f5a6b" }, TODAY),
    {},
  );
  // Paid before the due date, or a paid bill that kept its due date.
  assert.deepEqual(financeEntryProblems({ ...expense, dueOn: "2027-01-01" }, TODAY), {});
  assert.equal(financeStatusLabel("EXPENSE", "PENDING"), "A pagar");
  assert.equal(financeStatusLabel("INCOME", "PENDING"), "A receber");
});

test("installments split cents exactly and fall on the same day each month", () => {
  assert.deepEqual(splitInstallments(10000, 3), [3334, 3333, 3333]);
  assert.deepEqual(splitInstallments(12, 12), Array(12).fill(1));
  for (const [total, n] of [[99999999, 12], [101, 2], [7, 7]] as const) {
    const parts = splitInstallments(total, n);
    assert.equal(parts.length, n);
    assert.equal(parts.reduce((a, b) => a + b, 0), total);
    assert.ok(parts.every((p) => Number.isInteger(p) && p >= 1));
  }
  assert.throws(() => splitInstallments(2, 3));
  assert.deepEqual(installmentDueDates("2027-01-31", 3), ["2027-01-31", "2027-02-28", "2027-03-31"]);
  assert.deepEqual(installmentDueDates("2026-12-10", 2), ["2026-12-10", "2027-01-10"]);
  assert.equal(addMonthsToDate("2028-01-31", 1), "2028-02-29");
});

test("an entry links to a request or to an outside service, never both", () => {
  const job = "5f0c8a2e-8a8b-4c6d-9e1f-2a3b4c5d6e7f";
  const request = "6a1d9b3f-9b9c-4d7e-8f20-3b4c5d6e7f80";
  assert.deepEqual(financeEntryProblems({ ...income, jobId: job }, TODAY), {});
  assert.deepEqual(financeEntryProblems({ ...expense, jobId: job }, TODAY), {});
  assert.ok(financeEntryProblems({ ...income, jobId: "not-a-uuid" }, TODAY).jobId);
  assert.match(
    financeEntryProblems({ ...income, jobId: job, requestId: request }, TODAY).jobId!,
    /não os dois/,
  );
  assert.equal(financeJobNameProblem("Reforma do banheiro – Dona Maria"), null);
  assert.ok(financeJobNameProblem(""));
  assert.ok(financeJobNameProblem("linha 1\nlinha 2"));
  assert.ok(financeJobNameProblem("x".repeat(81)));
});

test("category codes are unique across kinds", () => {
  const all = [...INCOME_CATEGORIES, ...EXPENSE_CATEGORIES];
  assert.equal(new Set(all).size, all.length);
});

test("where an expense was bought is optional, one line and only for expenses", () => {
  assert.deepEqual(financeEntryProblems({ ...expense, supplierName: "Elétrica Silva" }, TODAY), {});
  assert.match(
    financeEntryProblems({ ...income, supplierName: "Elétrica Silva" }, TODAY).supplierName!,
    /só vale para gastos/,
  );
  assert.ok(financeEntryProblems({ ...expense, supplierName: "" }, TODAY).supplierName);
  assert.ok(financeEntryProblems({ ...expense, supplierName: "Loja\nCentro" }, TODAY).supplierName);
  assert.ok(financeEntryProblems({ ...expense, supplierName: "x".repeat(81) }, TODAY).supplierName);
});

test("CPF and CNPJ (numeric and the 2026 alphanumeric one) are checked by their digits", () => {
  assert.equal(cleanFinanceDocument(" 529.982.247-25 "), "52998224725");
  assert.equal(cleanFinanceDocument("12.abc.345/01de-35"), "12ABC34501DE35");
  assert.ok(isValidCpf("52998224725"));
  assert.ok(!isValidCpf("52998224724"));
  assert.ok(!isValidCpf("11111111111"));
  assert.ok(!isValidCpf("5299822472"));
  assert.ok(isValidCnpj("11222333000181"));
  assert.ok(!isValidCnpj("11222333000182"));
  // Example published by the Receita Federal for the alphanumeric CNPJ.
  assert.ok(isValidCnpj("12ABC34501DE35"));
  assert.ok(!isValidCnpj("12ABC34501DE36"));
  assert.ok(!isValidCnpj("12ABC34501DEA5"));
  assert.ok(!isValidCnpj("00000000000000"));
  assert.equal(formatFinanceDocument("52998224725"), "529.982.247-25");
  assert.equal(formatFinanceDocument("12ABC34501DE35"), "12.ABC.345/01DE-35");
  assert.equal(formatFinanceDocument("5299822", "CPF"), "529.982.2");
  assert.equal(formatFinanceDocument("12ABC3", "CNPJ"), "12.ABC.3");
  assert.equal(financeDocumentProblem(""), null);
  assert.equal(financeDocumentProblem("529.982.247-25", "CPF"), null);
  assert.match(financeDocumentProblem("529.982", "CPF")!, /11 números/);
  assert.match(financeDocumentProblem("529.982.247-24", "CPF")!, /não existe/);
  assert.match(financeDocumentProblem("11222333000182", "CNPJ")!, /não existe/);
  assert.match(financeDocumentProblem("123")!, /CPF \(11 números\) ou o CNPJ/);
  assert.deepEqual(financeClientProblems({ name: "Maria", document: null }), {});
  assert.deepEqual(financeClientProblems({ name: "Maria", document: "52998224725" }), {});
  const bad = financeClientProblems({ name: "", document: "529.982.247-25" });
  assert.ok(bad.name && bad.document, "names are required; documents arrive cleaned");
  assert.ok(financeClientProblems({ name: "x".repeat(81), document: null }).name);
});

test("receipt data: name and city on one line, a real CPF/CNPJ if given, a Brazilian UF", () => {
  const ok = { name: "Ana Eletricista", document: null, city: "Florianópolis", state: "SC" };
  assert.deepEqual(financeIssuerProblems(ok), {});
  assert.deepEqual(financeIssuerProblems({ ...ok, document: "52998224725" }), {});
  assert.deepEqual(financeIssuerProblems({ ...ok, document: "11222333000181" }), {});
  assert.deepEqual(Object.keys(financeIssuerProblems({ ...ok, name: "" })), ["name"]);
  assert.deepEqual(Object.keys(financeIssuerProblems({ ...ok, name: "a\nb" })), ["name"]);
  assert.deepEqual(Object.keys(financeIssuerProblems({ ...ok, name: "x".repeat(121) })), ["name"]);
  assert.deepEqual(Object.keys(financeIssuerProblems({ ...ok, document: "52998224724" })), ["document"]);
  assert.deepEqual(Object.keys(financeIssuerProblems({ ...ok, city: "F" })), ["city"]);
  assert.deepEqual(Object.keys(financeIssuerProblems({ ...ok, state: "sc" })), ["state"]);
  assert.deepEqual(Object.keys(financeIssuerProblems({ ...ok, state: "XX" })), ["state"]);
});

test("receipt number and code are shown the same way everywhere", () => {
  assert.equal(formatReceiptNumber(1), "0001");
  assert.equal(formatReceiptNumber(42), "0042");
  assert.equal(formatReceiptNumber(12345), "12345");
  assert.equal(formatReceiptCode("ABCDE23456"), "ABCDE-23456");
  assert.equal(formatReceiptCode("ABC"), "ABC");
});

test("receipt amount in words, as Brazilian receipts write it", () => {
  const cases: [number, string][] = [
    [1, "um centavo"],
    [99, "noventa e nove centavos"],
    [100, "um real"],
    [101, "um real e um centavo"],
    [15000, "cento e cinquenta reais"],
    [10000, "cem reais"],
    [11000, "cento e dez reais"],
    [21050, "duzentos e dez reais e cinquenta centavos"],
    [100000, "mil reais"],
    [110000, "mil e cem reais"],
    [102000, "mil e vinte reais"],
    [123456, "mil duzentos e trinta e quatro reais e cinquenta e seis centavos"],
    [250000, "dois mil e quinhentos reais"],
    [1414000, "quatorze mil cento e quarenta reais"],
    [10000000, "cem mil reais"],
    [99_999_999, "novecentos e noventa e nove mil novecentos e noventa e nove reais e noventa e nove centavos"],
  ];
  for (const [cents, words] of cases) assert.equal(brlInWords(cents), words, String(cents));
  for (const bad of [0, -1, 1.5, 100_000_000]) assert.throws(() => brlInWords(bad));
});
