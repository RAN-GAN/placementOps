import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Placement, PlacementStatus, EligibilityVerdict } from '../types';
import { Filters, formatRelativeDeadline } from '../lib/useFilters';
import { ADVANCE_LABEL } from '../lib/format';
import { PipelineSkeleton, rowMotionClass, Select, useAnimatedRows, VerdictBadge, VERDICT_META } from '../ui';
import { Archive, ExternalLink, ArrowRight, ArrowUpDown, Search, X } from 'lucide-react';

interface Props {
  placements: Placement[];
  allPlacements?: Placement[];
  isLoading?: boolean;
  filters: Filters;
  onFiltersChange: (patch: Partial<Filters>) => void;
  onSelect: (p: Placement) => void;
  onStatusChange: (id: number, status: PlacementStatus) => void;
  onArchive?: (id: number, archived: boolean) => void;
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

const VERDICT_FILTERS = [
  { id: 'ALL', label: 'All' },
  { id: 'ELIGIBLE', label: 'Eligible' },
  { id: 'BORDERLINE', label: 'Borderline' },
  { id: 'INELIGIBLE', label: 'Ineligible' },
] as const;

function oldestAgeDays(items: Placement[]): number {
  const now = Date.now();
  let maxDays = 0;
  for (const p of items) {
    if (!p.updated_at) continue;
    const t = Date.parse(p.updated_at.trim().replace(' ', 'T'));
    if (Number.isNaN(t)) continue;
    const days = Math.floor((now - t) / 86_400_000);
    if (days > maxDays) maxDays = days;
  }
  return maxDays;
}

export const KanbanBoard: React.FC<Props> = ({
  placements,
  allPlacements,
  isLoading,
  filters,
  onFiltersChange,
  onSelect,
  onStatusChange,
  onArchive,
}) => {
  const [draggedId, setDraggedId] = useState<number | null>(null);
  const [dragOverCol, setDragOverCol] = useState<PlacementStatus | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const boardRef = useRef<HTMLDivElement>(null);
  const colRefs = useRef<Partial<Record<PlacementStatus, HTMLElement | null>>>({});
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

  if (isLoading && source.length === 0) {
    return <PipelineSkeleton />;
  }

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

  const hasActiveFilters = filters.verdict !== 'ALL' || filters.status !== 'ALL' || Boolean(filters.q);
  const filterResetKey = `${filters.verdict}|${filters.status}|${filters.q}|${filters.sort}`;

  return (
    <div className="flex-1 min-h-0 flex flex-col w-full">
      {/* Toolbar */}
      <div className="h-11 flex-none flex items-center gap-2 px-3 sm:px-5 border-b border-hair bg-canvas">
        <div className={`${searchOpen ? 'hidden sm:flex' : 'flex'} flex-1 md:flex-none min-w-0 items-center gap-1 overflow-x-auto no-scrollbar`}>
          {VERDICT_FILTERS.map((f) => {
            const active = filters.verdict === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => onFiltersChange({ verdict: f.id })}
                className={`h-7 shrink-0 inline-flex items-center gap-1.5 px-2.5 rounded-control border text-[12px] transition-colors ${
                  active
                    ? 'bg-elevated border-hair-strong text-ink font-medium'
                    : 'border-transparent text-ink-3 hover:bg-card-hover hover:text-ink-2'
                }`}
              >
                {f.id !== 'ALL' && (
                  <span className={`w-1.5 h-1.5 rounded-full ${VERDICT_META[f.id as EligibilityVerdict].dot}`} />
                )}
                <span>{f.label}</span>
                <span className={`font-mono text-[10.5px] ${active ? 'text-ink-2' : 'text-ink-4'}`}>
                  {counts[f.id as keyof typeof counts]}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative hidden sm:block w-[220px] shrink-0">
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

        {hasActiveFilters && (
          <button
            type="button"
            onClick={() => onFiltersChange({ verdict: 'ALL', status: 'ALL', q: '' })}
            className="hidden md:inline-flex items-center gap-1 h-7 px-2 rounded-control text-[11.5px] text-ink-3 hover:text-ink transition-colors"
          >
            <X className="w-3 h-3" />
            Reset
          </button>
        )}

        <div className="hidden md:block flex-1" />

        {!searchOpen && (
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            aria-label="Search placements"
            className="sm:hidden ml-auto grid place-items-center h-8 w-8 shrink-0 rounded-control border border-hair text-ink-3"
          >
            <Search className="w-3.5 h-3.5" />
          </button>
        )}
        {searchOpen && (
          <div className="sm:hidden flex items-center gap-2 w-full">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-ink-4 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                autoFocus
                type="text"
                value={filters.q}
                onChange={(e) => onFiltersChange({ q: e.target.value })}
                placeholder="Filter company or role"
                aria-label="Filter company or role"
                className="w-full h-8 pl-8 pr-2 bg-card border border-hair rounded-control text-[12px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong"
              />
            </div>
            <button
              type="button"
              onClick={() => { setSearchOpen(false); onFiltersChange({ q: '' }); }}
              aria-label="Close search"
              className="grid place-items-center h-8 w-8 shrink-0 rounded-control border border-hair text-ink-3"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <span className="hidden lg:inline shrink-0 font-mono text-[11px] text-ink-3">
          {placements.length} shown
        </span>

        <Select
          size="md"
          value={filters.sort}
          onChange={(e) => onFiltersChange({ sort: e.target.value as Filters['sort'] })}
          aria-label="Sort placements"
          leadingIcon={<ArrowUpDown className="w-3 h-3" />}
          wrapperClassName="hidden sm:inline-flex shrink-0"
        >
          <option value="recent" className="bg-panel text-ink">Recent first</option>
          <option value="deadline" className="bg-panel text-ink">Deadline</option>
          <option value="fit" className="bg-panel text-ink">Skill fit</option>
          <option value="package" className="bg-panel text-ink">Package</option>
          <option value="company" className="bg-panel text-ink">Company</option>
        </Select>
      </div>

      {/* Mobile Stage Minimap */}
      <div className="md:hidden flex-none flex items-center gap-1.5 px-3 py-2 border-b border-hair bg-panel overflow-x-auto no-scrollbar">
        {COLUMNS.map((col) => {
          const count = placements.filter((p) => p.status === col.status).length;
          return (
            <button
              key={col.status}
              type="button"
              onClick={() => {
                colRefs.current[col.status]?.scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' });
              }}
              className="shrink-0 inline-flex items-center gap-1.5 h-7 px-2.5 rounded-control border border-hair bg-card text-[11px] text-ink-2 active:bg-card-hover"
            >
              <span>{col.title}</span>
              <span className="font-mono text-[10px] text-ink-4">{count}</span>
            </button>
          );
        })}
      </div>

      {/* Board Columns */}
      <div
        ref={boardRef}
        className="flex-1 min-h-0 overflow-x-auto overflow-y-hidden snap-x snap-mandatory scroll-pl-3 md:scroll-pl-0 md:snap-none bg-canvas"
      >
        <div className="h-full min-h-full flex px-3 sm:px-5 min-w-full">
          {COLUMNS.map((col) => (
            <KanbanColumn
              key={col.status}
              col={col}
              items={placements.filter((p) => p.status === col.status)}
              isLoading={isLoading}
              resetKey={filterResetKey}
              isOver={dragOverCol === col.status}
              draggedId={draggedId}
              colRef={(el) => { colRefs.current[col.status] = el; }}
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (dragOverCol !== col.status) setDragOverCol(col.status);
              }}
              onDragLeave={() => setDragOverCol(null)}
              onDrop={(e) => handleDrop(e, col.status)}
              onDragStartCard={(id) => setDraggedId(id)}
              onDragEndCard={() => { setDraggedId(null); setDragOverCol(null); }}
              onSelect={onSelect}
              onStatusChange={onStatusChange}
              onArchive={onArchive}
              getNextStatus={getNextStatus}
              getPrevStatus={getPrevStatus}
            />
          ))}
        </div>
      </div>
    </div>
  );
};

interface KanbanColumnProps {
  col: { status: PlacementStatus; title: string };
  items: Placement[];
  isLoading?: boolean;
  resetKey: string;
  isOver: boolean;
  draggedId: number | null;
  colRef: (el: HTMLElement | null) => void;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: () => void;
  onDrop: (e: React.DragEvent) => void;
  onDragStartCard: (id: number) => void;
  onDragEndCard: () => void;
  onSelect: (p: Placement) => void;
  onStatusChange: (id: number, status: PlacementStatus) => void;
  onArchive?: (id: number, archived: boolean) => void;
  getNextStatus: (s: PlacementStatus) => PlacementStatus | null;
  getPrevStatus: (s: PlacementStatus) => PlacementStatus | null;
}

const KanbanColumn: React.FC<KanbanColumnProps> = ({
  col,
  items,
  isLoading,
  resetKey,
  isOver,
  draggedId,
  colRef,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragStartCard,
  onDragEndCard,
  onSelect,
  onStatusChange,
  onArchive,
  getNextStatus,
  getPrevStatus,
}) => {
  const animatedItems = useAnimatedRows(items, (p) => p._uiKey ?? p.id, {
    isLoading,
    resetKey,
  });
  const terminal = col.status === 'Offer' || col.status === 'Rejected';
  const oldest = !terminal && items.length > 0 ? oldestAgeDays(items) : 0;

  return (
    <section
      ref={colRef}
      aria-label={col.title}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className={`flex flex-col min-w-0 flex-none w-[calc(100vw-48px)] snap-start md:flex-1 md:basis-0 md:w-auto md:min-w-[192px] md:px-3 md:first:pl-0 md:last:pr-0 md:border-l md:border-hair md:first:border-l-0 transition-colors ${
        isOver ? 'bg-panel/80' : ''
      }`}
    >
      <div className="h-10 flex-none flex items-center gap-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.07em] text-ink-2">
          {col.title}
        </h3>
        <span className="font-mono text-[11px] text-ink-4">{items.length}</span>
        {oldest >= 7 && (
          <span className="ml-auto font-mono text-[10px] text-ink-4" title="Oldest drive in stage">
            {oldest}d
          </span>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto pb-4 space-y-2 pr-0.5 min-h-[120px]">
        {isOver && <div className="h-0.5 rounded-full bg-ink-2 shrink-0" />}
        {animatedItems.length === 0 && !isOver && (
          <div className="h-[116px] rounded-card border border-dashed border-hair flex items-center justify-center text-[12px] text-ink-4">
            No drives
          </div>
        )}

        {animatedItems.map(({ item: p, key: cardKey, motion }) => {
          const next = getNextStatus(p.status);
          const prev = getPrevStatus(p.status);
          const isCardDragging = draggedId === p.id;
          const rel = formatRelativeDeadline(p.deadline);
          const showDeadline =
            rel.state === 'urgent' ||
            rel.state === 'soon' ||
            rel.state === 'later' ||
            (rel.state === 'past' && p.status === 'Discovered');
          const deadlineTone =
            rel.state === 'past'
              ? 'text-bad'
              : rel.state === 'urgent'
                ? 'text-warn'
                : rel.state === 'soon'
                  ? 'text-info'
                  : 'text-ink-3';
          const type = [p.tier, p.job_type].filter(Boolean).join(' · ');
          const canArchive = Boolean(onArchive) && p.status === 'Rejected' && !p.archived;
          const hasFooter = showDeadline || Boolean(p.apply_url) || Boolean(next) || canArchive;

          return (
            <div
              key={cardKey}
              role="button"
              tabIndex={0}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData('text/plain', String(p.id));
                e.dataTransfer.effectAllowed = 'move';
                onDragStartCard(p.id);
              }}
              onDragEnd={onDragEndCard}
              onClick={() => onSelect(p)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(p);
                }
                if ((e.metaKey || e.ctrlKey) && e.key === 'ArrowRight' && next) {
                  e.preventDefault();
                  onStatusChange(p.id, next);
                }
                if ((e.metaKey || e.ctrlKey) && e.key === 'ArrowLeft' && prev) {
                  e.preventDefault();
                  onStatusChange(p.id, prev);
                }
              }}
              className={`group rounded-card border border-hair bg-card px-3 py-2.5 cursor-pointer transition-colors duration-[120ms] hover:bg-card-hover hover:border-hair-strong ${rowMotionClass(motion)} ${
                isCardDragging ? 'opacity-40 border-dashed border-ink-3' : ''
              }`}
            >
              <div className="flex items-center gap-2">
                <h4 className="min-w-0 flex-1 truncate text-[13px] font-semibold leading-5 tracking-[-0.015em] text-ink">
                  {p.company_name}
                </h4>
                <span className="shrink-0 font-mono text-[10.5px] leading-none text-ink-4">
                  #{String(p.report_number).padStart(3, '0')}
                </span>
              </div>

              <p className="mt-0.5 truncate text-[12px] leading-4 text-ink-2">{p.role}</p>

              <div className="mt-2 flex items-center gap-1.5 min-w-0">
                <span className="shrink-0 font-mono text-[12px] font-medium leading-4 text-ink">
                  {p.ctc || 'TBA'}
                </span>
                {p.location && (
                  <>
                    <span aria-hidden className="text-[11px] text-ink-4">·</span>
                    <span className="truncate text-[11.5px] leading-4 text-ink-3">{p.location}</span>
                  </>
                )}
              </div>

              <div className="mt-1.5 flex items-center gap-1.5 min-w-0 text-[11px] leading-4">
                <VerdictBadge verdict={p.eligibility_verdict} subtle />
                {type && (
                  <>
                    <span aria-hidden className="text-ink-4">·</span>
                    <span className="truncate text-ink-3">{type}</span>
                  </>
                )}
              </div>

              {p.needs_reverify && (
                <div className="mt-2 rounded-control border border-warn-line bg-warn-bg px-2 py-0.5 text-[10.5px] text-warn">
                  Profile updated — re-verify
                </div>
              )}

              {hasFooter && (
                <div className="mt-2 pt-2 border-t border-hair/70 flex items-center gap-2">
                  {showDeadline && (
                    <span
                      className={`shrink-0 font-mono text-[11px] leading-4 ${deadlineTone}`}
                      title={p.deadline}
                    >
                      {rel.state === 'past' ? `Due ${rel.label}` : rel.label}
                    </span>
                  )}
                  <div className="ml-auto flex shrink-0 items-center gap-0.5">
                    {p.apply_url && (
                      <a
                        href={p.apply_url}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        title={`Open application for ${p.company_name}`}
                        aria-label={`Open application for ${p.company_name}`}
                        className="btn-interactive grid h-6 w-6 place-items-center rounded-control text-ink-3 hover:bg-elevated hover:text-ink"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                    {next && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onStatusChange(p.id, next);
                        }}
                        title={`Move to ${STAGE_TITLE[next]}`}
                        aria-label={`Move ${p.company_name} to ${STAGE_TITLE[next]}`}
                        className="btn-interactive inline-flex h-6 items-center gap-1 rounded-control px-1.5 text-[11px] font-medium text-ink-3 hover:bg-elevated hover:text-ink"
                      >
                        {ADVANCE_LABEL[p.status] || 'Advance'}
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    )}
                    {canArchive && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onArchive!(p.id, true);
                        }}
                        title={`Archive ${p.company_name}`}
                        aria-label={`Archive ${p.company_name}`}
                        className="btn-interactive inline-flex h-6 items-center gap-1 rounded-control px-1.5 text-[11px] font-medium text-ink-3 hover:bg-elevated hover:text-ink"
                      >
                        <Archive className="h-3 w-3" />
                        <span>Archive</span>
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
};
