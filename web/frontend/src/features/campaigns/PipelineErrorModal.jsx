import { useState } from "react";
import { AlertTriangle, Check, ChevronDown, ChevronUp, Clock, Copy, RefreshCw, Terminal } from "lucide-react";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";

const CODE_BADGE_LABELS = {
  CLAUDE_SESSION_LIMIT: { label: "Claude Kota Limiti", tone: "red" },
  CLAUDE_AUTH_EXPIRED: { label: "Oturum / Yetki Hatası", tone: "red" },
  OPENROUTER_BUDGET_EXCEEDED: { label: "Bütçe Limiti", tone: "red" },
  EXA_QUOTA_OR_AUTH: { label: "Exa API Hatası", tone: "red" },
  PLATFORM_API_ERROR: { label: "Platform Uyarısı", tone: "amber" },
  LLM_TIMEOUT: { label: "Zaman Aşımı", tone: "amber" },
  PIPELINE_CANCELLED: { label: "Durduruldu", tone: "amber" },
  PIPELINE_RUNTIME_ERROR: { label: "Sistem Hatası", tone: "red" },
};

function formatIssueDate(dateStr) {
  if (!dateStr) return "—";
  try {
    const normalized = String(dateStr).includes("Z") || String(dateStr).includes("+")
      ? String(dateStr)
      : `${dateStr}Z`;
    const d = new Date(normalized);
    if (isNaN(d.getTime())) return String(dateStr);
    return d.toLocaleString("tr-TR", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return String(dateStr);
  }
}

function getBadgeMeta(issue) {
  if (!issue) return { label: "Bilgi", tone: "gray" };
  return CODE_BADGE_LABELS[issue.code] || {
    label: issue.severity === "warning" ? "Uyarı" : "Hata",
    tone: issue.severity === "warning" ? "amber" : "red",
  };
}

export function PipelineErrorModal({
  open,
  onClose,
  campaignName,
  run,
  diagnostics,
  loading,
  error,
  isAdmin = false,
  onRefresh,
}) {
  const [showTechLogs, setShowTechLogs] = useState(false);
  const [copied, setCopied] = useState(false);

  if (!open) {
    return null;
  }

  const summary = diagnostics?.summary || run?.error_summary || null;
  const issues = Array.isArray(diagnostics?.issues) ? diagnostics.issues : [];
  const techLogs = diagnostics?.technical_logs || null;
  const badgeMeta = getBadgeMeta(summary);

  const handleCopyLogs = async () => {
    const lines = [
      ...(techLogs?.error_message ? [`ERROR: ${techLogs.error_message}`, ""] : []),
      ...(Array.isArray(techLogs?.log_lines) ? techLogs.log_lines : []),
    ].join("\n");
    if (!lines) return;
    try {
      await navigator.clipboard.writeText(lines);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failures in restricted browser contexts.
    }
  };

  return (
    <Modal
      title={`Kampanya Hata / Uyarı Detayı${campaignName ? ` — ${campaignName}` : ""}`}
      onClose={onClose}
      size="max-w-3xl"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-slate-500">
            {run?.id ? `Çalıştırma #${run.id}` : ""}{" "}
            {diagnostics?.status || run?.status ? `(${diagnostics?.status || run?.status})` : ""}
          </div>
          <div className="flex items-center gap-2">
            {onRefresh && (
              <Button variant="outline" onClick={onRefresh} disabled={loading}>
                <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
                Yenile
              </Button>
            )}
            <Button onClick={onClose}>Kapat</Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {loading && !diagnostics && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
            Hata detayları yükleniyor...
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {error}
          </div>
        )}

        {summary && (
          <div
            className={`rounded-xl border p-4 ${
              summary.severity === "warning"
                ? "border-amber-200 bg-amber-50/80"
                : "border-red-200 bg-red-50/80"
            }`}
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle
                  className={`h-5 w-5 shrink-0 ${
                    summary.severity === "warning" ? "text-amber-600" : "text-red-600"
                  }`}
                />
                <h4 className="text-base font-semibold text-slate-900">
                  {summary.title_tr || "Kampanya Çalışma Uyarısı"}
                </h4>
              </div>
              <Badge tone={badgeMeta.tone}>{badgeMeta.label}</Badge>
            </div>

            <p className="mt-2 text-sm text-slate-800">{summary.message_tr}</p>

            {summary.action_tr && (
              <p className="mt-2 text-xs font-medium text-slate-600">
                Önerilen Aksiyon: {summary.action_tr}
              </p>
            )}

            {summary.retry_at_tr && (
              <div className="mt-3 inline-flex items-center gap-2 rounded-lg border border-indigo-200 bg-white px-3 py-2 text-xs font-semibold text-indigo-700 shadow-xs">
                <Clock className="h-4 w-4 shrink-0" />
                <span>Önerilen Tekrar Deneme Saati: {summary.retry_at_tr}</span>
              </div>
            )}
          </div>
        )}

        {!loading && !summary && !error && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
            Bu çalıştırma için kayıtlı bir hata veya uyarı bulunamadı.
          </div>
        )}

        {issues.length > 0 && (
          <div>
            <h5 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Tespit Edilen Kayıtlar ({issues.length})
            </h5>
            <div className="space-y-2">
              {issues.map((item, idx) => {
                const itemMeta = getBadgeMeta(item);
                return (
                  <div
                    key={`${item.code}-${item.phase || "all"}-${idx}`}
                    className="rounded-xl border border-slate-200 bg-white p-3.5 text-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={itemMeta.tone}>{itemMeta.label}</Badge>
                        {item.phase_label_tr && (
                          <span className="text-xs font-medium text-slate-600">
                            {item.phase_label_tr}
                          </span>
                        )}
                        {item.count > 1 && (
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                            {item.count}x tekrarlandı
                          </span>
                        )}
                      </div>
                      <span className="text-xs text-slate-500">
                        {formatIssueDate(item.last_seen)}
                      </span>
                    </div>
                    <p className="mt-2 text-sm text-slate-800">{item.message_tr}</p>
                    {isAdmin && item.sample_raw && (
                      <p className="mt-1.5 rounded bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-600 break-words">
                        {item.sample_raw}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {isAdmin && techLogs && (techLogs.error_message || (techLogs.log_lines || []).length > 0) && (
          <div className="rounded-xl border border-slate-200 bg-slate-50">
            <div className="flex items-center justify-between px-4 py-3">
              <button
                type="button"
                onClick={() => setShowTechLogs((prev) => !prev)}
                className="flex items-center gap-2 text-xs font-semibold text-slate-700 hover:text-slate-900"
              >
                <Terminal className="h-4 w-4 text-slate-500" />
                <span>Teknik Loglar (Sadece Admin — Maskelenmiş)</span>
                {showTechLogs ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </button>

              {showTechLogs && (
                <button
                  type="button"
                  onClick={handleCopyLogs}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? "Kopyalandı" : "Kopyala"}
                </button>
              )}
            </div>

            {showTechLogs && (
              <div className="border-t border-slate-200 p-3">
                {techLogs.error_message && (
                  <pre className="mb-2 max-h-36 overflow-auto rounded-lg bg-slate-900 p-3 text-xs text-red-300 whitespace-pre-wrap break-words">
                    {techLogs.error_message}
                  </pre>
                )}
                {(techLogs.log_lines || []).length > 0 && (
                  <pre className="max-h-56 overflow-auto rounded-lg bg-slate-900 p-3 text-xs text-slate-200 whitespace-pre-wrap break-words">
                    {techLogs.log_lines.join("\n")}
                  </pre>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
