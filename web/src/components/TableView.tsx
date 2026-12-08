import React, { useMemo, useState } from 'react';
import { Placement, PlacementStatus, EligibilityVerdict } from '../types';
import { Filters, formatRelativeDeadline } from '../lib/useFilters';
import { ExternalLink, Eye, ArrowUpDown, ArrowUp, ArrowDown, X, Trash2 } from 'lucide-react';

interface Props {
  placements: Placement[];
  allCount: number;
  filters: Filters;
  onFiltersChange: (patch: Partial<Filters>) => void;
  onSelect: (p: Placement) => void;
  onStatusChange: (id: number, status: PlacementStatus) => void;
  onDelete: (id: number) => void;
}

type SortField = 'report_number' | 'company_name' | 'ctc_numeric' | 'match_score' | 'deadline' | 'updated_at';

const STATUSES: { value: string; label: string }[] = [
  { value: 'ALL', label: 'All stages' },
  { value: 'Discovered', label: 'Discovered' },
  { value: 'Applied', label: 'Applied' },
  { value: 'OA Scheduled', label: 'Assessment' },
  { value: 'Interview', label: 'Interview' },
  { value: 'Offer', label: 'Offer' },
  { value: 'Rejected', label: 'Closed' },
];

const VERDICT: Record<EligibilityVerdict, { label: string; className: string; dot: string }> = {
  ELIGIBLE: { label: 'Eligible', className: 'text-ok', dot: 'bg-ok' },
  BORDERLINE: { label: 'Borderline', className: 'text-warn', dot: 'bg-warn' },
  INELIGIBLE: { label: 'Ineligible', className: 'text-bad', dot: 'bg-bad' },
};


function parseDate(s?: string) {
  if (!s) return null;
  const d = new Date(s.trim().replace(' ', 'T'));
  return isNaN(d.getTime()) ? null : d;
}

