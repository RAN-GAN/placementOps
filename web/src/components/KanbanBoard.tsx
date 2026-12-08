import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Placement, PlacementStatus, EligibilityVerdict } from '../types';
import { Filters, formatRelativeDeadline } from '../lib/useFilters';
import { ADVANCE_LABEL } from '../lib/format';
import { ExternalLink, ArrowRight, ArrowUpDown, Search, X } from 'lucide-react';

interface Props {
  placements: Placement[];        // already filtered by shared filters
  allPlacements?: Placement[];    // for counts
  filters: Filters;
  onFiltersChange: (patch: Partial<Filters>) => void;
  onSelect: (p: Placement) => void;
  onStatusChange: (id: number, status: PlacementStatus) => void;
}

const COLUMNS: { status: PlacementStatus; title: string }[] = [
  { status: 'Discovered', title: 'Discovered' },
  { status: 'Applied', title: 'Applied' },
  { status: 'OA Scheduled', title: 'Assessment' },
  { status: 'Interview', title: 'Interview' },
  { status: 'Offer', title: 'Offer' },
  { status: 'Rejected', title: 'Closed' },
];

const STAGE_TITLE: Record<PlacementStatus, string> = Object.fromEntries(
  COLUMNS.map((c) => [c.status, c.title]),
) as Record<PlacementStatus, string>;

const VERDICT: Record<EligibilityVerdict, { label: string; dot: string; text: string }> = {
  ELIGIBLE: { label: 'Eligible', dot: 'bg-ok', text: 'text-ok' },
  BORDERLINE: { label: 'Borderline', dot: 'bg-warn', text: 'text-warn' },
  INELIGIBLE: { label: 'Ineligible', dot: 'bg-bad', text: 'text-bad' },
};

const VERDICT_FILTERS = [
  { id: 'ALL', label: 'All' },
  { id: 'ELIGIBLE', label: 'Eligible' },
  { id: 'BORDERLINE', label: 'Borderline' },
  { id: 'INELIGIBLE', label: 'Ineligible' },
] as const;

