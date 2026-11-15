import React, { useEffect, useRef, useState } from 'react';
import { Placement, PlacementStatus, EligibilityVerdict } from '../types';
import { ADVANCE_LABEL, deadlineClass, deadlineState } from '../lib/format';
import {
  Clock,
  ExternalLink,
  ArrowRight,
  ArrowUpDown,
  Search,
  X,
} from 'lucide-react';

interface KanbanBoardProps {
  placements: Placement[];
  onSelect: (p: Placement) => void;
  onStatusChange: (id: number, status: PlacementStatus) => void;
}

const COLUMNS: { status: PlacementStatus; title: string }[] = [
  { status: 'Discovered', title: 'Discovered' },
  { status: 'Applied', title: 'Applied' },
  { status: 'OA Scheduled', title: 'OA scheduled' },
  { status: 'Interview', title: 'Interview' },
  { status: 'Offer', title: 'Offer' },
  { status: 'Rejected', title: 'Closed' },
];

const VERDICT_STYLE: Record<EligibilityVerdict, { label: string; className: string }> = {
  ELIGIBLE: { label: 'Eligible', className: 'text-[#34d399]' },
  BORDERLINE: { label: 'Borderline', className: 'text-[#fbbf24]' },
  INELIGIBLE: { label: 'Ineligible', className: 'text-[#f87171]' },
};

const FIRM_FILTERS: {
  id: 'ALL' | EligibilityVerdict;
  label: string;
  dot: string | null;
  key: 'all' | 'eligible' | 'borderline' | 'ineligible';
}[] = [
  { id: 'ALL', label: 'All', dot: null, key: 'all' },
  { id: 'ELIGIBLE', label: 'Eligible', dot: 'bg-ok', key: 'eligible' },
  { id: 'BORDERLINE', label: 'Borderline', dot: 'bg-warn', key: 'borderline' },
  { id: 'INELIGIBLE', label: 'Ineligible', dot: 'bg-bad', key: 'ineligible' },
];

