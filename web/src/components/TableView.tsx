import React, { useMemo, useState } from 'react';
import { Placement, PlacementStatus } from '../types';
import { Filters, formatRelativeDeadline } from '../lib/useFilters';
import { Button, EmptyState, rowMotionClass, Select, STAGE_LABELS, TableSkeleton, useAnimatedRows, VerdictBadge } from '../ui';
import {
  Archive, ArchiveRestore, ExternalLink, Eye, ArrowUpDown, ArrowUp, ArrowDown, X, Trash2, Search, Download,
} from 'lucide-react';

interface Props {
  placements: Placement[];
  allCount: number;
  isLoading?: boolean;
  filters: Filters;
  onFiltersChange: (patch: Partial<Filters>) => void;
  onSelect: (p: Placement) => void;
  onStatusChange: (id: number, status: PlacementStatus) => void;
  onArchive?: (id: number, archived: boolean) => void;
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

function parseDate(s?: string) {
  if (!s) return null;
  const d = new Date(s.trim().replace(' ', 'T'));
  return isNaN(d.getTime()) ? null : d;
}

export const TableView: React.FC<Props> = ({
  placements,
  allCount,
  isLoading,
  filters,
  onFiltersChange,
  onSelect,
  onStatusChange,
  onArchive,
  onDelete,
}) => {
  const [sortBy, setSortBy] = useState<SortField>('report_number');
  const [sortAsc, setSortAsc] = useState(false);
  const [compact, setCompact] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());

  const archivedCount = useMemo(
    () => placements.filter((p) => Boolean(p.archived)).length,
    [placements],
  );

  const rows = useMemo(() => {
    const list = placements.filter((p) => Boolean(p.archived) === showArchived);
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
  }, [placements, showArchived, sortBy, sortAsc]);

  if (isLoading && allCount === 0) {
    return <TableSkeleton />;
  }

  const toggleSort = (field: SortField) => {
    if (sortBy === field) setSortAsc(!sortAsc);
    else {
      setSortBy(field);
      setSortAsc(field === 'company_name' || field === 'deadline');
    }
  };

  const SortIcon = ({ field }: { field: SortField }) => {
    if (sortBy !== field) return <ArrowUpDown className="w-3 h-3 text-ink-4" />;
    return sortAsc ? <ArrowUp className="w-3 h-3 text-ink" /> : <ArrowDown className="w-3 h-3 text-ink" />;
  };

  const ariaSort = (field: SortField): React.AriaAttributes['aria-sort'] => {
    if (sortBy !== field) return 'none';
    return sortAsc ? 'ascending' : 'descending';
  };

