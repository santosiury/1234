import {
  MODERATION_NOTE_MAX,
  MODERATION_NOTE_MIN,
  type DirectSanctionInput,
  type ReportDecision,
  type ReportDecisionInput,
  type SanctionKind,
  type SanctionReason,
  type SuspensionDuration,
} from "@omini/shared";

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

/** Same rule as the API: trimmed, 20 to 1000 characters. */
export function checkNote(raw: string): Checked<string> {
  const note = raw.normalize("NFC").trim();
  if (note.length < MODERATION_NOTE_MIN)
    return {
      ok: false,
      error: `Explique com pelo menos ${MODERATION_NOTE_MIN} caracteres (faltam ${MODERATION_NOTE_MIN - note.length}).`,
    };
  if (note.length > MODERATION_NOTE_MAX)
    return {
      ok: false,
      error: `Use no máximo ${MODERATION_NOTE_MAX} caracteres.`,
    };
  return { ok: true, value: note };
}

/** "NONE" keeps an upheld decision without a sanction on the account. */
export type SanctionChoice = "NONE" | SanctionKind;

export interface DecisionForm {
  outcome: ReportDecision | null;
  note: string;
  sanction: SanctionChoice;
  reason: SanctionReason | null;
  duration: SuspensionDuration | null;
  removeBio: boolean;
}

export const EMPTY_DECISION: DecisionForm = {
  outcome: null,
  note: "",
  sanction: "NONE",
  reason: null,
  duration: null,
  removeBio: false,
};

export function buildDecision(
  form: DecisionForm,
): Checked<ReportDecisionInput> {
  if (!form.outcome)
    return { ok: false, error: "Escolha procedente ou improcedente." };
  const note = checkNote(form.note);
  if (!note.ok) return note;
  if (form.outcome === "DISMISSED")
    return { ok: true, value: { outcome: "DISMISSED", note: note.value } };
  const value: ReportDecisionInput = { outcome: "UPHELD", note: note.value };
  if (form.sanction !== "NONE") {
    if (!form.reason)
      return { ok: false, error: "Escolha o motivo mostrado à conta." };
    if (form.sanction === "SUSPENSION" && !form.duration)
      return { ok: false, error: "Escolha a duração da suspensão." };
    value.sanction =
      form.sanction === "SUSPENSION"
        ? { kind: "SUSPENSION", reason: form.reason, duration: form.duration! }
        : { kind: "WARNING", reason: form.reason };
  }
  if (form.removeBio) value.removeBio = true;
  return { ok: true, value };
}

export interface SanctionForm {
  kind: SanctionKind | null;
  reason: SanctionReason | null;
  duration: SuspensionDuration | null;
  note: string;
}

export const EMPTY_SANCTION: SanctionForm = {
  kind: null,
  reason: null,
  duration: null,
  note: "",
};

export function buildSanction(
  form: SanctionForm,
): Checked<DirectSanctionInput> {
  if (!form.kind)
    return { ok: false, error: "Escolha advertência ou suspensão." };
  if (!form.reason)
    return { ok: false, error: "Escolha o motivo mostrado à conta." };
  if (form.kind === "SUSPENSION" && !form.duration)
    return { ok: false, error: "Escolha a duração da suspensão." };
  const note = checkNote(form.note);
  if (!note.ok) return note;
  return {
    ok: true,
    value:
      form.kind === "SUSPENSION"
        ? {
            kind: "SUSPENSION",
            reason: form.reason,
            duration: form.duration!,
            note: note.value,
          }
        : { kind: "WARNING", reason: form.reason, note: note.value },
  };
}

/** Exact e-mail search, as the API expects (no partial matches). */
export function checkEmail(raw: string): Checked<string> {
  const email = raw.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)
    return { ok: false, error: "Digite o e-mail completo da conta." };
  return { ok: true, value: email };
}
