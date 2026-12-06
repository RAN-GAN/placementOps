import React, { useState } from 'react';
import { Placement, PlacementStatus, EligibilityVerdict } from '../types';
import { deadlineClass, deadlineState } from '../lib/format';
import {
  ExternalLink,
  Eye,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Search,
  X,
  Clock,
} from 'lucide-react';

interface TableViewProps {
  placements: Placement[];
  onSelect: (p: Placement) => void;
  onStatusChange: (id: number, status: PlacementStatus) => void;
}

type SortField = 'report_number' | 'company_name' | 'ctc_numeric' | 'match_score';

const STATUSES: PlacementStatus[] = [
  'Discovered',
  'Applied',
  'OA Scheduled',
  'Interview',
  'Offer',
  'Rejected',
];

const VERDICT_STYLE: Record<EligibilityVerdict, { label: string; className: string; dot: string }> = {
  ELIGIBLE: { label: 'Eligible', className: 'text-[#34d399]', dot: 'bg-ok' },
  BORDERLINE: { label: 'Borderline', className: 'text-[#fbbf24]', dot: 'bg-warn' },
  INELIGIBLE: { label: 'Ineligible', className: 'text-[#f87171]', dot: 'bg-bad' },
};

const COLUMNS: { width?: number }[] = [
  { width: 52 },
  {},
  { width: 104 },
  { width: 68 },
  { width: 128 },
  { width: 104 },
  { width: 94 },
  { width: 116 },
  { width: 136 },
  { width: 56 },
];