export const KanbanBoard: React.FC<KanbanBoardProps> = ({ placements, onSelect, onStatusChange }) => {
  const [verdictFilter, setVerdictFilter] = useState<'ALL' | EligibilityVerdict>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [sortBy, setSortBy] = useState<'default' | 'match' | 'ctc'>('default');
  const [draggedId, setDraggedId] = useState<number | null>(null);
  const [dragOverCol, setDragOverCol] = useState<PlacementStatus | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const didInitScroll = useRef(false);

  // On phones the board shows one column per viewport, so start on the first
  // stage that actually holds a drive instead of making the user swipe past empties.
  useEffect(() => {
    if (didInitScroll.current || placements.length === 0) return;
    didInitScroll.current = true;

    if (!window.matchMedia('(max-width: 767px)').matches) return;

    const firstFilled = COLUMNS.findIndex((col) =>
      placements.some((p) => p.status === col.status),
    );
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

  const filteredPlacements = placements
    .filter((p) => {
      if (verdictFilter !== 'ALL' && p.eligibility_verdict !== verdictFilter) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchComp = p.company_name?.toLowerCase().includes(q);
        const matchRole = p.role?.toLowerCase().includes(q);
        const matchCtc = p.ctc?.toLowerCase().includes(q);
        if (!matchComp && !matchRole && !matchCtc) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (sortBy === 'match') return (b.match_score || 0) - (a.match_score || 0);
      if (sortBy === 'ctc') return (b.ctc_numeric || 0) - (a.ctc_numeric || 0);
      return b.id - a.id;
    });

  const counts = {
    all: placements.length,
    eligible: placements.filter(p => p.eligibility_verdict === 'ELIGIBLE').length,
    borderline: placements.filter(p => p.eligibility_verdict === 'BORDERLINE').length,
    ineligible: placements.filter(p => p.eligibility_verdict === 'INELIGIBLE').length,
  };

  const handleDragStart = (e: React.DragEvent, id: number) => {
    e.dataTransfer.setData('text/plain', String(id));
    e.dataTransfer.effectAllowed = 'move';
    setDraggedId(id);
  };

  const handleDragEnd = () => {
    setDraggedId(null);
    setDragOverCol(null);
  };

  const handleDragOver = (e: React.DragEvent, status: PlacementStatus) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverCol !== status) {
      setDragOverCol(status);
    }
  };

  const handleDrop = (e: React.DragEvent, targetStatus: PlacementStatus) => {
    e.preventDefault();
    const idStr = e.dataTransfer.getData('text/plain');
    const id = Number(idStr);
    if (id) {
      onStatusChange(id, targetStatus);
    }
    setDraggedId(null);
    setDragOverCol(null);
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col w-full">
      {/* Toolbar */}
      <div className="h-11 flex-none flex items-center gap-2 px-3 sm:px-[18px] border-b border-hair">
        <div className={`${searchOpen ? 'hidden sm:flex' : 'flex'} flex-1 md:flex-none min-w-0 items-center gap-0.5 overflow-x-auto no-scrollbar`}>
          {FIRM_FILTERS.map((f) => {
            const active = verdictFilter === f.id;
            return (
              <button
                key={f.id}
                onClick={() => setVerdictFilter(f.id)}
                className={`h-6 shrink-0 flex items-center gap-1.5 px-2 rounded-control border text-[11.5px] transition-colors ${
                  active
                    ? 'bg-[#141416] border-hair-strong text-white'
                    : 'border-transparent text-ink-3 hover:bg-[#0e0e10] hover:text-ink-2'
                }`}
              >
                {f.dot && <span className={`w-[5px] h-[5px] rounded-full ${f.dot}`} />}
                {f.label}
                <span className={`font-mono text-[10.5px] ${active ? 'text-ink-2' : 'text-ink-4'}`}>
                  {counts[f.key]}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative hidden sm:block w-[210px] shrink-0">
          <Search className="w-[11px] h-[11px] text-ink-4 absolute left-2 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter company or role"
            aria-label="Filter company or role"
            className="w-full h-[26px] pl-[26px] pr-2 bg-[#08080a] border border-hair rounded-[6px] text-[11.5px] text-ink placeholder:text-ink-4 outline-none transition-colors focus:border-hair-strong focus:bg-[#0b0b0d]"
          />
        </div>

        <div className="hidden md:block flex-1" />

        {!searchOpen && (
          <button
            onClick={() => setSearchOpen(true)}
            aria-label="Search placements"
            className="sm:hidden ml-auto grid place-items-center h-[26px] w-[26px] shrink-0 rounded-[6px] border border-hair text-ink-3"
          >
            <Search className="w-3 h-3" />
          </button>
        )}

        {searchOpen && (
          <div className="sm:hidden flex items-center gap-2 w-full">
            <div className="relative flex-1">
              <Search className="w-[11px] h-[11px] text-ink-4 absolute left-2 top-1/2 -translate-y-1/2" />
              <input
                autoFocus
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter company or role"
                aria-label="Filter company or role"
                className="w-full h-[26px] pl-[26px] pr-2 bg-[#08080a] border border-hair rounded-[6px] text-[11.5px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong"
              />
            </div>
            <button
              onClick={() => { setSearchOpen(false); setSearchQuery(''); }}
              aria-label="Close search"
              className="grid place-items-center h-[26px] w-[26px] shrink-0 rounded-[6px] border border-hair text-ink-3"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        <span className="hidden lg:inline shrink-0 font-mono text-[10.5px] text-ink-4">
          {filteredPlacements.length} of {placements.length}
        </span>

        <div className="hidden sm:flex shrink-0">
          <label className="relative flex items-center gap-1.5 h-[26px] pl-2 pr-1.5 rounded-[6px] border border-hair text-[11.5px] text-ink-2 transition-colors hover:bg-card-hover">
            <ArrowUpDown className="w-3 h-3 text-ink-3" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'default' | 'match' | 'ctc')}
              aria-label="Sort placements"
              className="appearance-none bg-transparent pr-3.5 text-[11.5px] text-ink-2 outline-none cursor-pointer"
            >
              <option value="default" className="bg-panel text-ink">Recent first</option>
              <option value="match" className="bg-panel text-ink">Skill fit</option>
              <option value="ctc" className="bg-panel text-ink">Package</option>
            </select>
            <span aria-hidden className="pointer-events-none absolute right-1.5 text-[9px] text-ink-3">▾</span>
          </label>
        </div>
      </div>

      {/* Board */}
      <div
        ref={boardRef}
        className="flex-1 min-h-0 overflow-x-auto overflow-y-hidden snap-x snap-mandatory scroll-pl-3 md:scroll-pl-0 md:snap-none"
      >
        <div className="h-full flex px-3 sm:px-[18px]">
          {COLUMNS.map((col) => {
            const items = filteredPlacements.filter((p) => p.status === col.status);
            const isOver = dragOverCol === col.status;

            return (
              <section
                key={col.status}
                aria-label={col.title}
                onDragOver={(e) => handleDragOver(e, col.status)}
                onDragLeave={() => setDragOverCol(null)}
                onDrop={(e) => handleDrop(e, col.status)}
                className={`flex flex-col min-w-0 flex-none w-[calc(100vw-46px)] snap-start
                  md:flex-1 md:basis-0 md:w-auto md:min-w-[160px] md:px-2.5 md:first:pl-0 md:last:pr-0
                  md:border-l md:border-hair md:first:border-l-0
                  ${isOver ? 'md:bg-[#08080a]' : ''}`}
              >
                <div className="h-10 flex-none flex items-center gap-1.5">
                  <h3 className="text-[10.5px] font-medium uppercase tracking-[0.07em] text-ink-2">
                    {col.title}
                  </h3>
                  <span className="font-mono text-[10.5px] text-ink-4">{items.length}</span>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto pb-2 space-y-1.5">
                  {isOver && <div className="h-px bg-ink-3 shrink-0" />}

                  {items.length === 0 && !isOver && (
                    <div className="py-4 flex items-center gap-1.5 text-[11px] text-[#3f3f46]">
                      <span aria-hidden className="w-2 h-px bg-[#3f3f46]" />
                      No drives
                    </div>
                  )}

                  {items.map((p) => {
                    const next = getNextStatus(p.status);
                    const isCardDragging = draggedId === p.id;
                    const verdict = VERDICT_STYLE[p.eligibility_verdict] ?? {
                      label: p.eligibility_verdict ? String(p.eligibility_verdict) : 'Unknown',
                      className: 'text-ink-2',
                    };
                    const dlState = deadlineState(p.deadline);
                    const fit = Math.min(100, Math.max(0, p.match_score || 0));

                    return (
                      <div
                        key={p.id}
                        role="button"
                        tabIndex={0}
                        draggable
                        onDragStart={(e) => handleDragStart(e, p.id)}
                        onDragEnd={handleDragEnd}
                        onClick={() => onSelect(p)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onSelect(p);
                          }
                        }}
                        className={`group rounded-card border border-hair bg-card p-2.5 pb-2 cursor-pointer transition-colors hover:bg-card-hover hover:border-hair-strong ${
                          isCardDragging ? 'opacity-40 border-dashed border-ink-3' : ''
                        }`}
                      >
                        <div className="flex items-baseline gap-1.5">
                          <span className="text-[12.5px] font-semibold tracking-[-0.015em] text-[#f0f0f0] truncate">
                            {p.company_name}
                          </span>
                          <span className="ml-auto shrink-0 font-mono text-[9.5px] text-ink-4">
                            #{String(p.report_number).padStart(3, '0')}
                          </span>
                        </div>

                        <div className="text-[11.5px] text-ink-2 truncate">{p.role}</div>

                        <div className="flex items-baseline gap-1.5 mt-1">
                          <span className="min-w-0 truncate font-mono text-[12px] text-[#e8e8e8]">
                            {p.ctc || 'TBA'}
                          </span>
                          <span className="ml-auto hidden shrink-0 pl-1.5 text-[9px] uppercase tracking-[0.11em] text-ink-4 xl:inline">
                            {p.tier || 'Core'}
                          </span>
                        </div>

                        {p.stipend && (
                          <div className="font-mono text-[10.5px] leading-4 text-ink-3 truncate">{p.stipend}</div>
                        )}

                        <div className="flex items-center gap-1.5 mt-1.5">
                          <span className="text-[9px] uppercase tracking-[0.09em] text-ink-4">Fit</span>
                          <span className="flex-1 h-[2px] bg-[#202024] rounded-full overflow-hidden">
                            <span className="block h-[2px] bg-[#d4d4d4] rounded-full" style={{ width: `${fit}%` }} />
                          </span>
                          <span className="w-6 text-right font-mono text-[10px] text-ink-2">{fit}%</span>
                        </div>

                        {p.deadline && (
                          <div className={`flex items-center gap-1 mt-1.5 text-[10px] ${deadlineClass[dlState]}`}>
                            <Clock className="w-2.5 h-2.5 shrink-0" />
                            <span className="font-mono truncate">{p.deadline}</span>
                          </div>
                        )}

                        <div className="flex items-center gap-1.5 mt-2 pt-1.5 border-t border-[#17171a]">
                          <span className={`flex items-center gap-1.5 text-[10.5px] ${verdict.className}`}>
                            <span className="w-1 h-1 rounded-full bg-current" />
                            {verdict.label}
                          </span>

                          <div className="ml-auto flex items-center gap-1 opacity-100 md:opacity-0 transition-opacity md:group-hover:opacity-100 md:focus-within:opacity-100">
                            {p.apply_url && (
                              <a
                                href={p.apply_url}
                                target="_blank"
                                rel="noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                title="Open application link"
                                aria-label={`Open application link for ${p.company_name}`}
                                className="grid place-items-center h-5 w-5 rounded text-ink-3 border border-transparent hover:text-white hover:bg-[#1a1a1d] hover:border-hair-strong"
                              >
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}

                            {next && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onStatusChange(p.id, next);
                                }}
                                title={`Advance to ${next}`}
                                aria-label={`Advance ${p.company_name} to ${next}`}
                                className="flex items-center gap-1 h-5 px-1.5 rounded border border-hair text-[10px] text-ink-2 hover:text-white hover:border-hair-strong hover:bg-[#151518]"
                              >
                                <span className="hidden xl:inline">{ADVANCE_LABEL[p.status] ?? next}</span>
                                <ArrowRight className="w-2.5 h-2.5" />
                              </button>
                            )}
                          </div>
                        </div>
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