export const TableView: React.FC<Props> = ({ placements, allCount, filters, onFiltersChange, onSelect, onStatusChange, onDelete }) => {
  const [sortBy, setSortBy] = useState<SortField>('report_number');
  const [sortAsc, setSortAsc] = useState(false);

  const rows = useMemo(() => {
    const list = [...placements];
    list.sort((a, b) => {
      const dir = sortAsc ? 1 : -1;
      if (sortBy === 'company_name') return dir * a.company_name.localeCompare(b.company_name);
      if (sortBy === 'deadline') {
        const da = parseDate(a.deadline)?.getTime() ?? (sortAsc ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY);
        const db = parseDate(b.deadline)?.getTime() ?? (sortAsc ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY);
        return dir * (da - db);
      }
      if (sortBy === 'updated_at') {
        const da = parseDate(a.updated_at)?.getTime() ?? 0;
        const db = parseDate(b.updated_at)?.getTime() ?? 0;
        return dir * (da - db);
      }
      const va = (a[sortBy] as number) ?? 0;
      const vb = (b[sortBy] as number) ?? 0;
      return dir * (va - vb);
    });
    return list;
  }, [placements, sortBy, sortAsc]);

  const toggleSort = (field: SortField) => {
    if (sortBy === field) setSortAsc(!sortAsc); else { setSortBy(field); setSortAsc(field === 'company_name' || field === 'deadline'); }
  };

  const SortIcon = ({ field }: { field: SortField }) => {
    if (sortBy !== field) return <ArrowUpDown className="w-3 h-3 text-ink-4" />;
    return sortAsc ? <ArrowUp className="w-3 h-3 text-ink" /> : <ArrowDown className="w-3 h-3 text-ink" />;
  };

  const ariaSort = (field: SortField): React.AriaAttributes['aria-sort'] => {
    if (sortBy !== field) return 'none';
    return sortAsc ? 'ascending' : 'descending';
  };

  const exportCsv = () => {
    const header = ['Report', 'Company', 'Role', 'Status', 'Verdict', 'CTC', 'Location', 'Deadline', 'Fit', 'URL'];
    const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = rows.map((p) => [p.report_number, p.company_name, p.role, p.status, p.eligibility_verdict, p.ctc, p.location, p.deadline, p.match_score, p.apply_url].map(esc).join(','));
    const blob = new Blob([[header.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'placements.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col w-full">
      <div className="flex-none flex flex-wrap items-center gap-2 px-3 sm:px-4 py-2 border-b border-hair">
        <span className="text-[12px] text-ink-3">Filters</span>

        <label className="relative flex items-center gap-1 h-8 pl-2.5 pr-2 rounded-control border border-hair text-[12px]">
          <span className="text-ink-4">Verdict</span>
          <select value={filters.verdict} onChange={(e) => onFiltersChange({ verdict: e.target.value })} aria-label="Filter by verdict"
            className="appearance-none bg-transparent pr-4 text-[12px] text-ink-2 outline-none cursor-pointer">
            <option value="ALL" className="bg-panel text-ink">All</option>
            <option value="ELIGIBLE" className="bg-panel text-ink">Eligible</option>
            <option value="BORDERLINE" className="bg-panel text-ink">Borderline</option>
            <option value="INELIGIBLE" className="bg-panel text-ink">Ineligible</option>
          </select>
          <span aria-hidden className="pointer-events-none absolute right-2 text-[10px] text-ink-3">▾</span>
        </label>

        <label className="relative flex items-center gap-1 h-8 pl-2.5 pr-2 rounded-control border border-hair text-[12px]">
          <span className="text-ink-4">Stage</span>
          <select value={filters.status} onChange={(e) => onFiltersChange({ status: e.target.value })} aria-label="Filter by stage"
            className="appearance-none bg-transparent pr-4 text-[12px] text-ink-2 outline-none cursor-pointer">
            {STATUSES.map((s) => <option key={s.value} value={s.value} className="bg-panel text-ink">{s.label}</option>)}
          </select>
          <span aria-hidden className="pointer-events-none absolute right-2 text-[10px] text-ink-3">▾</span>
        </label>

        {(filters.verdict !== 'ALL' || filters.status !== 'ALL' || filters.q) && (
          <button onClick={() => onFiltersChange({ verdict: 'ALL', status: 'ALL', q: '' })}
            className="h-8 px-2 text-[12px] text-ink-3 hover:text-ink inline-flex items-center gap-1">
            <X className="w-3 h-3" /> Clear
          </button>
        )}

        <div className="flex-1" />
        <span className="font-mono text-[11px] text-ink-4">{rows.length} of {allCount}</span>
        <button onClick={exportCsv} className="h-8 px-2.5 rounded-control border border-hair text-[12px] text-ink-2 hover:border-hair-strong hover:text-white">Export CSV</button>
      </div>

      <div className="flex-1 min-h-0 overflow-auto">
        <table className="w-full min-w-[980px] text-[12px]">
          <thead className="sticky top-0 z-10 bg-canvas">
            <tr className="text-[10px] uppercase tracking-[0.08em] text-ink-4">
              <th aria-sort={ariaSort('report_number')} className="h-9 text-left font-medium px-3 border-b border-hair w-[60px]">
                <button onClick={() => toggleSort('report_number')} className="inline-flex items-center gap-1 hover:text-ink-2"># <SortIcon field="report_number" /></button>
              </th>
              <th aria-sort={ariaSort('company_name')} className="h-9 text-left font-medium px-3 border-b border-hair">
                <button onClick={() => toggleSort('company_name')} className="inline-flex items-center gap-1 hover:text-ink-2">Company & role <SortIcon field="company_name" /></button>
              </th>
              <th className="h-9 text-left font-medium px-3 border-b border-hair">Location</th>
              <th aria-sort={ariaSort('ctc_numeric')} className="h-9 text-right font-medium px-3 border-b border-hair">
                <button onClick={() => toggleSort('ctc_numeric')} className="inline-flex items-center gap-1 hover:text-ink-2 ml-auto">Package <SortIcon field="ctc_numeric" /></button>
              </th>
              <th className="h-9 text-left font-medium px-3 border-b border-hair">Eligibility</th>
              <th aria-sort={ariaSort('match_score')} className="h-9 text-left font-medium px-3 border-b border-hair">
                <button onClick={() => toggleSort('match_score')} className="inline-flex items-center gap-1 hover:text-ink-2">Fit <SortIcon field="match_score" /></button>
              </th>
              <th className="h-9 text-left font-medium px-3 border-b border-hair">Stage</th>
              <th aria-sort={ariaSort('deadline')} className="h-9 text-left font-medium px-3 border-b border-hair">
                <button onClick={() => toggleSort('deadline')} className="inline-flex items-center gap-1 hover:text-ink-2">Deadline <SortIcon field="deadline" /></button>
              </th>
              <th aria-sort={ariaSort('updated_at')} className="h-9 text-left font-medium px-3 border-b border-hair">
                <button onClick={() => toggleSort('updated_at')} className="inline-flex items-center gap-1 hover:text-ink-2">Updated <SortIcon field="updated_at" /></button>
              </th>
              <th className="h-9 border-b border-hair w-[96px]" />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={10} className="h-[220px] text-center text-[12px] text-ink-4">No drives match these filters.</td></tr>
            ) : rows.map((p) => {
              const verdict = VERDICT[p.eligibility_verdict] ?? { label: String(p.eligibility_verdict || 'Unknown'), className: 'text-ink-3', dot: 'bg-ink-4' };
              const rel = formatRelativeDeadline(p.deadline);
              const showDeadline = rel.state === 'urgent' || rel.state === 'soon' || rel.state === 'later';
              const deadlineTone = rel.state === 'urgent' ? 'text-warn' : rel.state === 'soon' ? 'text-info' : 'text-ink-3';
              const fit = Math.min(100, Math.max(0, p.match_score || 0));
              return (
                <tr key={p.id} onClick={() => onSelect(p)} className="group cursor-pointer border-b border-[#141417] hover:bg-[#0b0b0d]">
                  <td className="h-[52px] px-3 font-mono text-[11px] text-ink-4">#{String(p.report_number).padStart(3, '0')}</td>
                  <td className="h-[52px] px-3 min-w-0">
                    <div className="text-[13px] font-medium text-ink truncate">{p.company_name}</div>
                    <div className="text-[11px] text-ink-3 truncate mt-0.5">{p.role}{p.job_type ? <span className="text-ink-4"> · {p.job_type}</span> : null}</div>
                  </td>
                  <td className="h-[52px] px-3 text-[12px] text-ink-3 truncate">{p.location || '—'}</td>
                  <td className="h-[52px] px-3 text-right">
                    <div className="font-mono text-[12px] text-ink">{p.ctc || 'TBA'}</div>
                    <div className="font-mono text-[10px] text-ink-4">{p.stipend || '—'}</div>
                  </td>
                  <td className="h-[52px] px-3">
                    <span className={`inline-flex items-center gap-1.5 text-[12px] ${verdict.className}`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${verdict.dot}`} />{verdict.label}
                    </span>
                    {p.needs_reverify && (
                      <div className="mt-0.5 text-[10px] text-warn">Profile updated — re-verify</div>
                    )}
                  </td>
                  <td className="h-[52px] px-3">
                    <div className="flex items-center gap-2">
                      <span className="flex-1 h-[3px] bg-[#26262a] rounded-full overflow-hidden min-w-[48px]">
                        <span className="block h-[3px] bg-[#c9c9c9] rounded-full" style={{ width: `${fit}%` }} />
                      </span>
                      <span className="w-8 text-right font-mono text-[11px] text-ink-2">{fit}%</span>
                    </div>
                  </td>
                  <td className="h-[52px] px-3" onClick={(e) => e.stopPropagation()}>
                    <label className="relative inline-flex items-center">
                      <select value={p.status} onChange={(e) => onStatusChange(p.id, e.target.value as PlacementStatus)} aria-label={`Stage for ${p.company_name}`}
                        className="appearance-none h-8 pl-2 pr-6 rounded-control border border-hair bg-transparent text-[12px] text-ink-2 outline-none cursor-pointer hover:border-hair-strong hover:text-ink">
                        {STATUSES.filter(s => s.value !== 'ALL').map((s) => <option key={s.value} value={s.value} className="bg-panel text-ink">{s.label}</option>)}
                      </select>
                      <span aria-hidden className="pointer-events-none absolute right-2 text-[10px] text-ink-4">▾</span>
                    </label>
                  </td>
                  <td className="h-[52px] px-3">
                    {showDeadline ? (
                      <>
                        <div className={`text-[12px] font-mono ${deadlineTone}`} title={p.deadline}>{rel.label}</div>
                        <div className="text-[10px] text-ink-4 mt-0.5 truncate">{p.deadline}</div>
                      </>
                    ) : (
                      <span className="text-[11px] text-ink-4">—</span>
                    )}
                  </td>
                  <td className="h-[52px] px-3 text-[11px] text-ink-4 font-mono">{p.updated_at?.slice(0, 10) || '—'}</td>
                  <td className="h-[52px] px-2" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-end gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
                      {p.apply_url && (
                        <a href={p.apply_url} target="_blank" rel="noreferrer" aria-label={`Open application for ${p.company_name}`}
                          className="grid place-items-center h-8 w-8 rounded-control text-ink-3 hover:text-ink hover:bg-[#1a1a1d]">
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                      <button onClick={() => onSelect(p)} aria-label={`Open ${p.company_name}`}
                        className="grid place-items-center h-8 w-8 rounded-control text-ink-3 hover:text-ink hover:bg-[#1a1a1d]">
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                      <button onClick={() => onDelete(p.id)} aria-label={`Delete ${p.company_name}`}
                        className="grid place-items-center h-8 w-8 rounded-control text-ink-3 hover:text-bad hover:bg-[#1a1a1d]">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
