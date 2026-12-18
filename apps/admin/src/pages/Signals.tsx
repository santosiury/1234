import type { ReactNode } from "react";
import {
  FRAUD_SIGNAL_RULES as RULES,
  type AdminSignalAccount,
} from "@omini/shared";
import type { AdminApi } from "../api";
import { formatDateTime } from "../format";
import { ErrorBanner, Section, useLoad } from "../ui";

type OnUser = (id: string) => void;

/** Account name that opens the account record, where sanctions are applied. */
function Person(props: { account: AdminSignalAccount; onUser: OnUser }) {
  const a = props.account;
  return (
    <span>
      <button type="button" className="link" onClick={() => props.onUser(a.id)}>
        {a.displayName}
      </button>{" "}
      <span className="muted small">
        (conta criada em {formatDateTime(a.createdAt)})
      </span>
      {!a.active && <span className="status status-bad">Conta inativa</span>}
    </span>
  );
}

function Signal(props: {
  title: string;
  rule: string;
  count: number;
  children: ReactNode;
}) {
  return (
    <Section title={`${props.title} (${props.count})`}>
      <p className="muted small">{props.rule}</p>
      {props.count === 0 ? (
        <p className="muted">Nenhum sinal.</p>
      ) : (
        props.children
      )}
    </Section>
  );
}

export function Signals(props: { api: AdminApi; onUser: OnUser }) {
  const { data, error, loading, reload } = useLoad(
    () => props.api.signals(),
    "signals",
  );
  const onUser = props.onUser;
  return (
    <>
      <Section
        title="Sinais antifraude"
        actions={
          <button type="button" onClick={reload} disabled={loading}>
            Atualizar
          </button>
        }
      >
        <p className="prose">
          Sinais são só pistas: nenhum deles pune ninguém. Abra a conta para
          analisar e, se for o caso, advertir ou suspender com motivo. Consultar
          esta página fica na auditoria.
        </p>
        <ErrorBanner message={error} />
        {loading && !data && <p className="muted">Carregando…</p>}
        {data && (
          <p className="muted small">
            Calculado em {formatDateTime(data.generatedAt)}. Exceto o celular
            repetido, os sinais olham os últimos {data.windowDays} dias. Cada
            lista mostra até {RULES.listLimit} itens.
          </p>
        )}
      </Section>
      {data && (
        <>
          <Signal
            title="Mesmo celular em mais de uma conta"
            rule="Contas com o mesmo número de celular. Só os 4 últimos dígitos aparecem."
            count={data.sharedPhones.length}
          >
            <ul className="timeline">
              {data.sharedPhones.map((group) => (
                <li key={group.accounts.map((a) => a.id).join()}>
                  <strong>Final {group.phoneEnding}</strong> ·{" "}
                  {group.accounts.length} contas
                  <ul>
                    {group.accounts.map((a) => (
                      <li key={a.id}>
                        <Person account={a} onUser={onUser} />
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </Signal>
          <Signal
            title="Avaliações entre contas com o mesmo celular"
            rule="Uma conta avaliou outra que usa o mesmo número. A nota não é mostrada."
            count={data.sharedPhoneReviews.length}
          >
            <ul className="timeline">
              {data.sharedPhoneReviews.map((r) => (
                <li key={r.reviewId}>
                  <Person account={r.author} onUser={onUser} /> avaliou{" "}
                  <Person account={r.subject} onUser={onUser} /> em{" "}
                  {formatDateTime(r.submittedAt)}
                </li>
              ))}
            </ul>
          </Signal>
          <Signal
            title="Muitas conclusões entre o mesmo par"
            rule={`${RULES.pairCompletions} ou mais solicitações concluídas entre o mesmo cliente e prestador em ${RULES.pairWindowDays} dias.`}
            count={data.frequentPairs.length}
          >
            <ul className="timeline">
              {data.frequentPairs.map((p) => (
                <li key={`${p.client.id}:${p.provider.id}`}>
                  Cliente <Person account={p.client} onUser={onUser} /> e
                  prestador <Person account={p.provider} onUser={onUser} />:{" "}
                  <strong>{p.completed}</strong> concluídas entre{" "}
                  {formatDateTime(p.firstCompletedAt)} e{" "}
                  {formatDateTime(p.lastCompletedAt)}
                </li>
              ))}
            </ul>
          </Signal>
          <Signal
            title="Avaliação feita por conta nova"
            rule={`A conta que avaliou tinha menos de ${RULES.newAccountReviewHours} horas.`}
            count={data.newAccountReviews.length}
          >
            <ul className="timeline">
              {data.newAccountReviews.map((r) => (
                <li key={r.reviewId}>
                  <Person account={r.author} onUser={onUser} /> avaliou{" "}
                  <Person account={r.subject} onUser={onUser} /> em{" "}
                  {formatDateTime(r.submittedAt)}, com {r.authorAgeHours} h de
                  conta
                </li>
              ))}
            </ul>
          </Signal>
          <Signal
            title="Notas máximas vindas de contas novas"
            rule={`Recebeu ${RULES.maxRatingsMin} ou mais notas máximas e pelo menos metade veio de contas com menos de ${RULES.newAccountDays} dias.`}
            count={data.newAccountRatings.length}
          >
            <ul className="timeline">
              {data.newAccountRatings.map((r) => (
                <li key={r.subject.id}>
                  <Person account={r.subject} onUser={onUser} />:{" "}
                  {r.fromNewAccounts} de {r.maxRatings} notas máximas vieram de
                  contas novas
                </li>
              ))}
            </ul>
          </Signal>
        </>
      )}
    </>
  );
}
