import React, { useState, useEffect, useCallback } from 'react';
import {
  Placement,
  PlacementMetrics,
  CandidateProfile,
  PlacementStatus,
  UploadedFile,
} from './types';
import { KanbanBoard } from './components/KanbanBoard';
import { TableView } from './components/TableView';
import { AnalyticsView } from './components/AnalyticsView';
import { PlacementDetail } from './components/PlacementDetail';
import { AddPlacementModal } from './components/AddPlacementModal';
import { AgentDrawer, AgentRequest } from './components/AgentDrawer';
import {
  Kanban,
  Table,
  BarChart3,
  Plus,
  RefreshCw,
  Sparkles,
  Target,
} from 'lucide-react';

type View = 'kanban' | 'table' | 'analytics';

const VIEWS: { id: View; label: string; Icon: typeof Kanban }[] = [
  { id: 'kanban', label: 'Pipeline', Icon: Kanban },
  { id: 'table', label: 'Table', Icon: Table },
  { id: 'analytics', label: 'Analytics', Icon: BarChart3 },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<View>(() => {
    const hash = window.location.hash.toLowerCase();
    if (hash.includes('table')) return 'table';
    if (hash.includes('analytics')) return 'analytics';
    return 'kanban';
  });

  const [placements, setPlacements] = useState<Placement[]>([]);
  const [metrics, setMetrics] = useState<PlacementMetrics>({
    total_drives: 0,
    eligible_count: 0,
    applied_count: 0,
    oa_count: 0,
    interview_count: 0,
    offer_count: 0,
    rejected_count: 0,
    avg_ctc: 0,
    max_ctc: 0,
    top_skills: [],
  });
  const [profile, setProfile] = useState<CandidateProfile | null>(null);
  const [selectedPlacement, setSelectedPlacement] = useState<Placement | null>(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState(() => window.location.hash.toLowerCase().includes('modal=add'));
  const [isLoading, setIsLoading] = useState(true);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [agentRequest, setAgentRequest] = useState<AgentRequest | null>(null);

  // Sync tab with URL hash
  const switchTab = (tab: View) => {
    setActiveTab(tab);
    window.location.hash = tab === 'kanban' ? 'pipeline' : tab;
  };

  const fetchData = useCallback(async () => {
    setIsLoading(true);
    try {
      const [placementsRes, metricsRes, profileRes] = await Promise.all([
        fetch('/api/placements'),
        fetch('/api/metrics'),
        fetch('/api/profile'),
      ]);

      if (placementsRes.ok) {
        const data = await placementsRes.json();
        setPlacements(data || []);
      }
      if (metricsRes.ok) {
        const data = await metricsRes.json();
        setMetrics(data);
      }
      if (profileRes.ok) {
        const data = await profileRes.json();
        if (data && data.education) setProfile(data);
      }
    } catch (err) {
      console.error('Failed to fetch data from backend:', err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();

    const handleHashChange = () => {
      const hash = window.location.hash.toLowerCase();
      if (hash.includes('table')) setActiveTab('table');
      else if (hash.includes('analytics')) setActiveTab('analytics');
      else setActiveTab('kanban');

      if (hash.includes('modal=add')) {
        setIsAddModalOpen(true);
      }

      const idMatch = window.location.hash.match(/[?&]id=(\d+)/);
      if (idMatch) {
        const id = parseInt(idMatch[1]);
        setPlacements((prev) => {
          const found = prev.find(p => p.id === id);
          if (found) setSelectedPlacement(found);
          return prev;
        });
      }
    };

    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, [fetchData]);

  // When placements load or change, check if an id was in the initial hash
  useEffect(() => {
    if (placements.length > 0) {
      const idMatch = window.location.hash.match(/[?&]id=(\d+)/);
      if (idMatch) {
        const id = parseInt(idMatch[1]);
        const found = placements.find(p => p.id === id);
        if (found) setSelectedPlacement(found);
      }
    }
  }, [placements]);

  const handleStatusChange = async (id: number, newStatus: PlacementStatus) => {
    try {
      const res = await fetch(`/api/placements/${id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus, note: 'Status updated from Web Dashboard' }),
      });
      if (res.ok) {
        setPlacements((prev) =>
          prev.map((p) => (p.id === id ? { ...p, status: newStatus } : p))
        );
        if (selectedPlacement && selectedPlacement.id === id) {
          setSelectedPlacement((prev) => (prev ? { ...prev, status: newStatus } : null));
        }
        fetchData();
      }
    } catch (err) {
      console.error('Failed to update status:', err);
    }
  };

  const handleNotesUpdate = async (id: number, notes: string) => {
    try {
      const res = await fetch(`/api/placements/${id}/notes`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes }),
      });
      if (res.ok) {
        setPlacements((prev) =>
          prev.map((p) => (p.id === id ? { ...p, notes } : p))
        );
        if (selectedPlacement && selectedPlacement.id === id) {
          setSelectedPlacement((prev) => (prev ? { ...prev, notes } : null));
        }
      }
    } catch (err) {
      console.error('Failed to update notes:', err);
    }
  };

  const handleDelete = async (id: number) => {
    try {
      const res = await fetch(`/api/placements/${id}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        setPlacements((prev) => prev.filter((p) => p.id !== id));
        fetchData();
      }
    } catch (err) {
      console.error('Failed to delete placement:', err);
    }
  };

  const handleAddPlacement = async (placementData: Partial<Placement>) => {
    try {
      const res = await fetch('/api/placements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(placementData),
      });
      if (!res.ok) {
        throw new Error((await res.text()).trim() || 'Failed to record placement drive.');
      }
      fetchData();
    } catch (err) {
      console.error('Failed to add placement:', err);
      throw err;
    }
  };

  const handleRunAgent = (prompt: string, attachments: UploadedFile[]) => {
    setAgentRequest({ id: Date.now(), prompt, attachments });
    setAssistantOpen(true);
  };

  return (
    <div className="h-screen w-screen bg-canvas text-ink flex flex-col font-sans overflow-hidden">
      {/* Header */}
      <header className="h-[52px] flex-none flex items-center gap-2 sm:gap-5 px-3 sm:px-[18px] border-b border-hair bg-canvas">
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="w-[22px] h-[22px] rounded-[5px] border border-hair-strong grid place-items-center text-[#dcdcdc]">
            <Target className="w-3 h-3" />
          </div>
          <span className="text-[13px] font-semibold tracking-[-0.02em] text-[#f0f0f0]">CareerOps</span>
          <span className="hidden sm:inline text-[9.5px] font-mono text-ink-4">v1.0</span>
        </div>

        {/* Desktop view tabs */}
        <nav className="hidden md:flex items-stretch self-stretch gap-0.5" aria-label="Views">
          {VIEWS.map(({ id, label }) => (
            <button
              key={id}
              onClick={() => switchTab(id)}
              aria-current={activeTab === id ? 'page' : undefined}
              className={`relative top-px h-full px-2.5 text-[12.5px] border-b transition-colors ${
                activeTab === id
                  ? 'text-white border-white'
                  : 'text-ink-3 border-transparent hover:text-ink-2'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        <div className="flex-1" />

        {profile && (
          <div className="hidden lg:flex items-baseline gap-2 pr-4 border-r border-hair">
            <span className="text-[12px] text-[#dcdcdc]">{profile.name}</span>
            <span className="text-[10.5px] font-mono text-ink-3">
              {profile.education.branch_code || 'CSE'} · {profile.education.cgpa.toFixed(2)} · {profile.education.graduation_year}
            </span>
          </div>
        )}

        <button
          onClick={() => setAssistantOpen(true)}
          title="Ask agy"
          aria-label="Ask agy"
          className="flex h-7 items-center justify-center gap-1.5 rounded-md border border-hair px-2 text-[11.5px] text-ink-2 transition-colors hover:border-hair-strong hover:bg-card-hover hover:text-white"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">Ask agy</span>
        </button>

        <button
          onClick={fetchData}
          title="Refresh data"
          aria-label="Refresh data"
          className="hidden sm:grid h-7 w-7 place-items-center rounded-md border border-hair text-ink-2 transition-colors hover:border-hair-strong hover:bg-card-hover hover:text-white"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
        </button>

        <a
          href="/api/export/csv"
          title="Export CSV"
          aria-label="Export CSV"
          className="hidden sm:flex h-7 items-center justify-center gap-1.5 rounded-md border border-hair px-2 text-[11.5px] text-ink-2 transition-colors hover:border-hair-strong hover:bg-card-hover hover:text-white"
        >
          <span>Export</span>
        </a>

        <button
          onClick={() => setIsAddModalOpen(true)}
          aria-label="Add drive"
          className="h-7 w-7 md:w-auto md:px-[9px] flex items-center justify-center gap-1.5 rounded-md border border-white/25 bg-[#ededed] text-[12px] font-semibold text-black transition-colors hover:bg-white"
        >
          <Plus className="w-3 h-3 stroke-[2.6]" />
          <span className="hidden md:inline">Add drive</span>
        </button>
      </header>

      <main className="flex-1 min-h-0 flex flex-col">
        {activeTab === 'kanban' && (
          <KanbanBoard
            placements={placements}
            onSelect={(p) => setSelectedPlacement(p)}
            onStatusChange={handleStatusChange}
          />
        )}

        {activeTab === 'table' && (
          <TableView
            placements={placements}
            onSelect={(p) => setSelectedPlacement(p)}
            onStatusChange={handleStatusChange}
          />
        )}

        {activeTab === 'analytics' && (
          <AnalyticsView metrics={metrics} profile={profile} />
        )}
      </main>

      {/* Detail slide-over */}
      {selectedPlacement && (
        <PlacementDetail
          placement={selectedPlacement}
          onClose={() => setSelectedPlacement(null)}
          onStatusChange={handleStatusChange}
          onNotesUpdate={handleNotesUpdate}
          onDelete={handleDelete}
        />
      )}

      {/* Add placement modal */}
      {isAddModalOpen && (
        <AddPlacementModal
          onClose={() => setIsAddModalOpen(false)}
          onAdd={handleAddPlacement}
          onRunAgent={handleRunAgent}
        />
      )}

      <AgentDrawer
        open={assistantOpen}
        request={agentRequest}
        onClose={() => setAssistantOpen(false)}
        onPipelineRefresh={fetchData}
      />

      {/* Desktop status bar */}
      <footer className="hidden md:flex h-[26px] flex-none items-center gap-2 px-[18px] border-t border-hair text-[10.5px] text-ink-4">
        <span>Evaluate notices with</span>
        <code className="font-mono text-[10px] text-ink-3 bg-[#0b0b0d] border border-hair rounded px-1.5 py-px">
          agy /placement &lt;message&gt;
        </code>
        <div className="ml-auto flex items-center gap-2.5">
          <span className="w-1 h-1 rounded-full bg-ok" />
          <span className="font-mono">data/applications.md</span>
          <span>·</span>
          <span>sqlite in sync</span>
        </div>
      </footer>

      {/* Mobile view tabs */}
      <nav className="md:hidden h-[54px] flex-none flex border-t border-hair bg-canvas" aria-label="Views">
        {VIEWS.map(({ id, label, Icon }) => (
          <button
            key={id}
            onClick={() => switchTab(id)}
            aria-current={activeTab === id ? 'page' : undefined}
            className={`flex-1 flex flex-col items-center justify-center gap-1 text-[9.5px] tracking-[0.02em] ${
              activeTab === id ? 'text-white' : 'text-ink-4'
            }`}
          >
            <Icon className="w-4 h-4" />
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}
