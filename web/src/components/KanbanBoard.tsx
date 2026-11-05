import React from 'react';
import { Placement, PlacementStatus } from '../types';
import { 
  Building2, 
  Clock, 
  ExternalLink, 
  ArrowRight, 
  CheckCircle2, 
  AlertTriangle, 
  XCircle,
  Briefcase
} from 'lucide-react';

interface KanbanBoardProps {
  placements: Placement[];
  onSelect: (p: Placement) => void;
  onStatusChange: (id: number, status: PlacementStatus) => void;
}

const COLUMNS: { status: PlacementStatus; title: string; color: string }[] = [
  { status: 'Discovered', title: 'Discovered / Eligible', color: 'border-catppuccin-overlay0 text-catppuccin-subtext' },
  { status: 'Applied', title: 'Applied', color: 'border-catppuccin-blue text-catppuccin-blue' },
  { status: 'OA Scheduled', title: 'OA Scheduled', color: 'border-catppuccin-yellow text-catppuccin-yellow' },
  { status: 'Interview', title: 'Interviewing', color: 'border-catppuccin-mauve text-catppuccin-mauve' },
  { status: 'Offer', title: 'Offer Received', color: 'border-catppuccin-green text-catppuccin-green' },
  { status: 'Rejected', title: 'Rejected / Closed', color: 'border-catppuccin-red text-catppuccin-red' },
];

export const KanbanBoard: React.FC<KanbanBoardProps> = ({ placements, onSelect, onStatusChange }) => {
  const getNextStatus = (current: PlacementStatus): PlacementStatus | null => {
    switch (current) {
      case 'Discovered': return 'Applied';
      case 'Applied': return 'OA Scheduled';
      case 'OA Scheduled': return 'Interview';
      case 'Interview': return 'Offer';
      default: return null;
    }
  };

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4 overflow-x-auto pb-6">
      {COLUMNS.map((col) => {
        const items = placements.filter((p) => p.status === col.status);

        return (
          <div
            key={col.status}
            className="flex flex-col bg-catppuccin-mantle border border-catppuccin-surface0 rounded-xl p-3 min-w-[280px] shadow-sm"
          >
            {/* Column Header */}
            <div className="flex items-center justify-between pb-3 mb-2 border-b border-catppuccin-surface0">
              <div className="flex items-center space-x-2">
                <span className={`w-2.5 h-2.5 rounded-full ${col.color.split(' ')[0].replace('border-', 'bg-')}`} />
                <h3 className="font-semibold text-sm text-catppuccin-text">{col.title}</h3>
              </div>
              <span className="text-xs px-2 py-0.5 rounded-full bg-catppuccin-surface0 text-catppuccin-subtext font-mono">
                {items.length}
              </span>
            </div>

            {/* Cards List */}
            <div className="flex-1 space-y-3 overflow-y-auto max-h-[calc(100vh-280px)] pr-1">
              {items.length === 0 ? (
                <div className="flex flex-col items-center justify-center p-8 text-center text-catppuccin-overlay0 text-xs border border-dashed border-catppuccin-surface0 rounded-lg">
                  <span>No drives</span>
                </div>
              ) : (
                items.map((p) => {
                  const next = getNextStatus(p.status);

                  return (
                    <div
                      key={p.id}
                      onClick={() => onSelect(p)}
                      className="group bg-catppuccin-base hover:bg-catppuccin-surface0 border border-catppuccin-surface0 hover:border-catppuccin-mauve rounded-lg p-3.5 transition-all cursor-pointer shadow-sm relative flex flex-col justify-between"
                    >
                      <div>
                        {/* Company & Report Number */}
                        <div className="flex items-start justify-between mb-1.5">
                          <span className="font-bold text-base text-catppuccin-mauve group-hover:text-catppuccin-lavender flex items-center gap-1.5">
                            <Building2 className="w-4 h-4 text-catppuccin-subtext" />
                            {p.company_name}
                          </span>
                          <span className="text-[10px] font-mono text-catppuccin-overlay0">
                            #{String(p.report_number).padStart(3, '0')}
                          </span>
                        </div>

                        {/* Role & Tier */}
                        <div className="flex items-center justify-between text-xs text-catppuccin-subtext mb-2">
                          <span className="truncate font-medium text-catppuccin-sky">{p.role}</span>
                          <span className="text-[10px] px-1.5 py-0.5 bg-catppuccin-surface1 text-catppuccin-text rounded ml-1">
                            {p.tier || 'Dream'}
                          </span>
                        </div>

                        {/* CTC & Verdict Bar */}
                        <div className="flex items-center justify-between text-xs mb-2 bg-catppuccin-surface0/60 p-1.5 rounded">
                          <span className="font-semibold text-catppuccin-green">{p.ctc || 'Not specified'}</span>
                          
                          {p.eligibility_verdict === 'ELIGIBLE' && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-catppuccin-green">
                              <CheckCircle2 className="w-3 h-3" /> Eligible
                            </span>
                          )}
                          {p.eligibility_verdict === 'BORDERLINE' && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-catppuccin-yellow">
                              <AlertTriangle className="w-3 h-3" /> Check
                            </span>
                          )}
                          {p.eligibility_verdict === 'INELIGIBLE' && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-catppuccin-red">
                              <XCircle className="w-3 h-3" /> Ineligible
                            </span>
                          )}
                        </div>

                        {/* Match Progress Bar */}
                        <div className="mb-2">
                          <div className="flex justify-between text-[10px] text-catppuccin-overlay0 mb-1">
                            <span>Profile Fit</span>
                            <span className="font-mono text-catppuccin-peach">{p.match_score}%</span>
                          </div>
                          <div className="w-full bg-catppuccin-surface1 h-1.5 rounded-full overflow-hidden">
                            <div
                              className="bg-catppuccin-green h-full rounded-full transition-all"
                              style={{ width: `${Math.min(100, Math.max(0, p.match_score))}%` }}
                            />
                          </div>
                        </div>

                        {/* Deadline */}
                        {p.deadline && (
                          <div className="flex items-center gap-1 text-[11px] text-catppuccin-peach mb-2">
                            <Clock className="w-3 h-3" />
                            <span className="truncate">{p.deadline}</span>
                          </div>
                        )}
                      </div>

                      {/* Card Footer Actions */}
                      <div className="flex items-center justify-between pt-2 border-t border-catppuccin-surface0/70 mt-1">
                        {p.apply_url ? (
                          <a
                            href={p.apply_url}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="text-xs text-catppuccin-sky hover:text-catppuccin-blue flex items-center gap-1"
                          >
                            <ExternalLink className="w-3 h-3" /> Apply
                          </a>
                        ) : (
                          <span className="text-[10px] text-catppuccin-overlay0">No link</span>
                        )}

                        {next && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onStatusChange(p.id, next);
                            }}
                            className="text-[11px] px-2 py-0.5 rounded bg-catppuccin-surface1 hover:bg-catppuccin-mauve hover:text-catppuccin-base text-catppuccin-text transition-colors flex items-center gap-1"
                            title={`Move to ${next}`}
                          >
                            <span>{next}</span>
                            <ArrowRight className="w-2.5 h-2.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};
