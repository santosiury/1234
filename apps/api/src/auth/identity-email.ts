import type { IdentityPurpose } from "@omini/shared";
export type IdentityNoticeKind = "PASSWORD_CHANGED";
export interface IdentityEmail {
  subject: string;
  text: string;
  html: string;
}
const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
function layout(title: string, paragraphs: string[], code?: string) {
  const body = paragraphs
    .map(
      (p) =>
        `<p style="margin:0 0 16px;font-size:16px;line-height:24px;color:#1f2937">${escape(p)}</p>`,
    )
    .join("");
  const box = code
    ? `<p style="margin:0 0 16px;font-size:32px;line-height:40px;font-weight:700;letter-spacing:8px;color:#111827">${escape(code)}</p>`
    : "";
  return `<!DOCTYPE html><html lang="pt-BR"><body style="margin:0;padding:24px;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif"><div style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:12px;padding:24px"><h1 style="margin:0 0 16px;font-size:20px;line-height:28px;color:#111827">${escape(title)}</h1>${box}${body}<p style="margin:24px 0 0;font-size:13px;line-height:20px;color:#6b7280">Omini. Este e-mail foi enviado automaticamente; não é preciso responder.</p></div></body></html>`;
}
const minutes = (seconds: number) =>
  Math.max(1, Math.round(seconds / 60)).toString();
/** Short, plain texts for people who are not used to apps. The code never
 * goes in the subject, so it does not show on a locked phone screen. */
export function codeEmail(
  purpose: IdentityPurpose,
  code: string,
  expiresInSeconds: number,
): IdentityEmail {
  const time = `O código vale por ${minutes(expiresInSeconds)} minutos e só pode ser usado uma vez.`;
  if (purpose === "PASSWORD_RESET") {
    const lines = [
      "Digite este código no aplicativo Omini, na tela de criar uma nova senha.",
      time,
      "Se não foi você que pediu, ignore este e-mail. Sua senha continua a mesma.",
      "Ninguém do Omini vai pedir este código. Não passe para outra pessoa.",
    ];
    return {
      subject: "Seu código para criar uma nova senha no Omini",
      text: ["Seu código para criar uma nova senha:", code, ...lines].join(
        "\n\n",
      ),
      html: layout("Seu código para criar uma nova senha", lines, code),
    };
  }
  const lines = [
    "Digite este código no aplicativo Omini para confirmar seu e-mail.",
    time,
    "Se não foi você que pediu, ignore este e-mail.",
  ];
  return {
    subject: "Seu código para confirmar o e-mail no Omini",
    text: ["Seu código para confirmar o e-mail:", code, ...lines].join("\n\n"),
    html: layout("Seu código para confirmar o e-mail", lines, code),
  };
}
export function noticeEmail(kind: IdentityNoticeKind): IdentityEmail {
  void kind;
  const lines = [
    "A senha da sua conta no Omini acabou de ser trocada, e todos os aparelhos conectados foram desconectados.",
    "Se foi você, está tudo certo. Não precisa fazer nada.",
    "Se não foi você, abra o aplicativo Omini, toque em “Esqueci minha senha” e crie uma senha nova agora.",
  ];
  return {
    subject: "A senha da sua conta no Omini foi trocada",
    text: ["Sua senha foi trocada", ...lines].join("\n\n"),
    html: layout("Sua senha foi trocada", lines),
  };
}
