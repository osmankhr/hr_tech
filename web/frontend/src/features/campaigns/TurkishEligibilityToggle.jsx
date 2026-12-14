import { ShieldCheck } from "lucide-react";
import { Badge } from "../../components/ui/Badge";

/**
 * Reusable checkbox/toggle card for enforcing Turkish citizenship / work authorization
 * and Turkish language eligibility during candidate search & filtering.
 */
export function TurkishEligibilityToggle({ checked = true, onChange }) {
  const isEnabled = Boolean(checked);

  return (
    <label
      className={`mt-4 flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors ${
        isEnabled
          ? "border-emerald-200 bg-emerald-50/60"
          : "border-slate-200 bg-slate-50/70"
      }`}
    >
      <input
        type="checkbox"
        checked={isEnabled}
        onChange={(event) => onChange && onChange(event.target.checked)}
        className="mt-1 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
      />

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <ShieldCheck
            className={`h-4 w-4 shrink-0 ${
              isEnabled ? "text-emerald-700" : "text-slate-400"
            }`}
          />
          <span className="text-sm font-semibold text-slate-900">
            Yabancı Uyruklu Profilleri Getirme (T.C. Çalışma Yetkisi &amp; Türkçe Zorunlu)
          </span>
          <Badge tone={isEnabled ? "green" : "gray"}>
            {isEnabled ? "Aktif" : "Kapalı"}
          </Badge>
        </div>

        <p className="mt-1 text-xs text-slate-600">
          Profildeki eğitim (Türkiye üniversitesi/lisesi), dil ve iş geçmişi kanıtlarına göre
          yalnızca Türkiye&apos;de yasal çalışma yetkisi ve akıcı Türkçe yetkinliği bulunan adayları
          kabul eder. Profil bilgisi yetersiz/belirsiz olanları İK manuel kontrolü için{" "}
          <strong>PENDING</strong> olarak işaretler (yalnızca isme bakarak eleme yapılmaz).
        </p>
      </div>
    </label>
  );
}