export const TableView: React.FC<TableViewProps> = ({ placements, onSelect, onStatusChange }) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [verdictFilter, setVerdictFilter] = useState('All');
  const [dueFilter, setDueFilter] = useState('All');
  const [sortBy, setSortBy] = useState<SortField>('report_number');
  const [sortAsc, setSortAsc] = useState(false);

  const parseDate = (s?: string) => {
    if (!s) return null;
    const d = new Date(s);
    if (!isNaN(d.getTime())) return d;
    const m = s.match(/(\d{4}-\d{2}-\d{2})/);
    if (m) { const d2 = new Date(m[1]); if (!isNaN(d2.getTime())) return d2; }
    return null;
  };

  const filtered = placements
    .filter((p) => {
      const q = searchTerm.toLowerCase();
      const matchSearch =
        p.company_name.toLowerCase().includes(q) ||
        p.role.toLowerCase().includes(q) ||
        p.ctc.toLowerCase().includes(q);

      const matchStatus = statusFilter === 'All' ? true : p.status === statusFilter;
      const matchVerdict = verdictFilter === 'All' ? true : p.eligibility_verdict === verdictFilter;

      let matchDue = true;
      const deadline = parseDate(p.deadline);
      const now = new Date();
      const soon = new Date(now.getTime() + 7*24*60*60*1000);
      const terminal = p.status === 'Offer' || p.status === 'Rejected';
      if (dueFilter === 'Overdue') matchDue = !!deadline && deadline < now && !terminal;
      if (dueFilter === 'Due soon') matchDue = !!deadline && deadline >= now && deadline <= soon && !terminal;
      if (dueFilter === 'Needs action') matchDue = !terminal && (p.status === 'Discovered' || (!!deadline && deadline <= soon));
      return matchSearch && matchStatus && matchVerdict && matchDue;
    })
    .sort((a, b) => {
      if (sortBy === 'company_name') {
        const valA = (a.company_name || '').toLowerCase();
        const valB = (b.company_name || '').toLowerCase();
        return sortAsc ? valA.localeCompare(valB) : valB.localeCompare(valA);
      }

      const valA = (a[sortBy] as number) ?? 0;
      const valB = (b[sortBy] as number) ?? 0;
      return sortAsc ? valA - valB : valB - valA;
    });

  const toggleSort = (field: SortField) => {
    if (sortBy === field) {
      setSortAsc(!sortAsc);
    } else {
      setSortBy(field);
      setSortAsc(false);
    }
  };

  const renderSortIndicator = (field: SortField) => {
    if (sortBy !== field) {
      return <ArrowUpDown className="w-2.5 h-2.5 text-ink-4 group-hover:text-ink-2" />;
    }
    return sortAsc
      ? <ArrowUp className="w-2.5 h-2.5 text-ink" />
      : <ArrowDown className="w-2.5 h-2.5 text-ink" />;
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col w-full">
      {/* Toolbar */}
      <div className="flex-none flex flex-wrap sm:flex-nowrap items-center gap-2 px-3 sm:px-[18px] py-2 sm:py-0 h-auto sm:h-11 border-b border-hair">
        <div className="relative w-full sm:w-[210px] shrink-0">
          <Search className="w-[11px] h-[11px] text-ink-4 absolute left-2 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search company, role, CTC"
            aria-label="Search placements"
            className="w-full h-[26px] pl-[26px] pr-7 bg-[#08080a] border border-hair rounded-[6px] text-[11.5px] text-ink placeholder:text-ink-4 outline-none transition-colors focus:border-hair-strong focus:bg-[#0b0b0d]"
          />
          {searchTerm && (
            <button
              onClick={() => setSearchTerm('')}
              aria-label="Clear search"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 grid place-items-center h-4 w-4 text-ink-4 hover:text-ink-2"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        <div className="flex-1" />

        <label className="relative flex items-center gap-1 h-[26px] pl-2 pr-1.5 rounded-[6px] border border-hair text-[11.5px]">
          <span className="text-ink-4">View</span>
          <select
            value={dueFilter}
            onChange={(e) => setDueFilter(e.target.value)}
            aria-label="Filter by due"
            className="appearance-none bg-transparent pr-3.5 text-[11.5px] text-ink-2 outline-none cursor-pointer"
          >
            <option value="All" className="bg-panel text-ink">All</option>
            <option value="Needs action" className="bg-panel text-ink">Needs action</option>
            <option value="Due soon" className="bg-panel text-ink">Due soon (7d)</option>
            <option value="Overdue" className="bg-panel text-ink">Overdue</option>
          </select>
          <span aria-hidden className="pointer-events-none absolute right-1.5 text-[9px] text-ink-3">▾</span>
        </label>

        <label className="relative flex items-center gap-1 h-[26px] pl-2 pr-1.5 rounded-[6px] border border-hair text-[11.5px]">
          <span className="text-ink-4">Verdict</span>
          <select
            value={verdictFilter}
            onChange={(e) => setVerdictFilter(e.target.value)}
            aria-label="Filter by verdict"
            className="appearance-none bg-transparent pr-3.5 text-[11.5px] text-ink-2 outline-none cursor-pointer"
          >
            <option value="All" className="bg-panel text-ink">All</option>
            <option value="ELIGIBLE" className="bg-panel text-ink">Eligible</option>
            <option value="BORDERLINE" className="bg-panel text-ink">Borderline</option>
            <option value="INELIGIBLE" className="bg-panel text-ink">Ineligible</option>
          </select>
          <span aria-hidden className="pointer-events-none absolute right-1.5 text-[9px] text-ink-3">▾</span>
        </label>

        <label className="relative flex items-center gap-1 h-[26px] pl-2 pr-1.5 rounded-[6px] border border-hair text-[11.5px]">
          <span className="text-ink-4">Stage</span>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by stage"
            className="appearance-none bg-transparent pr-3.5 text-[11.5px] text-ink-2 outline-none cursor-pointer"
          >
            <option value="All" className="bg-panel text-ink">All</option>
            {STATUSES.map((st) => (
              <option key={st} value={st} className="bg-panel text-ink">{st}</option>
            ))}
          </select>
          <span aria-hidden className="pointer-events-none absolute right-1.5 text-[9px] text-ink-3">▾</span>
        </label>

        <span className="font-mono text-[10.5px] text-ink-4 shrink-0">{filtered.length} results</span>
      </div>

      {/* Table */}
      <div className="flex-1 min-h-0 overflow-auto">
        <table className="w-full min-w-[1024px] table-fixed text-[12px]">
          <colgroup>
            {COLUMNS.map((c, i) => (
              <col key={i} style={c.width ? { width: c.width } : undefined} />
            ))}
          </colgroup>

          <thead className="sticky top-0 z-10 bg-canvas">
            <tr className="text-[9.5px] font-medium uppercase tracking-[0.08em] text-ink-4">
              <th
                onClick={() => toggleSort('report_number')}
                className="group h-[34px] text-left font-medium px-2.5 first:pl-3 sm:first:pl-[18px] border-b border-hair cursor-pointer select-none hover:text-ink-2"
              >
                <span className="inline-flex items-center gap-1">
                  #
                  {renderSortIndicator('report_number')}
                </span>
              </th>
              <th
                onClick={() => toggleSort('company_name')}
                className="group h-[34px] text-left font-medium px-2.5 border-b border-hair cursor-pointer select-none hover:text-ink-2"
              >
                <span className="inline-flex items-center gap-1">
                  Company &amp; role
                  {renderSortIndicator('company_name')}
                </span>
              </th>
              <th className="h-[34px] text-left font-medium px-2.5 border-b border-hair">Location</th>
              <th className="h-[34px] text-left font-medium px-2.5 border-b border-hair">Tier</th>
              <th
                onClick={() => toggleSort('ctc_numeric')}
                className="group h-[34px] text-right font-medium px-2.5 border-b border-hair cursor-pointer select-none hover:text-ink-2"
              >
                <span className="inline-flex items-center justify-end gap-1">
                  Package
                  {renderSortIndicator('ctc_numeric')}
                </span>
              </th>
              <th className="h-[34px] text-left font-medium px-2.5 border-b border-hair">Eligibility</th>
              <th
                onClick={() => toggleSort('match_score')}
                className="group h-[34px] text-left font-medium px-2.5 border-b border-hair cursor-pointer select-none hover:text-ink-2"
              >
                <span className="inline-flex items-center gap-1">
                  Fit
                  {renderSortIndicator('match_score')}
                </span>
              </th>
              <th className="h-[34px] text-left font-medium px-2.5 border-b border-hair">Stage</th>
              <th className="h-[34px] text-left font-medium px-2.5 border-b border-hair">Deadline</th>
              <th className="h-[34px] border-b border-hair last:pr-3 sm:last:pr-[18px]" />
            </tr>
          </thead>

          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={10} className="h-[220px] text-center text-[11.5px] text-ink-4">
                  No drives match these filters.
                </td>
              </tr>
            ) : (
              filtered.map((p) => {
                const verdict = VERDICT_STYLE[p.eligibility_verdict] ?? {
    label: p.eligibility_verdict ? String(p.eligibility_verdict) : 'Unknown',
    className: 'text-ink-2',
    dot: 'bg-ink-3',
  };
                const dlState = deadlineState(p.deadline);
                const fit = Math.min(100, Math.max(0, p.match_score || 0));

                return (
                  <tr
                    key={p.id}
                    onClick={() => onSelect(p)}
                    className="group cursor-pointer border-b border-[#141417] hover:bg-[#0b0b0d]"
                  >
                    <td className="h-[46px] px-2.5 first:pl-3 sm:first:pl-[18px] font-mono text-[10.5px] text-ink-4">
                      #{String(p.report_number).padStart(3, '0')}
                    </td>

                    <td className="h-[46px] px-2.5 overflow-hidden">
                      <div className="text-[12.5px] font-medium text-ink truncate">{p.company_name}</div>
                      <div className="text-[10.5px] text-ink-3 truncate mt-px">
                        {p.role}
                        {p.job_type && <span className="text-ink-4"> · {p.job_type}</span>}
                      </div>
                    </td>

                    <td className="h-[46px] px-2.5 text-[11px] text-ink-3 truncate">
                      {p.location || '—'}
                    </td>

                    <td className="h-[46px] px-2.5">
                      <span className="text-[9px] uppercase tracking-[0.1em] text-ink-3">
                        {p.tier || 'Core'}
                      </span>
                    </td>

                    <td className="h-[46px] px-2.5 text-right">
                      <div className="font-mono text-[12px] font-medium text-[#e8e8e8] truncate">
                        {p.ctc || 'TBA'}
                      </div>
                      <div className="font-mono text-[10px] text-[#57575e] truncate">
                        {p.stipend || '—'}
                      </div>
                    </td>

                    <td className="h-[46px] px-2.5">
                      <span className={`inline-flex items-center gap-1.5 text-[10.5px] ${verdict.className}`}>
                        <span className={`w-1 h-1 rounded-full ${verdict.dot}`} />
                        {verdict.label}
                      </span>
                    </td>

                    <td className="h-[46px] px-2.5">
                      <div className="flex items-center gap-1.5">
                        <span className="flex-1 h-[3px] bg-[#26262a] rounded-full overflow-hidden">
                          <span className="block h-[3px] bg-[#c9c9c9] rounded-full" style={{ width: `${fit}%` }} />
                        </span>
                        <span className="w-6 text-right font-mono text-[10px] text-ink-2">{fit}%</span>
                      </div>
                    </td>

                    <td className="h-[46px] px-2.5" onClick={(e) => e.stopPropagation()}>
                      <div className="relative inline-flex">
                        <select
                          value={p.status}
                          onChange={(e) => onStatusChange(p.id, e.target.value as PlacementStatus)}
                          aria-label={`Stage for ${p.company_name}`}
                          className="appearance-none h-[23px] pl-2 pr-5 rounded-control border border-hair bg-transparent text-[11px] text-ink-2 outline-none cursor-pointer transition-colors hover:border-hair-strong hover:text-white"
                        >
                          {STATUSES.map((st) => (
                            <option key={st} value={st} className="bg-panel text-ink">{st}</option>
                          ))}
                        </select>
                        <span aria-hidden className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[9px] text-ink-3">▾</span>
                      </div>
                    </td>

                    <td className="h-[46px] px-2.5">
                      {p.deadline ? (
                        <span className={`inline-flex items-center gap-1 whitespace-nowrap font-mono text-[10.5px] ${deadlineClass[dlState]}`}>
                          <Clock className="w-2.5 h-2.5" />
                          {p.deadline}
                        </span>
                      ) : (
                        <span className="text-[10.5px] text-ink-4">—</span>
                      )}
                    </td>

                    <td
                      className="h-[46px] px-2.5 last:pr-3 sm:last:pr-[18px]"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex items-center justify-end gap-1 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100">
                        <button
                          onClick={() => onSelect(p)}
                          title="View evaluation details"
                          aria-label={`View details for ${p.company_name}`}
                          className="grid place-items-center h-[22px] w-[22px] rounded-control text-ink-3 hover:text-white hover:bg-[#17171a]"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        {p.apply_url && (
                          <a
                            href={p.apply_url}
                            target="_blank"
                            rel="noreferrer"
                            title="Open application portal"
                            aria-label={`Open application portal for ${p.company_name}`}
                            className="grid place-items-center h-[22px] w-[22px] rounded-control text-ink-3 hover:text-white hover:bg-[#17171a]"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>

        <div className="h-11 flex items-center px-3 sm:px-[18px] text-[10.5px] text-[#3f3f46] border-b border-[#141417]">
          End of index · {filtered.length} {filtered.length === 1 ? 'record' : 'records'} · append-only ledger at data/status-log.tsv
        </div>
      </div>
    </div>
  );
};