  const exportCsv = (subset?: Placement[]) => {
    const target = subset && subset.length > 0 ? subset : rows;
    const header = ['Report', 'Company', 'Role', 'Status', 'Verdict', 'CTC', 'Location', 'Deadline', 'Fit', 'URL'];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = target.map((p) =>
      [p.report_number, p.company_name, p.role, p.status, p.eligibility_verdict, p.ctc, p.location, p.deadline, p.match_score, p.apply_url]
        .map(esc)
        .join(','),
    );
    const blob = new Blob([[header.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'placements.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const allSelected = rows.length > 0 && rows.every((r) => selectedIds.has(r.id));
  const toggleAll = () => {
    if (allSelected) setSelectedIds(new Set());
    else setSelectedIds(new Set(rows.map((r) => r.id)));
  };
  const toggleRow = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectedRows = rows.filter((r) => selectedIds.has(r.id));
  const hasActiveFilters = filters.verdict !== 'ALL' || filters.status !== 'ALL' || Boolean(filters.q);
  const rowH = compact ? 'h-10' : 'h-[52px]';
  const resetKey = `${filters.verdict}|${filters.status}|${filters.q}|${showArchived}|${sortBy}|${sortAsc}`;
  const animatedRows = useAnimatedRows(rows, (p) => p._uiKey ?? p.id, {
    isLoading,
    resetKey,
  });

  return (
    <div className="flex-1 min-h-0 flex flex-col w-full">
      {/* Toolbar */}
      <div className="flex-none flex flex-wrap items-center gap-2 px-3 sm:px-5 py-2 border-b border-hair bg-canvas">
        <div className="relative w-full sm:w-[220px] shrink-0">
          <Search className="w-3.5 h-3.5 text-ink-4 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            id="global-search"
            type="text"
            value={filters.q}
            onChange={(e) => onFiltersChange({ q: e.target.value })}
            placeholder="Filter drives… (/)"
            aria-label="Filter company or role"
            className="w-full h-8 pl-8 pr-7 bg-panel border border-hair rounded-control text-[12px] text-ink placeholder:text-ink-4 outline-none transition-colors focus:border-hair-strong focus:bg-card"
          />
          {filters.q && (
            <button
              type="button"
              onClick={() => onFiltersChange({ q: '' })}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-4 hover:text-ink"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <Select
          size="md"
          prefixLabel="Verdict"
          value={filters.verdict}
          onChange={(e) => onFiltersChange({ verdict: e.target.value })}
          aria-label="Filter by verdict"
        >
          <option value="ALL" className="bg-panel text-ink">All</option>
          <option value="ELIGIBLE" className="bg-panel text-ink">Eligible</option>
          <option value="BORDERLINE" className="bg-panel text-ink">Borderline</option>
          <option value="INELIGIBLE" className="bg-panel text-ink">Ineligible</option>
        </Select>

        <Select
          size="md"
          prefixLabel="Stage"
          value={filters.status}
          onChange={(e) => onFiltersChange({ status: e.target.value })}
          aria-label="Filter by stage"
        >
          {STATUSES.map((s) => (
            <option key={s.value} value={s.value} className="bg-panel text-ink">{s.label}</option>
          ))}
        </Select>

        <button
          type="button"
          onClick={() => {
            setShowArchived((v) => !v);
            setSelectedIds(new Set());
          }}
          aria-pressed={showArchived}
          title={showArchived ? 'Show active drives' : 'Show archived drives'}
          className={`h-8 shrink-0 inline-flex items-center gap-1.5 px-2.5 rounded-control border text-[12px] transition-colors ${
            showArchived
              ? 'bg-elevated border-hair-strong text-ink font-medium'
              : 'border-hair bg-panel text-ink-3 hover:bg-card-hover hover:text-ink'
          }`}
        >
          <Archive className="w-3.5 h-3.5" />
          <span>Archived</span>
          <span className={`font-mono text-[10.5px] ${showArchived ? 'text-ink-2' : 'text-ink-4'}`}>
            {archivedCount}
          </span>
        </button>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={() => onFiltersChange({ verdict: 'ALL', status: 'ALL', q: '' })}
            className="h-8 px-2 text-[12px] text-ink-3 hover:text-ink inline-flex items-center gap-1 transition-colors"
          >
            <X className="w-3 h-3" /> Clear
          </button>
        )}

        <div className="flex-1" />

        <div className="hidden md:inline-flex items-center rounded-control border border-hair bg-panel p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setCompact(false)}
            className={`px-2 py-1 rounded-[4px] transition-colors ${!compact ? 'bg-elevated text-ink font-medium' : 'text-ink-3 hover:text-ink'}`}
          >
            Default
          </button>
          <button
            type="button"
            onClick={() => setCompact(true)}
            className={`px-2 py-1 rounded-[4px] transition-colors ${compact ? 'bg-elevated text-ink font-medium' : 'text-ink-3 hover:text-ink'}`}
          >
            Compact
          </button>
        </div>

        <span className="font-mono text-[11px] text-ink-3">
          {rows.length} of {allCount}
        </span>

        <Button variant="secondary" size="md" onClick={() => exportCsv()}>
          <Download className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Export CSV</span>
        </Button>
      </div>

      {/* Bulk Action Bar */}
      {selectedIds.size > 0 && (
        <div className="flex-none flex flex-wrap items-center gap-2.5 px-4 py-2 border-b border-hair-strong bg-panel text-[12px] anim-fade">
          <span className="font-medium text-ink">{selectedIds.size} selected</span>
          <Select
            size="sm"
            value=""
            aria-label="Move selected drives to stage"
            onChange={(e) => {
              const target = e.target.value as PlacementStatus;
              if (!target) return;
              selectedRows.forEach((r) => onStatusChange(r.id, target));
              setSelectedIds(new Set());
            }}
          >
            <option value="" className="bg-panel text-ink">Move stage…</option>
            {STATUSES.filter((s) => s.value !== 'ALL').map((s) => (
              <option key={s.value} value={s.value} className="bg-panel text-ink">{s.label}</option>
            ))}
          </Select>
          <Button variant="secondary" size="sm" onClick={() => exportCsv(selectedRows)}>
            Export selected
          </Button>
          {onArchive && showArchived && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                selectedRows.forEach((r) => onArchive(r.id, false));
                setSelectedIds(new Set());
              }}
            >
              <ArchiveRestore className="w-3.5 h-3.5" />
              Unarchive
            </Button>
          )}
          {onArchive && !showArchived && selectedRows.some((r) => r.status === 'Rejected') && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                selectedRows
                  .filter((r) => r.status === 'Rejected')
                  .forEach((r) => onArchive(r.id, true));
                setSelectedIds(new Set());
              }}
            >
              <Archive className="w-3.5 h-3.5" />
              Archive closed
            </Button>
          )}
          <button
            type="button"
            onClick={() => setSelectedIds(new Set())}
            className="ml-auto text-[11.5px] text-ink-3 hover:text-ink"
          >
            Clear selection
          </button>
        </div>
      )}

      {/* Desktop Table */}
      <div className="hidden md:block flex-1 min-h-0 overflow-auto">
        {rows.length === 0 ? (
          showArchived && !hasActiveFilters ? (
            <EmptyState
              title="No archived drives"
              description="Closed placement cards you archive from the Pipeline or table appear here."
              actions={
                <Button variant="secondary" size="sm" onClick={() => setShowArchived(false)}>
                  View active drives
                </Button>
              }
            />
          ) : (
            <EmptyState
              title="No drives match your filters"
              description="Adjust the search query, verdict, or stage filter to view matching placement drives."
              actions={
                hasActiveFilters ? (
                  <Button variant="secondary" size="sm" onClick={() => onFiltersChange({ verdict: 'ALL', status: 'ALL', q: '' })}>
                    Reset filters
                  </Button>
                ) : undefined
              }
            />
          )
        ) : (
          <table className="w-full min-w-[960px] text-[12px] border-collapse">
            <thead className="sticky top-0 z-sticky bg-panel">
              <tr className="text-[10.5px] uppercase tracking-[0.07em] text-ink-3 border-b border-hair">
                <th className="h-9 pl-4 pr-2 w-9 text-left">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleAll}
                    aria-label="Select all drives"
                    className="rounded border-hair-strong bg-card accent-ink cursor-pointer"
                  />
                </th>
                <th aria-sort={ariaSort('report_number')} className="h-9 text-left font-medium px-2 w-[58px]">
                  <button type="button" onClick={() => toggleSort('report_number')} className="inline-flex items-center gap-1 hover:text-ink">
                    # <SortIcon field="report_number" />
                  </button>
                </th>
                <th aria-sort={ariaSort('company_name')} className="h-9 text-left font-medium px-3">
                  <button type="button" onClick={() => toggleSort('company_name')} className="inline-flex items-center gap-1 hover:text-ink">
                    Company &amp; role <SortIcon field="company_name" />
                  </button>
                </th>
                <th className="h-9 text-left font-medium px-3">Location</th>
                <th aria-sort={ariaSort('ctc_numeric')} className="h-9 text-right font-medium px-3">
                  <button type="button" onClick={() => toggleSort('ctc_numeric')} className="inline-flex items-center gap-1 hover:text-ink ml-auto">
                    Package <SortIcon field="ctc_numeric" />
                  </button>
                </th>
                <th className="h-9 text-left font-medium px-3">Eligibility</th>
                <th aria-sort={ariaSort('match_score')} className="h-9 text-left font-medium px-3 w-[120px]">
                  <button type="button" onClick={() => toggleSort('match_score')} className="inline-flex items-center gap-1 hover:text-ink">
                    Fit <SortIcon field="match_score" />
                  </button>
                </th>
                <th className="h-9 text-left font-medium px-3">Stage</th>
                <th aria-sort={ariaSort('deadline')} className="h-9 text-left font-medium px-3">
                  <button type="button" onClick={() => toggleSort('deadline')} className="inline-flex items-center gap-1 hover:text-ink">
                    Deadline <SortIcon field="deadline" />
                  </button>
                </th>
                <th aria-sort={ariaSort('updated_at')} className="h-9 text-left font-medium px-3">
                  <button type="button" onClick={() => toggleSort('updated_at')} className="inline-flex items-center gap-1 hover:text-ink">
                    Updated <SortIcon field="updated_at" />
                  </button>
                </th>
                <th className="h-9 w-[104px] pr-3" />
              </tr>
            </thead>
            <tbody>
              {animatedRows.map(({ item: p, key: rowKey, motion }) => {
                const rel = formatRelativeDeadline(p.deadline);
                const showDeadline = rel.state !== 'none';
                const deadlineTone =
                  rel.state === 'past' && p.status === 'Discovered'
                    ? 'text-bad'
                    : rel.state === 'urgent'
                      ? 'text-warn'
                      : rel.state === 'soon'
                        ? 'text-info'
                        : 'text-ink-3';
                const fit = Math.min(100, Math.max(0, p.match_score || 0));
                const checked = selectedIds.has(p.id);

                return (
                  <tr
                    key={rowKey}
                    onClick={() => onSelect(p)}
                    className={`group cursor-pointer border-b border-hair transition-colors duration-[120ms] ${rowMotionClass(motion)} ${
                      checked ? 'bg-card/80' : 'hover:bg-panel'
                    }`}
                  >
                    <td className={`${rowH} pl-4 pr-2`} onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleRow(p.id)}
                        aria-label={`Select ${p.company_name}`}
                        className="rounded border-hair-strong bg-card accent-ink cursor-pointer"
                      />
                    </td>
                    <td className={`${rowH} px-2 font-mono text-[11px] text-ink-3`}>
                      #{String(p.report_number).padStart(3, '0')}
                    </td>
                    <td className={`${rowH} px-3 min-w-0 max-w-[260px]`}>
                      <div className="text-[13px] font-medium text-ink truncate">{p.company_name}</div>
                      {!compact && (
                        <div className="text-[11.5px] text-ink-3 truncate mt-0.5">
                          {p.role}
                          {p.job_type ? <span className="text-ink-4"> · {p.job_type}</span> : null}
                        </div>
                      )}
                    </td>
                    <td className={`${rowH} px-3 text-[12px] text-ink-3 truncate max-w-[140px]`}>
                      {p.location || '—'}
                    </td>
                    <td className={`${rowH} px-3 text-right`}>
                      <div className="font-mono text-[12px] font-medium text-ink">{p.ctc || 'TBA'}</div>
                      {!compact && p.stipend && (
                        <div className="font-mono text-[10.5px] text-ink-3">{p.stipend}</div>
                      )}
                    </td>
                    <td className={`${rowH} px-3`}>
                      <VerdictBadge verdict={p.eligibility_verdict} />
                      {p.needs_reverify && (
                        <div className="mt-0.5 text-[10.5px] text-warn">Re-verify needed</div>
                      )}
                    </td>
                    <td className={`${rowH} px-3`}>
                      <div className="flex items-center gap-2">
                        <span className="flex-1 h-[3px] bg-elevated rounded-full overflow-hidden min-w-[48px]">
                          <span
                            className={`block h-[3px] w-full origin-left rounded-full ${fit >= 75 ? 'bg-ok' : 'bg-ink-2'}`}
                            style={{ transform: `scaleX(${fit / 100})` }}
                          />
                        </span>
                        <span className="w-8 text-right font-mono text-[11px] text-ink-2">{fit}%</span>
                      </div>
                    </td>
                    <td className={`${rowH} px-3`} onClick={(e) => e.stopPropagation()}>
                      <Select
                        size="sm"
                        value={p.status}
                        onChange={(e) => onStatusChange(p.id, e.target.value as PlacementStatus)}
                        aria-label={`Stage for ${p.company_name}`}
                      >
                        {STATUSES.filter((s) => s.value !== 'ALL').map((s) => (
                          <option key={s.value} value={s.value} className="bg-panel text-ink">
                            {s.label}
                          </option>
                        ))}
                      </Select>
                    </td>
                    <td className={`${rowH} px-3`}>
                      {showDeadline ? (
                        <>
                          <div className={`text-[12px] font-mono ${deadlineTone}`} title={p.deadline}>
                            {rel.label}
                          </div>
                          {!compact && (
                            <div className="text-[10.5px] font-mono text-ink-4 mt-0.5 truncate max-w-[120px]">
                              {p.deadline}
                            </div>
                          )}
                        </>
                      ) : (
                        <span className="text-[11.5px] text-ink-4">—</span>
                      )}
                    </td>
                    <td className={`${rowH} px-3 text-[11px] text-ink-3 font-mono`}>
                      {p.updated_at?.slice(0, 10) || '—'}
                    </td>
                    <td className={`${rowH} pr-3 pl-1`} onClick={(e) => e.stopPropagation()}>
                      <div className={`flex items-center justify-end gap-0.5 transition-opacity ${
                        showArchived ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
                      }`}>
                        {p.apply_url && (
                          <a
                            href={p.apply_url}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={`Open application for ${p.company_name}`}
                            className="grid place-items-center h-7 w-7 rounded-control text-ink-3 hover:text-ink hover:bg-card-hover"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        )}
                        {onArchive && (p.archived || p.status === 'Rejected') && (
                          <button
                            type="button"
                            onClick={() => onArchive(p.id, !p.archived)}
                            title={p.archived ? `Unarchive ${p.company_name}` : `Archive ${p.company_name}`}
                            aria-label={p.archived ? `Unarchive ${p.company_name}` : `Archive ${p.company_name}`}
                            className="btn-interactive grid place-items-center h-7 w-7 rounded-control text-ink-3 hover:text-ink hover:bg-card-hover"
                          >
                            {p.archived ? (
                              <ArchiveRestore className="w-3.5 h-3.5" />
                            ) : (
                              <Archive className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onSelect(p)}
                          aria-label={`Open ${p.company_name}`}
                          className="btn-interactive grid place-items-center h-7 w-7 rounded-control text-ink-3 hover:text-ink hover:bg-card-hover"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDelete(p.id)}
                          aria-label={`Delete ${p.company_name}`}
                          className="btn-interactive grid place-items-center h-7 w-7 rounded-control text-ink-3 hover:text-bad hover:bg-bad-bg"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Mobile Card List (zero horizontal scroll) */}
      <div className="md:hidden flex-1 min-h-0 overflow-y-auto divide-y divide-hair">
        {rows.length === 0 ? (
          <EmptyState
            title="No drives match your filters"
            description="Try clearing your search or changing the verdict/stage filter."
          />
        ) : (
          animatedRows.map(({ item: p, key: rowKey, motion }) => {
            const rel = formatRelativeDeadline(p.deadline);
            return (
              <div
                key={rowKey}
                onClick={() => onSelect(p)}
                className={`p-3.5 space-y-2 hover:bg-panel active:bg-card transition-colors duration-[120ms] cursor-pointer ${rowMotionClass(motion)}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[13.5px] font-semibold text-ink truncate">{p.company_name}</span>
                      <span className="font-mono text-[10.5px] text-ink-4 shrink-0">
                        #{String(p.report_number).padStart(3, '0')}
                      </span>
                    </div>
                    <div className="text-[12px] text-ink-2 truncate mt-0.5">{p.role}</div>
                  </div>
                  <div className="font-mono text-[12px] font-medium text-ink shrink-0">
                    {p.ctc || 'TBA'}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <div className="flex items-center gap-2.5">
                    <VerdictBadge verdict={p.eligibility_verdict} />
                    {rel.state !== 'none' && (
                      <span
                        className={`font-mono text-[11px] ${
                          rel.state === 'urgent' ? 'text-warn' : rel.state === 'past' ? 'text-bad' : 'text-ink-3'
                        }`}
                      >
                        {rel.label}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                    {onArchive && (p.archived || p.status === 'Rejected') && (
                      <button
                        type="button"
                        onClick={() => onArchive(p.id, !p.archived)}
                        title={p.archived ? `Unarchive ${p.company_name}` : `Archive ${p.company_name}`}
                        aria-label={p.archived ? `Unarchive ${p.company_name}` : `Archive ${p.company_name}`}
                        className="btn-interactive inline-flex items-center gap-1 h-7 px-2 rounded-control border border-hair bg-panel text-[11px] text-ink-3 hover:text-ink hover:border-hair-strong"
                      >
                        {p.archived ? (
                          <>
                            <ArchiveRestore className="w-3 h-3" />
                            <span>Restore</span>
                          </>
                        ) : (
                          <>
                            <Archive className="w-3 h-3" />
                            <span>Archive</span>
                          </>
                        )}
                      </button>
                    )}
                    <Select
                      size="sm"
                      value={p.status}
                      onChange={(e) => onStatusChange(p.id, e.target.value as PlacementStatus)}
                      aria-label={`Stage for ${p.company_name}`}
                    >
                      {STATUSES.filter((s) => s.value !== 'ALL').map((s) => (
                        <option key={s.value} value={s.value} className="bg-panel text-ink">
                          {STAGE_LABELS[s.value as PlacementStatus] || s.label}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
