import { useState } from "react";
import { ADMIN_AUDIT_LABELS } from "@omini/shared";
import type { AdminApi } from "../api";
import { formatDateTime, shortId } from "../format";
import { ErrorBanner, Pager, Section, useLoad } from "../ui";

const TARGET_LABELS: Record<string, string> = {
  ADMIN: "Administrador",
  REPORT: "Denúncia",
  USER: "Conta",
  SANCTION: "Sanção",
  APPEAL: "Pedido de revisão",
  PROVIDER: "Prestador",
  REQUEST: "Atendimento",
  SERVICE: "Serviço",
  CATALOG_HIDE: "Ocultação",
  CATEGORY: "Categoria",
};

export function Audit(props: { api: AdminApi }) {
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useLoad(
    () => props.api.audit(page),
    String(page),
  );

  return (
    <Section
      title="Auditoria"
      actions={
        <button type="button" onClick={reload} disabled={loading}>
          Atualizar
        </button>
      }
    >
      <p className="muted small">
        Somente leitura. Nada aqui pode ser alterado ou apagado.
      </p>
      <ErrorBanner message={error} />
      {loading && !data && <p className="muted">Carregando…</p>}
      {data && data.items.length === 0 && (
        <p className="muted">Nenhum registro.</p>
      )}
      {data && data.items.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>Quando</th>
              <th>Quem</th>
              <th>Ação</th>
              <th>Alvo</th>
              <th>Motivo</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((entry) => (
              <tr key={entry.id}>
                <td>{formatDateTime(entry.createdAt)}</td>
                <td>{entry.actorName}</td>
                <td>{ADMIN_AUDIT_LABELS[entry.action] ?? entry.action}</td>
                <td>
                  {TARGET_LABELS[entry.targetType] ?? entry.targetType}{" "}
                  <code title={entry.targetId ?? ""}>
                    {shortId(entry.targetId)}
                  </code>
                </td>
                <td className="prose">{entry.reason ?? "—"}</td>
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
