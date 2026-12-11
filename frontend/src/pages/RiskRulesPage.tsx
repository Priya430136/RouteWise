import {
  LOAD_ESCALATION_RULES,
  RECOMMENDATION_PRIORITIES,
  WEATHER_THRESHOLD_RULES,
} from '../config/appConfig';
import { getRiskPresentation } from '../utils/riskStyles';

export function RiskRulesPage() {
  return (
    <div className="space-y-8 max-w-5xl">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-navy-900">
          Weather Risk &amp; Load Classification Rules
        </h1>
        <p className="mt-1.5 text-sm text-slate-600 max-w-2xl">
          Every route checkpoint is classified using its estimated arrival time forecast and trailer load weight.
          Overall checkpoint risk equals the highest severity across wind, rain, and snow.
        </p>
      </div>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-navy-900">Checkpoint Weather Thresholds</h2>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <th className="py-3 px-6">Condition</th>
                <th className="py-3 px-4">Low</th>
                <th className="py-3 px-4">Moderate</th>
                <th className="py-3 px-4">High</th>
                <th className="py-3 px-4">Severe</th>
                <th className="py-3 px-6">No Travel</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono tabular-nums text-xs sm:text-sm">
              {WEATHER_THRESHOLD_RULES.map((rule) => (
                <tr key={rule.condition} className="hover:bg-slate-50/70 transition-colors">
                  <td className="py-3.5 px-6 font-sans font-medium text-navy-900">
                    {rule.condition}
                  </td>
                  <td className="py-3.5 px-4 text-emerald-700">{rule.low}</td>
                  <td className="py-3.5 px-4 text-amber-700">{rule.moderate}</td>
                  <td className="py-3.5 px-4 text-orange-700">{rule.high}</td>
                  <td className="py-3.5 px-4 text-rose-700">{rule.severe}</td>
                  <td className="py-3.5 px-6 font-semibold text-red-900">{rule.noTravel}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h2 className="text-base font-semibold text-navy-900">Load-Weight Wind Escalation</h2>
          <div className="divide-y divide-slate-100">
            {LOAD_ESCALATION_RULES.map((rule) => {
              const riskStyle = getRiskPresentation(rule.resultingRisk);
              return (
                <div key={rule.id} className="py-3.5 first:pt-0 last:pb-0 space-y-1">
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span className="font-mono tabular-nums font-medium text-navy-900">
                      {rule.windRange} · {rule.loadCondition}
                    </span>
                    <span className={`font-semibold whitespace-nowrap ${riskStyle.textClass}`}>
                      {riskStyle.label}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{rule.summary}</p>
                </div>
              );
            })}
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h2 className="text-base font-semibold text-navy-900">Route Recommendation Priority</h2>
          <ol className="divide-y divide-slate-100">
            {RECOMMENDATION_PRIORITIES.map((item) => (
              <li key={item.rank} className="py-3.5 first:pt-0 last:pb-0 flex gap-3.5">
                <span className="font-mono tabular-nums text-xs font-semibold text-teal-700 pt-0.5 shrink-0">
                  0{item.rank}.
                </span>
                <div className="space-y-0.5">
                  <p className="text-sm font-medium text-navy-900">{item.criterion}</p>
                  <p className="text-xs text-slate-600 leading-relaxed">{item.rationale}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  );
}
