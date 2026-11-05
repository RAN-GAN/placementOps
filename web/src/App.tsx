import React, { useState, useEffect } from 'react';
import { Placement, PlacementMetrics, CandidateProfile, PlacementStatus } from './types';
import { KanbanBoard } from './components/KanbanBoard';
import { TableView } from './components/TableView';
import { AnalyticsView } from './components/AnalyticsView';
import { PlacementDetail } from './components/PlacementDetail';
import { AddPlacementModal } from './components/AddPlacementModal';
import { 
  Kanban, 
  Table, 
  BarChart3, 
  Plus, 
  RefreshCw, 
  Terminal, 
  Database,
  Building2
} from 'lucide-react';

export default function App() {
  const [activeTab, setActiveTab] = useState<'kanban' | 'table' | 'analytics'>('kanban');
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
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  const fetchData = async () => {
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
        setProfile(data);
      }
    } catch (err) {
      console.error('Failed to fetch data from backend:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const handleStatusChange = async (id: number, newStatus: PlacementStatus) => {
    try {
      const res = await fetch(`/api/placements/${id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus, note: 'Status changed in Web Dashboard' }),
      });
      if (res.ok) {
        // Update local state immediately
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
      if (res.ok) {
        fetchData();
      }
    } catch (err) {
      console.error('Failed to add placement:', err);
    }
  };

  return (
    <div className="min-h-screen bg-catppuccin-base text-catppuccin-text flex flex-col">
      {/* Top Header Bar */}
      <header className="border-b border-catppuccin-surface0 bg-catppuccin-mantle/80 backdrop-blur sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          {/* Logo & Subtitle */}
          <div className="flex items-center gap-3">
            <span className="text-2xl">🎯</span>
            <div>
              <h1 className="font-bold text-base text-catppuccin-text flex items-center gap-2">
                Placement Tracker
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-catppuccin-mauve/20 text-catppuccin-mauve border border-catppuccin-mauve/30">
                  AGENT-READY
                </span>
              </h1>
              <p className="text-[11px] text-catppuccin-subtext">
                College recruitment evaluation & pipeline manager
              </p>
            </div>
          </div>

          {/* Navigation View Tabs */}
          <nav className="flex items-center bg-catppuccin-base p-1 rounded-xl border border-catppuccin-surface0">
            <button
              onClick={() => setActiveTab('kanban')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                activeTab === 'kanban'
                  ? 'bg-catppuccin-surface0 text-catppuccin-mauve shadow-sm font-semibold'
                  : 'text-catppuccin-subtext hover:text-catppuccin-text'
              }`}
            >
              <Kanban className="w-3.5 h-3.5" />
              <span>Pipeline</span>
            </button>
            <button
              onClick={() => setActiveTab('table')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                activeTab === 'table'
                  ? 'bg-catppuccin-surface0 text-catppuccin-mauve shadow-sm font-semibold'
                  : 'text-catppuccin-subtext hover:text-catppuccin-text'
              }`}
            >
              <Table className="w-3.5 h-3.5" />
              <span>Table</span>
            </button>
            <button
              onClick={() => setActiveTab('analytics')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                activeTab === 'analytics'
                  ? 'bg-catppuccin-surface0 text-catppuccin-mauve shadow-sm font-semibold'
                  : 'text-catppuccin-subtext hover:text-catppuccin-text'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>Analytics</span>
            </button>
          </nav>

          {/* Header Action Buttons */}
          <div className="flex items-center gap-2">
            <button
              onClick={fetchData}
              className="p-2 rounded-lg bg-catppuccin-base border border-catppuccin-surface0 hover:bg-catppuccin-surface0 text-catppuccin-subtext hover:text-catppuccin-text transition-colors"
              title="Refresh Data"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin text-catppuccin-mauve' : ''}`} />
            </button>

            <button
              onClick={() => setIsAddModalOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-catppuccin-mauve hover:bg-catppuccin-lavender text-catppuccin-base font-semibold text-xs transition-colors shadow-sm"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Drive</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content View */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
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

      {/* Detail Modal / Drawer */}
      {selectedPlacement && (
        <PlacementDetail
          placement={selectedPlacement}
          onClose={() => setSelectedPlacement(null)}
          onStatusChange={handleStatusChange}
          onNotesUpdate={handleNotesUpdate}
          onDelete={handleDelete}
        />
      )}

      {/* Add Placement Modal */}
      {isAddModalOpen && (
        <AddPlacementModal
          onClose={() => setIsAddModalOpen(false)}
          onAdd={handleAddPlacement}
        />
      )}

      {/* Footer Info */}
      <footer className="border-t border-catppuccin-surface0/60 py-3 text-center text-xs text-catppuccin-overlay0 flex items-center justify-center gap-4">
        <span className="flex items-center gap-1">
          <Terminal className="w-3.5 h-3.5 text-catppuccin-mauve" />
          Type <code className="text-catppuccin-text font-mono bg-catppuccin-surface0 px-1 py-0.5 rounded">/placement &lt;msg&gt;</code> in <b>agy</b> to evaluate notices
        </span>
        <span>•</span>
        <span className="flex items-center gap-1">
          <Database className="w-3.5 h-3.5 text-catppuccin-green" />
          Canonical storage: <code className="text-catppuccin-text font-mono">data/applications.md</code> &amp; <code className="text-catppuccin-text font-mono">reports/</code>
        </span>
      </footer>
    </div>
  );
}
