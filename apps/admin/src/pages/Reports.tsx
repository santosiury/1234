import { useState } from "react";
import {
  REPORT_REASON_LABELS,
  REPORT_STATUS_LABELS,
  REPORT_STATUSES,
  type ReportStatus,
  type ReportTarget,
} from "@omini/shared";
import type { AdminApi } from "../api";
import { formatDateTime } from "../format";
import { ErrorBanner, Pager, Section, useLoad } from "../ui";

export const TARGET_LABELS: Record<ReportTarget, string> = {
  PROVIDER: "Perfil do prestador",
  REQUEST_USER: "Participante de um atendimento",
};

export function Reports(props: {
  api: AdminApi;
  onOpen: (id: string) => void;
}) {
  const [status, setStatus] = useState<ReportStatus | null>(null);
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useLoad(
    () => props.api.reports(status, page),
    `${status}:${page}`,
  );

  return (
    <Section
      title="Denúncias"
      actions={
        <button type="button" onClick={reload} disabled={loading}>
          Atualizar
        </button>
      }
    >
      <div className="filters">
        <button
          type="button"
          className={status === null ? "chip active" : "chip"}
          onClick={() => {
            setStatus(null);
            setPage(1);
          }}
        >
          Todas
        </button>
        {REPORT_STATUSES.map((s) => (
          <button
            key={s}
            type="button"
            className={status === s ? "chip active" : "chip"}
            onClick={() => {
              setStatus(s);
              setPage(1);
            }}
          >
            {REPORT_STATUS_LABELS[s]}
          </button>
        ))}
      </div>
      <p className="muted small">
        Abertas e em análise aparecem da mais antiga para a mais nova;
        decididas, da mais nova para a mais antiga.
      </p>
      <ErrorBanner message={error} />
      {loading && !data && <p className="muted">Carregando…</p>}
      {data && data.items.length === 0 && (
        <p className="muted">Nenhuma denúncia aqui.</p>
      )}
      {data && data.items.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>Recebida em</th>
              <th>Sobre</th>
              <th>Motivo</th>
              <th>Conta denunciada</th>
              <th>Situação</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.items.map((item) => (
              <tr key={item.id}>
                <td>{formatDateTime(item.createdAt)}</td>
                <td>{TARGET_LABELS[item.targetType]}</td>
                <td>{REPORT_REASON_LABELS[item.reason]}</td>
                <td>{item.subjectName}</td>
                <td>
                  <span
                    className={`status status-${item.status.toLowerCase()}`}
                  >
                    {REPORT_STATUS_LABELS[item.status]}
                  </span>
                </td>
                <td>
                  <button type="button" onClick={() => props.onOpen(item.id)}>
                    Abrir
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {data && (
        <Pager
          page={page}
          total={data.total}
          pageSize={data.pageSize}
          onPage={setPage}
        />
      )}
    </Section>
  );
}
