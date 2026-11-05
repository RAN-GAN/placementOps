import React, { useState } from 'react';
import { Placement, PlacementStatus } from '../types';
import { 
  Building2, 
  ExternalLink, 
  Eye, 
  ArrowUpDown, 
  CheckCircle2, 
  AlertTriangle, 
  XCircle,
  Search
} from 'lucide-react';

interface TableViewProps {
  placements: Placement[];
  onSelect: (p: Placement) => void;
  onStatusChange: (id: number, status: PlacementStatus) => void;
}

export const TableView: React.FC<TableViewProps> = ({ placements, onSelect, onStatusChange }) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [sortBy, setSortBy] = useState<'report_number' | 'ctc_numeric' | 'match_score'>('report_number');
  const [sortAsc, setSortAsc] = useState(false);

  const statuses: PlacementStatus[] = [
    'Discovered',
    'Applied',
    'OA Scheduled',
    'Interview',
    'Offer',
    'Rejected'
  ];

  const filtered = placements
    .filter((p) => {
      const matchSearch =
        p.company_name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        p.role.toLowerCase().includes(searchTerm.toLowerCase()) ||
        p.ctc.toLowerCase().includes(searchTerm.toLowerCase());

      const matchStatus = statusFilter === 'All' ? true : p.status === statusFilter;
      return matchSearch && matchStatus;
    })
    .sort((a, b) => {
      let valA = a[sortBy] || 0;
      let valB = b[sortBy] || 0;
      if (typeof valA === 'number' && typeof valB === 'number') {
        return sortAsc ? valA - valB : valB - valA;
      }
      return 0;
    });

  const toggleSort = (field: 'report_number' | 'ctc_numeric' | 'match_score') => {
    if (sortBy === field) {
      setSortAsc(!sortAsc);
    } else {
      setSortBy(field);
      setSortAsc(false);
    }
  };

  return (
    <div className="bg-catppuccin-mantle border border-catppuccin-surface0 rounded-xl p-4 shadow-sm">
      {/* Table Controls */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4 mb-4 pb-4 border-b border-catppuccin-surface0">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-catppuccin-overlay0" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search company, role, or CTC..."
            className="w-full pl-9 pr-3 py-1.5 bg-catppuccin-base border border-catppuccin-surface1 focus:border-catppuccin-mauve rounded-lg text-sm text-catppuccin-text placeholder:text-catppuccin-overlay0 outline-none"
          />
        </div>

        <div className="flex items-center gap-2 overflow-x-auto w-full sm:w-auto pb-1 sm:pb-0">
          {['All', ...statuses].map((st) => (
            <button
              key={st}
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                statusFilter === st
                  ? 'bg-catppuccin-mauve text-catppuccin-base'
                  : 'bg-catppuccin-surface0 hover:bg-catppuccin-surface1 text-catppuccin-subtext'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {/* Table Element */}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-catppuccin-base text-catppuccin-subtext uppercase text-[11px] font-semibold border-b border-catppuccin-surface0">
            <tr>
              <th
                onClick={() => toggleSort('report_number')}
                className="py-3 px-3 cursor-pointer hover:text-catppuccin-mauve select-none"
              >
                <div className="flex items-center gap-1">
                  <span>#</span>
                  <ArrowUpDown className="w-3 h-3" />
                </div>
              </th>
              <th className="py-3 px-3">Company & Role</th>
              <th className="py-3 px-3">Tier</th>
              <th
                onClick={() => toggleSort('ctc_numeric')}
                className="py-3 px-3 cursor-pointer hover:text-catppuccin-mauve select-none"
              >
                <div className="flex items-center gap-1">
                  <span>CTC</span>
                  <ArrowUpDown className="w-3 h-3" />
                </div>
              </th>
              <th className="py-3 px-3">Eligibility</th>
              <th
                onClick={() => toggleSort('match_score')}
                className="py-3 px-3 cursor-pointer hover:text-catppuccin-mauve select-none"
              >
                <div className="flex items-center gap-1">
                  <span>Fit %</span>
                  <ArrowUpDown className="w-3 h-3" />
                </div>
              </th>
              <th className="py-3 px-3">Status</th>
              <th className="py-3 px-3">Deadline</th>
              <th className="py-3 px-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-catppuccin-surface0">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={9} className="text-center py-8 text-catppuccin-overlay0 text-sm">
                  No placement notices match your criteria.
                </td>
              </tr>
            ) : (
              filtered.map((p) => (
                <tr
                  key={p.id}
                  onClick={() => onSelect(p)}
                  className="hover:bg-catppuccin-surface0/60 transition-colors cursor-pointer group"
                >
                  <td className="py-3.5 px-3 font-mono text-xs text-catppuccin-overlay0">
                    #{String(p.report_number).padStart(3, '0')}
                  </td>
                  <td className="py-3.5 px-3">
                    <div className="flex items-center gap-2">
                      <Building2 className="w-4 h-4 text-catppuccin-mauve" />
                      <div>
                        <div className="font-semibold text-catppuccin-text group-hover:text-catppuccin-mauve">
                          {p.company_name}
                        </div>
                        <div className="text-xs text-catppuccin-subtext">{p.role}</div>
                      </div>
                    </div>
                  </td>
                  <td className="py-3.5 px-3">
                    <span className="text-xs px-2 py-0.5 rounded bg-catppuccin-surface0 text-catppuccin-text border border-catppuccin-surface1">
                      {p.tier || 'Dream'}
                    </span>
                  </td>
                  <td className="py-3.5 px-3 font-semibold text-catppuccin-green">
                    {p.ctc || '-'}
                  </td>
                  <td className="py-3.5 px-3">
                    {p.eligibility_verdict === 'ELIGIBLE' && (
                      <span className="inline-flex items-center gap-1 text-xs text-catppuccin-green font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5" /> Eligible
                      </span>
                    )}
                    {p.eligibility_verdict === 'BORDERLINE' && (
                      <span className="inline-flex items-center gap-1 text-xs text-catppuccin-yellow font-medium">
                        <AlertTriangle className="w-3.5 h-3.5" /> Borderline
                      </span>
                    )}
                    {p.eligibility_verdict === 'INELIGIBLE' && (
                      <span className="inline-flex items-center gap-1 text-xs text-catppuccin-red font-medium">
                        <XCircle className="w-3.5 h-3.5" /> Ineligible
                      </span>
                    )}
                  </td>
                  <td className="py-3.5 px-3">
                    <div className="flex items-center gap-2">
                      <div className="w-16 bg-catppuccin-surface0 h-2 rounded-full overflow-hidden">
                        <div
                          className="bg-catppuccin-green h-full rounded-full"
                          style={{ width: `${p.match_score}%` }}
                        />
                      </div>
                      <span className="text-xs font-mono font-medium text-catppuccin-text">
                        {p.match_score}%
                      </span>
                    </div>
                  </td>
                  <td className="py-3.5 px-3" onClick={(e) => e.stopPropagation()}>
                    <select
                      value={p.status}
                      onChange={(e) => onStatusChange(p.id, e.target.value as PlacementStatus)}
                      className="bg-catppuccin-base text-xs border border-catppuccin-surface1 rounded px-2 py-1 text-catppuccin-text focus:border-catppuccin-mauve outline-none"
                    >
                      {statuses.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-3.5 px-3 text-xs text-catppuccin-peach whitespace-nowrap">
                    {p.deadline || '-'}
                  </td>
                  <td className="py-3.5 px-3 text-right" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-end gap-2">
                      {p.apply_url && (
                        <a
                          href={p.apply_url}
                          target="_blank"
                          rel="noreferrer"
                          className="p-1.5 rounded hover:bg-catppuccin-surface1 text-catppuccin-sky hover:text-catppuccin-blue"
                          title="Open Application Link"
                        >
                          <ExternalLink className="w-4 h-4" />
                        </a>
                      )}
                      <button
                        onClick={() => onSelect(p)}
                        className="p-1.5 rounded hover:bg-catppuccin-surface1 text-catppuccin-mauve"
                        title="View Full Evaluation"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