export const KanbanBoard: React.FC<Props> = ({ placements, allPlacements, filters, onFiltersChange, onSelect, onStatusChange }) => {
  const [draggedId, setDraggedId] = useState<number | null>(null);
  const [dragOverCol, setDragOverCol] = useState<PlacementStatus | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const boardRef = useRef<HTMLDivElement>(null);
  const didInitScroll = useRef(false);

  const source = allPlacements || placements;
  const counts = useMemo(() => ({
    ALL: source.length,
    ELIGIBLE: source.filter((p) => p.eligibility_verdict === 'ELIGIBLE').length,
    BORDERLINE: source.filter((p) => p.eligibility_verdict === 'BORDERLINE').length,
    INELIGIBLE: source.filter((p) => p.eligibility_verdict === 'INELIGIBLE').length,
  }), [source]);

  useEffect(() => {
    if (didInitScroll.current || placements.length === 0) return;
    didInitScroll.current = true;
    if (!window.matchMedia('(max-width: 767px)').matches) return;
    const firstFilled = COLUMNS.findIndex((col) => placements.some((p) => p.status === col.status));
    const board = boardRef.current;
    if (firstFilled <= 0 || !board) return;
    const target = board.querySelectorAll('section')[firstFilled] as HTMLElement | undefined;
    if (target) board.scrollLeft = target.offsetLeft - 12;
  }, [placements]);

  const getNextStatus = (current: PlacementStatus): PlacementStatus | null => {
    switch (current) {
      case 'Discovered': return 'Applied';
      case 'Applied': return 'OA Scheduled';
      case 'OA Scheduled': return 'Interview';
      case 'Interview': return 'Offer';
      default: return null;
    }
  };
  const getPrevStatus = (current: PlacementStatus): PlacementStatus | null => {
    switch (current) {
      case 'Applied': return 'Discovered';
      case 'OA Scheduled': return 'Applied';
      case 'Interview': return 'OA Scheduled';
      case 'Offer': return 'Interview';
      case 'Rejected': return 'Interview';
      default: return null;
    }
  };

  const handleDrop = (e: React.DragEvent, targetStatus: PlacementStatus) => {
    e.preventDefault();
    const id = Number(e.dataTransfer.getData('text/plain'));
    if (id) onStatusChange(id, targetStatus);
    setDraggedId(null);
    setDragOverCol(null);
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col w-full">
      <div className="h-11 flex-none flex items-center gap-2 px-3 sm:px-4 border-b border-hair">
        <div className={`${searchOpen ? 'hidden sm:flex' : 'flex'} flex-1 md:flex-none min-w-0 items-center gap-1 overflow-x-auto no-scrollbar`}>
          {VERDICT_FILTERS.map((f) => {
            const active = filters.verdict === f.id;
            return (
              <button key={f.id} onClick={() => onFiltersChange({ verdict: f.id })}
                className={`h-7 shrink-0 inline-flex items-center gap-1.5 px-2.5 rounded-control border text-[12px] transition-colors ${active ? 'bg-[#141416] border-hair-strong text-white' : 'border-transparent text-ink-3 hover:bg-card-hover hover:text-ink-2'}`}>
                {f.id !== 'ALL' && <span className={`w-1.5 h-1.5 rounded-full ${VERDICT[f.id as EligibilityVerdict].dot}`} />}
                {f.label}
                <span className={`font-mono text-[10px] ${active ? 'text-ink-2' : 'text-ink-4'}`}>{counts[f.id as keyof typeof counts]}</span>
              </button>
            );
          })}
        </div>

        <div className="relative hidden sm:block w-[240px] shrink-0">
          <Search className="w-3.5 h-3.5 text-ink-4 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input type="text" value={filters.q} onChange={(e) => onFiltersChange({ q: e.target.value })}
            placeholder="Filter company or role" aria-label="Filter company or role"
            className="w-full h-8 pl-8 pr-2 bg-card border border-hair rounded-control text-[12px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong" />
        </div>

        <div className="hidden md:block flex-1" />

        {!searchOpen && (
          <button onClick={() => setSearchOpen(true)} aria-label="Search placements" className="sm:hidden ml-auto grid place-items-center h-8 w-8 shrink-0 rounded-control border border-hair text-ink-3">
            <Search className="w-3.5 h-3.5" />
          </button>
        )}
        {searchOpen && (
          <div className="sm:hidden flex items-center gap-2 w-full">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-ink-4 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input autoFocus type="text" value={filters.q} onChange={(e) => onFiltersChange({ q: e.target.value })}
                placeholder="Filter company or role" aria-label="Filter company or role"
                className="w-full h-8 pl-8 pr-2 bg-card border border-hair rounded-control text-[12px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong" />
            </div>
            <button onClick={() => { setSearchOpen(false); onFiltersChange({ q: '' }); }} aria-label="Close search" className="grid place-items-center h-8 w-8 shrink-0 rounded-control border border-hair text-ink-3">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <span className="hidden lg:inline shrink-0 font-mono text-[11px] text-ink-4">{placements.length} shown</span>

        <label className="hidden sm:flex relative items-center gap-1.5 h-8 pl-2.5 pr-2 rounded-control border border-hair text-[12px] text-ink-2 hover:bg-card-hover">
          <ArrowUpDown className="w-3 h-3 text-ink-3" />
          <select value={filters.sort} onChange={(e) => onFiltersChange({ sort: e.target.value as any })} aria-label="Sort placements"
            className="appearance-none bg-transparent pr-4 text-[12px] text-ink-2 outline-none cursor-pointer">
            <option value="recent" className="bg-panel text-ink">Recent first</option>
            <option value="deadline" className="bg-panel text-ink">Deadline</option>
            <option value="fit" className="bg-panel text-ink">Skill fit</option>
            <option value="package" className="bg-panel text-ink">Package</option>
            <option value="company" className="bg-panel text-ink">Company</option>
          </select>
          <span aria-hidden className="pointer-events-none absolute right-2 text-[10px] text-ink-3">▾</span>
        </label>
      </div>

      <div ref={boardRef} className="flex-1 min-h-0 overflow-x-auto overflow-y-hidden snap-x snap-mandatory scroll-pl-3 md:scroll-pl-0 md:snap-none bg-canvas">
        <div className="h-full min-h-full flex px-3 sm:px-4 gap-0 md:gap-0 min-w-full">
          {COLUMNS.map((col) => {
            const items = placements.filter((p) => p.status === col.status);
            const isOver = dragOverCol === col.status;
            return (
              <section key={col.status} aria-label={col.title}
                onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (dragOverCol !== col.status) setDragOverCol(col.status); }}
                onDragLeave={() => setDragOverCol(null)}
                onDrop={(e) => handleDrop(e, col.status)}
                className={`flex flex-col min-w-0 flex-none w-[calc(100vw-52px)] snap-start md:flex-1 md:basis-0 md:w-auto md:min-w-[180px] md:px-3 md:first:pl-0 md:last:pr-0 md:border-l md:border-hair md:first:border-l-0 ${isOver ? 'bg-[#08080a]' : ''}`}>
                <div className="h-10 flex-none flex items-center gap-2">
                  <h3 className="text-[11px] font-medium uppercase tracking-[0.07em] text-ink-2">{col.title}</h3>
                  <span className="font-mono text-[10px] text-ink-4">{items.length}</span>
                </div>
                <div className="flex-1 min-h-0 overflow-y-auto pb-3 space-y-2.5 pr-1 min-h-[120px]">
                  {isOver && <div className="h-px bg-ink-3 shrink-0" />}
                  {items.length === 0 && !isOver && (
                    <div className="h-full min-h-[140px] rounded-card border border-dashed border-[#1a1a1d] flex items-center justify-center text-[12px] text-ink-4">
                      No drives
                    </div>
                  )}
                  {items.map((p) => {
                    const next = getNextStatus(p.status);
                    const prev = getPrevStatus(p.status);
                    const verdict = VERDICT[p.eligibility_verdict] ?? { label: String(p.eligibility_verdict || 'Unknown'), dot: 'bg-ink-4', text: 'text-ink-3' };
                    const isCardDragging = draggedId === p.id;
                    const rel = formatRelativeDeadline(p.deadline);
                    const showDeadline = rel.state === 'urgent' || rel.state === 'soon' || rel.state === 'later';
                    const deadlineTone = rel.state === 'urgent' ? 'text-warn' : rel.state === 'soon' ? 'text-info' : 'text-ink-3';
                    const type = [p.tier, p.job_type].filter(Boolean).join(' · ');
                    const hasFooter = showDeadline || Boolean(p.apply_url) || Boolean(next);
                    return (
                      <div key={p.id} role="button" tabIndex={0} draggable
                        onDragStart={(e) => { e.dataTransfer.setData('text/plain', String(p.id)); e.dataTransfer.effectAllowed = 'move'; setDraggedId(p.id); }}
                        onDragEnd={() => { setDraggedId(null); setDragOverCol(null); }}
                        onClick={() => onSelect(p)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(p); }
                          if ((e.metaKey || e.ctrlKey) && e.key === 'ArrowRight' && next) { e.preventDefault(); onStatusChange(p.id, next); }
                          if ((e.metaKey || e.ctrlKey) && e.key === 'ArrowLeft' && prev) { e.preventDefault(); onStatusChange(p.id, prev); }
                        }}
                        className={`group rounded-card border border-hair bg-card px-3 py-2.5 cursor-pointer transition-colors hover:bg-card-hover hover:border-hair-strong focus-visible:outline-none ${isCardDragging ? 'opacity-40 border-dashed border-ink-3' : ''}`}>
                        <div className="flex items-center gap-2">
                          <h4 className="min-w-0 flex-1 truncate text-[13px] font-semibold leading-5 tracking-[-0.015em] text-ink">{p.company_name}</h4>
                          <span className="shrink-0 font-mono text-[10px] leading-none text-ink-4">#{String(p.report_number).padStart(3, '0')}</span>
                        </div>
                        <p className="mt-0.5 truncate text-[12px] leading-4 text-ink-2">{p.role}</p>

                        <div className="mt-2 flex items-center gap-1.5 min-w-0">
                          <span className="shrink-0 font-mono text-[12px] leading-4 text-ink">{p.ctc || 'TBA'}</span>
                          {p.location && (
                            <>
                              <span aria-hidden className="text-[11px] text-ink-4">·</span>
                              <span className="truncate text-[11px] leading-4 text-ink-3">{p.location}</span>
                            </>
                          )}
                        </div>

                        <div className="mt-1 flex items-center gap-1.5 min-w-0 text-[11px] leading-4">
                          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${verdict.dot}`} aria-hidden />
                          <span className={`shrink-0 ${p.eligibility_verdict === 'ELIGIBLE' ? 'text-ink-4' : verdict.text}`}>{verdict.label}</span>
                          {type && (
                            <>
                              <span aria-hidden className="text-ink-4">·</span>
                              <span className="truncate text-ink-4">{type}</span>
                            </>
                          )}
                        </div>
                        {p.needs_reverify && (
                          <div className="mt-1.5 inline-flex items-center gap-1 rounded border border-[#3b3015] bg-[#161208] px-1.5 py-0.5 text-[10px] text-warn">
                            Profile updated — re-verify
                          </div>
                        )}

                        {hasFooter && (
                          <div className="mt-2 flex items-center gap-2">
                            {showDeadline && (
                              <span className={`shrink-0 font-mono text-[11px] leading-4 ${deadlineTone}`} title={p.deadline}>{rel.label}</span>
                            )}
                            <div className="ml-auto flex shrink-0 items-center gap-0.5">
                              {p.apply_url && (
                                <a href={p.apply_url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}
                                  title={`Open application for ${p.company_name}`} aria-label={`Open application for ${p.company_name}`}
                                  className="grid h-6 w-6 place-items-center rounded-control text-ink-4 hover:bg-[#1a1a1d] hover:text-ink">
                                  <ExternalLink className="h-3.5 w-3.5" />
                                </a>
                              )}
                              {next && (
                                <button onClick={(e) => { e.stopPropagation(); onStatusChange(p.id, next); }}
                                  title={`Move to ${STAGE_TITLE[next]}`} aria-label={`Move ${p.company_name} to ${STAGE_TITLE[next]}`}
                                  className="inline-flex h-6 items-center gap-0.5 rounded-control pl-1.5 pr-1 text-[11px] text-ink-4 hover:bg-[#1a1a1d] hover:text-ink">
                                  {ADVANCE_LABEL[p.status] || 'Advance'} <ArrowRight className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
};
