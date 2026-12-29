import { MEASUREMENTS } from '../utils/sizeFinder';
import type { ChartData } from '../services/sizeFinder';

/** The approved ranges as a table: used by shoppers to compare by hand and by admins as the preview before publishing. */
export default function SizeChartTable({ chart }: { chart: Pick<ChartData, 'measurements' | 'sizes' | 'unit'> }) {
  return (
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Size chart">
      <table className="w-full min-w-max text-left text-sm">
        <thead>
          <tr className="border-b-2 border-neutral-950">
            <th scope="col" className="py-2 pr-4">Size</th>
            {chart.measurements.map((m) => <th scope="col" key={m.key} className="py-2 pr-4">{MEASUREMENTS[m.key].label} ({m.key === 'weight' ? 'kg' : chart.unit})</th>)}
          </tr>
        </thead>
        <tbody>
          {chart.sizes.map((s, i) => (
            <tr key={i} className="border-b border-neutral-200">
              <th scope="row" className="py-2 pr-4 font-bold">{s.label || '?'}</th>
              {chart.measurements.map((m) => { const r = s.ranges[m.key]; return <td key={m.key} className="py-2 pr-4">{r && Number.isFinite(r.min) && Number.isFinite(r.max) ? `${r.min}–${r.max}` : '—'}</td>; })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
