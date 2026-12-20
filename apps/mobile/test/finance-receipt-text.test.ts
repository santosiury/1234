import { receiptHtml, receiptText, timeOf } from "../src/finance/receipts";
import type { FinanceReceipt } from "@omini/shared";

const receipt: FinanceReceipt = {
  id: "a0000000-0000-4000-8000-000000000001",
  entryId: "90000000-0000-4000-8000-000000000001",
  number: 7,
  code: "ABCDE23456",
  amountCents: 15000,
  paidOn: "2026-12-17",
  description: "Troca do quadro de luz",
  payerName: "Maria Souza",
  payerDocument: null,
  paymentMethod: "PIX",
  issuerName: "Ana Souza Eletricista",
  issuerDocument: "52998224725",
  city: "Araranguá",
  state: "SC",
  // 17:32 UTC is 14:32 in Brasília.
  issuedAt: "2026-12-19T17:32:00.000Z",
  canceledAt: null,
  cancelReason: null,
};

test("the receipt is signed electronically, with no blank line to sign by hand", () => {
  expect(timeOf("2026-12-19T02:05:00.000Z")).toBe("23:05");
  const t = receiptText(receipt);
  expect(t.signedBy).toBe("Assinado eletronicamente por Ana Souza Eletricista");
  expect(t.signedDetail).toBe("CPF 529.982.247-25 · em 19/12/2026 às 14:32");
  expect(receiptText({ ...receipt, issuerDocument: null }).signedDetail).toBe("Em 19/12/2026 às 14:32");
  expect(t.code).toBe("Código do recibo: ABCDE-23456");
  expect(t.place).toBe("Araranguá (SC), 17 de dezembro de 2026.");
  const html = receiptHtml(receipt);
  expect(html).toContain("Assinado eletronicamente por Ana Souza Eletricista");
  expect(html).toContain("CPF 529.982.247-25 · em 19/12/2026 às 14:32");
  expect(html).not.toContain("class=\"rule\"");
});
