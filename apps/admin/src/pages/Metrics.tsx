import type { AdminApi } from "../api";
import { formatDateTime } from "../format";
import { ErrorBanner, Section, useLoad } from "../ui";

function Stat(props: {
  label: string;
  value: number;
  hint?: string;
  alert?: boolean;
}) {
  return (
    <div className={props.alert && props.value > 0 ? "stat alert" : "stat"}>
      <span className="stat-value">{props.value}</span>
      <span className="stat-label">{props.label}</span>
      {props.hint && <span className="muted small">{props.hint}</span>}
    </div>
  );
}

export function Metrics(props: { api: AdminApi }) {
  const { data, error, loading, reload } = useLoad(
    () => props.api.metrics(),
    "metrics",
  );
  return (
    <Section
      title="Indicadores"
      actions={
        <button type="button" onClick={reload} disabled={loading}>
          Atualizar
        </button>
      }
    >
      <ErrorBanner message={error} />
      {loading && !data && <p className="muted">Carregando…</p>}
      {data && (
        <>
          <h3>Para agir</h3>
          <div className="stats">
            <Stat label="Denúncias recebidas" value={data.reports.open} alert />
            <Stat
              label="Denúncias em análise"
              value={data.reports.inReview}
              alert
            />
            <Stat
              label="Pedidos de revisão em aberto"
              value={data.appeals.open}
              alert
            />
          </div>
          <h3>Moderação</h3>
          <div className="stats">
            <Stat
              label="Denúncias decididas"
              value={data.reports.decidedLast7Days}
              hint="últimos 7 dias"
            />
            <Stat label="Contas suspensas" value={data.accounts.suspended} />
            <Stat label="Prestadores ocultos" value={data.providers.hidden} />
            <Stat label="Serviços ocultos" value={data.services.hidden} />
            <Stat
              label="Categorias desativadas"
              value={data.categories.inactive}
              hint={`de ${data.categories.total}`}
            />
          </div>
          <h3>Uso</h3>
          <div className="stats">
            <Stat
              label="Contas"
              value={data.accounts.total}
              hint={`${data.accounts.active} ativas`}
            />
            <Stat label="Prestadores" value={data.providers.total} />
            <Stat
              label="Solicitações criadas"
              value={data.requests.createdLast7Days}
              hint="últimos 7 dias"
            />
            <Stat
              label="Solicitações concluídas"
              value={data.requests.completedLast7Days}
              hint="últimos 7 dias"
            />
          </div>
          <p className="muted small">
            Calculado em {formatDateTime(data.generatedAt)}. Só contagens, sem
            dados pessoais.
          </p>
        </>
      )}
    </Section>
  );
}
