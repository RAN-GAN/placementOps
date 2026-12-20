import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CompanyPrepPack,
  Placement,
  PrepCompany,
} from '../../types';
import {
  fetchPrepCompanies,
  fetchPrepCompanyPack,
} from '../../lib/api';
import {
  Button,
  EmptyState,
  SearchInput,
  SegmentedControl,
  SkeletonBar,
  useToast,
} from '../../ui';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  Code2,
  FileCheck2,
} from 'lucide-react';

interface PrepCompanyViewProps {
  placements: Placement[];
  requestedSlug?: string | null;
  onSelectCompany?: (slug: string | null) => void;
  onOpenCodingProblem: (questionId: number, companySlug?: string) => void;
  onOpenMCQAssessment: (assessmentId: number, companySlug?: string) => void;
  onClearRequest?: () => void;
}

type CompanyFilterTab = 'all' | 'curated' | 'drives';
type PackTab = 'coding' | 'sets' | 'mcq';

function normalizeKey(s: string): string {
  return s
    .toLowerCase()
    .replace(/\b(pvt|ltd|inc|corp|co|llc|llp|limited|private|india|technologies|tech|solutions|services)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, '');
}

export const PrepCompanyView: React.FC<PrepCompanyViewProps> = ({
  placements,
  requestedSlug,
  onSelectCompany,
  onOpenCodingProblem,
  onOpenMCQAssessment,
  onClearRequest,
}) => {
  const { push } = useToast();

  const [companies, setCompanies] = useState<PrepCompany[]>([]);
  const [filterTab, setFilterTab] = useState<CompanyFilterTab>('all');
  const [searchQ, setSearchQ] = useState('');
  const [loading, setLoading] = useState(true);

  const [pack, setPack] = useState<CompanyPrepPack | null>(null);
  const [packTab, setPackTab] = useState<PackTab>('coding');
  const [loadingPack, setLoadingPack] = useState(false);
  const loadedPackRef = useRef<string | null>(null);

  const driveCompanyKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const p of placements) {
      if (!p.archived && p.company_name) {
        const nk = normalizeKey(p.company_name);
        if (nk) keys.add(nk);
      }
    }
    return keys;
  }, [placements]);

  const loadCompanies = useCallback(async () => {
    setLoading(true);
    try {
      const list = await fetchPrepCompanies({
        q: searchQ.trim(),
        curated: filterTab === 'curated',
      });
      setCompanies(list);
    } catch (err) {
      push(err instanceof Error ? err.message : 'Failed to load companies', 'error');
    } finally {
      setLoading(false);
    }
  }, [searchQ, filterTab, push]);

  useEffect(() => {
    const t = setTimeout(() => void loadCompanies(), 150);
    return () => clearTimeout(t);
  }, [loadCompanies]);

  const openCompany = useCallback(async (slug: string, syncUrl = true) => {
    setLoadingPack(true);
    try {
      const res = await fetchPrepCompanyPack(slug);
      setPack(res);
      setPackTab(res.coding_problems?.length ? 'coding' : res.coding_sets?.length ? 'sets' : 'mcq');
      loadedPackRef.current = slug;
      if (syncUrl) onSelectCompany?.(slug);
    } catch (err) {
      push(err instanceof Error ? err.message : 'Could not load company prep pack', 'error');
    } finally {
      setLoadingPack(false);
    }
  }, [push, onSelectCompany]);

  useEffect(() => {
    if (requestedSlug) {
      if (loadedPackRef.current === requestedSlug) return;
      void openCompany(requestedSlug, false);
      onClearRequest?.();
    } else if (!requestedSlug && loadedPackRef.current !== null) {
      loadedPackRef.current = null;
      setPack(null);
    }
  }, [requestedSlug, openCompany, onClearRequest]);

  const visibleCompanies = useMemo(() => {
    if (filterTab !== 'drives') return companies;
    return companies.filter((c) => {
      if (!c.norm_key) return false;
      for (const dk of driveCompanyKeys) {
        if (dk === c.norm_key || dk.includes(c.norm_key) || c.norm_key.includes(dk)) return true;
      }
      return false;
    });
  }, [companies, filterTab, driveCompanyKeys]);

  const matchesActiveDrive = (c: PrepCompany): boolean => {
    if (!c.norm_key) return false;
    for (const dk of driveCompanyKeys) {
      if (dk === c.norm_key || dk.includes(c.norm_key) || c.norm_key.includes(dk)) return true;
    }
    return false;
  };

  if (pack) {
    const { company } = pack;
    return (
      <div className="flex-1 min-h-0 flex flex-col bg-canvas anim-apple-enter">
        <div className="h-11 flex-none flex items-center justify-between gap-3 px-5 border-b border-hair bg-panel/95 backdrop-blur-sm">
          <div className="flex items-center gap-3 min-w-0">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                loadedPackRef.current = null;
                setPack(null);
                onSelectCompany?.(null);
              }}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Companies
            </Button>
            <span className="h-3.5 w-px bg-hair" />
            <h2 className="text-[13px] font-semibold tracking-tight text-ink truncate">{company.name}</h2>
            {company.is_curated && (
              <span className="rounded border border-info-line bg-info-bg px-2 py-0.5 font-mono text-[10.5px] text-info">
                Curated Pack
              </span>
            )}
          </div>
          <div className="hidden sm:block font-mono text-[11.5px] text-ink-3 tabular-nums">
            {company.coding_count} coding · {pack.coding_sets?.length || 0} sets · {pack.mcq_sets?.length || 0} MCQs
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-6">
          <div className="max-w-[1040px] mx-auto space-y-5">
            {(company.about || company.description) && (
              <div className="rounded-card border border-hair-strong bg-card p-4 text-[13.5px] leading-relaxed text-ink-2">
                {company.about || company.description}
              </div>
            )}

            <SegmentedControl<PackTab>
              value={packTab}
              onChange={setPackTab}
              surface="panel"
              ariaLabel="Company prep pack sections"
              options={[
                {
                  id: 'coding',
                  label: 'Coding Problems',
                  badge: <span className="font-mono text-[10.5px] text-ink-3 tabular-nums">{pack.coding_problems?.length || 0}</span>,
                },
                {
                  id: 'sets',
                  label: 'Curated Sets',
                  badge: <span className="font-mono text-[10.5px] text-ink-3 tabular-nums">{(pack.coding_sets?.length || 0) + (pack.mcq_sets?.length || 0)}</span>,
                },
                {
                  id: 'mcq',
                  label: 'Company MCQs',
                  badge: <span className="font-mono text-[10.5px] text-ink-3 tabular-nums">{pack.mcq_assessments?.length || 0}</span>,
                },
              ]}
            />

            {packTab === 'coding' && (
              !pack.coding_problems?.length ? (
                <EmptyState icon={<Code2 className="w-5 h-5" />} title="No tagged coding problems" description="Check the Curated Sets tab if available for this company." />
              ) : (
                <div className="rounded-card border border-hair bg-panel overflow-hidden">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-hair text-[11px] font-medium uppercase tracking-[0.06em] text-ink-4">
                        <th className="py-2.5 px-4 w-8"><span className="sr-only">Status</span></th>
                        <th className="py-2.5 px-2">Problem</th>
                        <th className="py-2.5 px-3 hidden md:table-cell">Topics</th>
                        <th className="py-2.5 px-4 text-right">Difficulty</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-hair">
                      {pack.coding_problems.map((p) => (
                        <tr
                          key={p.id}
                          tabIndex={0}
                          role="button"
                          aria-label={`Open ${p.title} (${p.difficulty})`}
                          onClick={() => onOpenCodingProblem(p.id, company.slug)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onOpenCodingProblem(p.id, company.slug);
                            }
                          }}
                          className="hover:bg-card-hover transition-colors cursor-pointer focus-visible:bg-card-hover"
                        >
                          <td className="py-3 px-4">
                            {p.user_status === 'solved' ? (
                              <Check className="w-3.5 h-3.5 text-ok" aria-label="Solved" />
                            ) : (
                              <span className="inline-block w-2 h-2 rounded-full bg-hair-strong" aria-label="Unsolved" />
                            )}
                          </td>
                          <td className="py-3 px-2 text-[13px] font-medium text-ink">{p.title}</td>
                          <td className="py-3 px-3 hidden md:table-cell text-[12px] text-ink-3">
                            {p.tags.slice(0, 3).join(', ') || '—'}
                          </td>
                          <td className={`py-3 px-4 text-right font-mono text-[11.5px] ${
                            p.difficulty === 'Easy' ? 'text-ok' : p.difficulty === 'Hard' ? 'text-bad' : 'text-warn'
                          }`}>
                            {p.difficulty}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}

            {packTab === 'sets' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {[...(pack.coding_sets || []), ...(pack.mcq_sets || [])].map((s) => (
                  <div
                    key={s.id}
                    className="rounded-card border border-hair bg-panel p-4 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-ink-3">
                        {s.kind === 'coding' ? 'Coding Set' : 'MCQ Set'} · {s.item_count} items
                      </div>
                      <div className="mt-1 text-[13px] font-medium text-ink truncate">{s.title}</div>
                    </div>
                    <Button
                      variant="secondary"
                      size="xs"
                      onClick={() => {
                        if (s.kind === 'coding' && s.item_ids?.length) {
                          onOpenCodingProblem(s.item_ids[0], company.slug);
                        } else if (s.kind === 'mcq') {
                          onOpenMCQAssessment(s.external_id, company.slug);
                        }
                      }}
                    >
                      Open
                      <ArrowRight className="w-3 h-3" />
                    </Button>
                  </div>
                ))}
              </div>
            )}

            {packTab === 'mcq' && (
              !pack.mcq_assessments?.length ? (
                <EmptyState icon={<FileCheck2 className="w-5 h-5" />} title="No dedicated MCQ sets" description="Use OA & MCQs for full topic drills." />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {pack.mcq_assessments.map((a) => (
                    <div key={a.id} className="rounded-card border border-hair bg-panel p-4 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-ink truncate">{a.name}</div>
                        <div className="mt-0.5 font-mono text-[11px] text-ink-3 tabular-nums">
                          {a.question_count} Qs · {a.duration_minutes}m
                        </div>
                      </div>
                      <Button variant="secondary" size="xs" onClick={() => onOpenMCQAssessment(a.id, company.slug)}>
                        Start
                      </Button>
                    </div>
                  ))}
                </div>
              )
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-canvas">
      <div className="flex-none border-b border-hair bg-panel px-5 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl<CompanyFilterTab>
          value={filterTab}
          onChange={setFilterTab}
          ariaLabel="Company filters"
          options={[
            {
              id: 'all',
              label: 'All',
              badge: <span className="font-mono text-[10.5px] text-ink-3 tabular-nums">{companies.length}</span>,
            },
            { id: 'curated', label: 'Curated Packs' },
            { id: 'drives', label: 'My Active Drives' },
          ]}
        />

        <SearchInput
          value={searchQ}
          onChange={setSearchQ}
          placeholder="Search companies…"
          enableSlashShortcut
          inputClassName="w-[220px]"
        />
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-5">
        <div className="max-w-[1120px] mx-auto anim-apple-enter">
          {loading || loadingPack ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {Array.from({ length: 9 }).map((_, i) => <SkeletonBar key={i} className="h-32 rounded-card" />)}
            </div>
          ) : visibleCompanies.length === 0 ? (
            <EmptyState
              icon={<Building2 className="w-5 h-5" />}
              title="No matching companies"
              description={filterTab === 'drives' ? 'None of your active drives matched a company prep pack.' : 'Try adjusting your search.'}
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {visibleCompanies.map((c) => {
                const isDrive = matchesActiveDrive(c);
                return (
                  <button
                    key={c.slug}
                    type="button"
                    onClick={() => void openCompany(c.slug)}
                    className="text-left rounded-card border border-hair bg-panel p-4 hover:border-hair-strong hover:bg-card-hover transition-colors flex flex-col justify-between"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-[14px] font-semibold text-ink truncate">{c.name}</h3>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {isDrive && (
                            <span className="rounded border border-ok-line bg-ok-bg px-1.5 py-0.5 font-mono text-[10px] text-ok">
                              Drive
                            </span>
                          )}
                          {c.is_curated && (
                            <span className="rounded border border-info-line bg-info-bg px-1.5 py-0.5 font-mono text-[10px] text-info">
                              Pack
                            </span>
                          )}
                        </div>
                      </div>
                      {c.description && (
                        <p className="mt-1.5 text-[12px] text-ink-3 line-clamp-2 leading-relaxed">{c.description}</p>
                      )}
                    </div>

                    <div className="mt-4 pt-3 border-t border-hair flex items-center justify-between font-mono text-[11px] text-ink-3 tabular-nums">
                      <span>{c.coding_count} coding problems</span>
                      {(c.curated_coding_sets_count > 0 || c.curated_mcq_sets_count > 0) && (
                        <span>{c.curated_coding_sets_count} sets · {c.curated_mcq_sets_count} MCQ</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
