import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  OnboardingStatus,
  Placement,
  ResumeAssistantMessage,
  ResumeBundle,
  ResumeRecord,
} from '../types';
import {
  createResume,
  deleteResumeRecord,
  fetchLatestResume,
  fetchResume,
  fetchResumes,
  streamImportResumeFromProfile,
  updateResume,
  uploadFiles,
  uploadResumePDF,
} from '../lib/api';
import { compileToPDF, compileToSVG, warmupTypst } from '../lib/typstCompiler';
import { ResumeCodeEditor } from './resumes/ResumeCodeEditor';
import { ResumeAssistantAside } from './resumes/ResumeAssistantAside';
import { Banner, Button, ConfirmDialog, Drawer, InlineActionError, Modal, useToast } from '../ui';
import {
  AlertTriangle, Check, ChevronDown, Copy, Download, FileCode2, FileText,
  Loader2, Plus, Save, Sparkles, Star, Trash2, Upload, X, ZoomIn, ZoomOut,
} from 'lucide-react';

interface Props {
  requestedResumeId?: number | null;
  placements: Placement[];
  onboardingStatus: OnboardingStatus | null;
}

export const ResumeEditorView: React.FC<Props> = ({
  requestedResumeId,
  placements,
  onboardingStatus,
}) => {
  const { push } = useToast();

  const [resumes, setResumes] = useState<ResumeRecord[]>([]);
  const [activeResume, setActiveResume] = useState<ResumeRecord | null>(null);
  const [source, setSource] = useState('');
  const [savedSource, setSavedSource] = useState('');
  const [messages, setMessages] = useState<ResumeAssistantMessage[]>([]);
  const [loading, setLoading] = useState(true);

  const [svgs, setSvgs] = useState<string[]>([]);
  const [pageCount, setPageCount] = useState(0);
  const [compileMs, setCompileMs] = useState<number | null>(null);
  const [compiling, setCompiling] = useState(false);
  const [compileError, setCompileError] = useState('');
  const [zoom, setZoom] = useState<'fit' | 75 | 100 | 125>('fit');

  const [saving, setSaving] = useState(false);
  const [saveSucceeded, setSaveSucceeded] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportSucceeded, setExportSucceeded] = useState(false);
  const [actionError, setActionError] = useState('');
  const [asideOpen, setAsideOpen] = useState(true);
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 767px)').matches : false,
  );
  const saveTimerRef = useRef<number | null>(null);
  const exportTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 767px)');
    const onChange = () => setIsMobile(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => {
      mq.removeEventListener('change', onChange);
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      if (exportTimerRef.current !== null) window.clearTimeout(exportTimerRef.current);
    };
  }, []);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameVal, setRenameVal] = useState('');
  const [undoStack, setUndoStack] = useState<string[]>([]);

  const [importing, setImporting] = useState(false);
  const [importStatus, setImportStatus] = useState('');
  const [importError, setImportError] = useState('');
  const [pasteSource, setPasteSource] = useState('');
  const [newName, setNewName] = useState('');

  const [splitPct, setSplitPct] = useState(48);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const compileSeqRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const dirty = source !== savedSource;

  const targetPlacement = useMemo(() => {
    if (!activeResume?.placement_id) return null;
    return placements.find((p) => p.id === activeResume.placement_id) || null;
  }, [activeResume?.placement_id, placements]);

  const applyBundle = useCallback((bundle: ResumeBundle) => {
    setActiveResume(bundle.resume);
    setSource(bundle.source_content || '');
    setSavedSource(bundle.source_content || '');
    setMessages(bundle.assistant_messages || []);
    setRenameVal(bundle.resume.name);
    setUndoStack([]);
    setCompileError('');
  }, []);

  const refreshList = useCallback(async () => {
    try {
      const list = await fetchResumes();
      setResumes(list || []);
    } catch {
      // Ignore transient list errors.
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void warmupTypst().catch(() => undefined);

    (async () => {
      setLoading(true);
      try {
        const [list, bundle] = await Promise.all([
          fetchResumes().catch(() => [] as ResumeRecord[]),
          requestedResumeId ? fetchResume(requestedResumeId) : fetchLatestResume(),
        ]);
        if (cancelled) return;
        setResumes(list || []);
        if (bundle) {
          applyBundle(bundle);
        } else {
          setActiveResume(null);
          setSource('');
          setSavedSource('');
          setMessages([]);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          push(err instanceof Error ? err.message : 'Could not load resumes.', 'error');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [requestedResumeId, applyBundle, push]);

  useEffect(() => {
    if (!activeResume) {
      setSvgs([]);
      setPageCount(0);
      setCompileMs(null);
      return;
    }
    if (!source.trim()) {
      setSvgs([]);
      setPageCount(0);
      setCompileError('');
      return;
    }

    const seq = ++compileSeqRef.current;
    setCompiling(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await compileToSVG(source);
        if (seq !== compileSeqRef.current) return;
        setSvgs(res.svgs);
        setPageCount(res.pageCount);
        setCompileMs(res.durationMs);
        setCompileError('');
      } catch (err: unknown) {
        if (seq !== compileSeqRef.current) return;
        setCompileError(err instanceof Error ? err.message : 'Typst compilation error.');
      } finally {
        if (seq === compileSeqRef.current) {
          setCompiling(false);
        }
      }
    }, 200);

    return () => window.clearTimeout(timer);
  }, [source, activeResume?.id]);

  const handleSelectResume = async (id: number) => {
    setSwitcherOpen(false);
    if (activeResume?.id === id) return;
    try {
      const bundle = await fetchResume(id);
      applyBundle(bundle);
      window.location.hash = `#resumes?resume=${id}`;
    } catch (err: unknown) {
      push(err instanceof Error ? err.message : 'Failed to switch resume.', 'error');
    }
  };

  const handleSave = useCallback(async () => {
    if (!activeResume || saving) return;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    setSaving(true);
    setSaveSucceeded(false);
    setActionError('');
    try {
      let latestPageCount = pageCount;
      let status = compileError ? 'error' : 'success';
      let log = compileError;
      let compiledPdf: Uint8Array | null = null;

      try {
        const pdfRes = await compileToPDF(source);
        compiledPdf = pdfRes.pdf;
        latestPageCount = pdfRes.pageCount;
        status = 'success';
        log = '';
      } catch (err: unknown) {
        status = 'error';
        log = err instanceof Error ? err.message : 'PDF compile error';
      }

      const bundle = await updateResume(activeResume.id, {
        source_content: source,
        page_count: latestPageCount,
        compile_status: status,
        compile_log: log,
      });
      setActiveResume(bundle.resume);
      setSavedSource(source);

      if (compiledPdf) {
        const withPdf = await uploadResumePDF(activeResume.id, compiledPdf, latestPageCount);
        setActiveResume(withPdf);
      }

      await refreshList();
      setSaveSucceeded(true);
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        setSaveSucceeded(false);
      }, 600);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Failed to save resume.');
    } finally {
      setSaving(false);
    }
  }, [activeResume, saving, source, pageCount, compileError, refreshList]);

  const handleDownloadPDF = async () => {
    if (!activeResume || exportingPdf) return;
    if (exportTimerRef.current !== null) {
      window.clearTimeout(exportTimerRef.current);
      exportTimerRef.current = null;
    }
    setExportingPdf(true);
    setExportSucceeded(false);
    setActionError('');
    try {
      if (dirty) {
        await updateResume(activeResume.id, { source_content: source });
        setSavedSource(source);
      }
      const pdfRes = await compileToPDF(source);
      const updated = await uploadResumePDF(activeResume.id, pdfRes.pdf, pdfRes.pageCount);
      setActiveResume(updated);
      setPageCount(pdfRes.pageCount);
      await refreshList();

      const link = document.createElement('a');
      link.href = `/api/resumes/${activeResume.id}/pdf?download=1&t=${Date.now()}`;
      link.download = `${activeResume.slug}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setExportSucceeded(true);
      exportTimerRef.current = window.setTimeout(() => {
        exportTimerRef.current = null;
        setExportSucceeded(false);
      }, 600);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Failed to compile PDF.');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleCreateQuick = async (mode: 'profile' | 'template' | 'clone') => {
    setImportError('');
    setImporting(true);
    try {
      const bundle = await createResume({
        mode,
        name: newName.trim() || undefined,
        clone_from_id: mode === 'clone' ? activeResume?.id : undefined,
      });
      applyBundle(bundle);
      setNewName('');
      setNewModalOpen(false);
      await refreshList();
      window.location.hash = `#resumes?resume=${bundle.resume.id}`;
      push(`Created "${bundle.resume.name}".`, 'success');
    } catch (err: unknown) {
      setImportError(err instanceof Error ? err.message : 'Failed to create resume.');
    } finally {
      setImporting(false);
    }
  };

  const handleImportWithAgy = async (opts: { rawSource?: string; file?: File; setAsMaster?: boolean }) => {
    setImportError('');
    setImporting(true);
    setImportStatus('Preparing import…');
    try {
      let attachment;
      let rawSource = opts.rawSource;

      if (opts.file) {
        const ext = opts.file.name.toLowerCase();
        if (ext.endsWith('.typ')) {
          const text = await opts.file.text();
          const bundle = await createResume({
            mode: 'raw',
            name: newName.trim() || opts.file.name.replace(/\.typ$/i, ''),
            source_content: text,
            is_master: opts.setAsMaster,
          });
          applyBundle(bundle);
          setNewModalOpen(false);
          await refreshList();
          window.location.hash = `#resumes?resume=${bundle.resume.id}`;
          push('Imported .typ file.', 'success');
          return;
        }
        if (ext.endsWith('.tex') || ext.endsWith('.md') || ext.endsWith('.txt')) {
          rawSource = await opts.file.text();
        } else {
          setImportStatus('Uploading resume file…');
          const uploaded = await uploadFiles([opts.file]);
          attachment = uploaded[0];
        }
      }

      await streamImportResumeFromProfile(
        {
          attachment,
          raw_source: rawSource,
          name: newName.trim() || undefined,
          set_as_master: opts.setAsMaster,
        },
        {
          onEvent: (event, data) => {
            if (event === 'status' && data?.message) {
              setImportStatus(String(data.message));
            } else if (event === 'tool' && data?.name) {
              setImportStatus(`Pops running ${String(data.name)}…`);
            } else if (event === 'imported_resume' && data?.resume) {
              applyBundle({
                resume: data.resume,
                source_content: data.source_content || '',
                assistant_messages: [],
              });
              setNewModalOpen(false);
              setPasteSource('');
              setNewName('');
              void refreshList();
              window.location.hash = `#resumes?resume=${data.resume.id}`;
              push('Imported Master Resume into ats-classic Typst.', 'success');
            } else if (event === 'error' && data?.message) {
              setImportError(String(data.message));
            } else if (event === 'done' && data?.status === 'error' && data?.error) {
              setImportError(String(data.error));
            }
          },
        },
      );
    } catch (err: unknown) {
      setImportError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setImporting(false);
      setImportStatus('');
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeResume || !renameVal.trim()) {
      setRenaming(false);
      return;
    }
    try {
      const bundle = await updateResume(activeResume.id, { name: renameVal.trim() });
      setActiveResume(bundle.resume);
      setRenaming(false);
      await refreshList();
      push('Renamed resume.', 'success');
    } catch (err: unknown) {
      push(err instanceof Error ? err.message : 'Rename failed.', 'error');
    }
  };

  const handleToggleMaster = async () => {
    if (!activeResume) return;
    try {
      const bundle = await updateResume(activeResume.id, { is_master: !activeResume.is_master });
      setActiveResume(bundle.resume);
      await refreshList();
      push(bundle.resume.is_master ? 'Marked as Master Resume.' : 'Unmarked Master Resume.', 'success');
    } catch (err: unknown) {
      push(err instanceof Error ? err.message : 'Could not update master flag.', 'error');
    }
  };

  const handleDeleteConfirmed = async () => {
    setConfirmDeleteOpen(false);
    if (!activeResume) return;
    try {
      await deleteResumeRecord(activeResume.id);
      const list = await fetchResumes();
      setResumes(list);
      if (list.length > 0) {
        const next = await fetchResume(list[0].id);
        applyBundle(next);
        window.location.hash = `#resumes?resume=${next.resume.id}`;
      } else {
        setActiveResume(null);
        setSource('');
        setSavedSource('');
        setMessages([]);
      }
      push('Resume deleted.', 'success');
    } catch (err: unknown) {
      push(err instanceof Error ? err.message : 'Failed to delete resume.', 'error');
    }
  };

  const handleApplyProposedSource = (proposed: string) => {
    setUndoStack((prev) => [...prev.slice(-9), source]);
    setSource(proposed);
    push('Applied proposal to editor. Press Cmd/Ctrl+S to save.', 'info');
  };

  const handleRevertLastApply = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setSource(prev);
    push('Reverted last applied edit.', 'info');
  };

  const startSplitDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    const container = splitContainerRef.current;
    if (!container) return;
    const onMove = (ev: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((ev.clientX - rect.left) / rect.width) * 100;
      setSplitPct(Math.max(28, Math.min(72, Math.round(pct))));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center bg-canvas text-ink-3">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        <span className="text-[12.5px]">Loading Resume Studio…</span>
      </div>
    );
  }

  function renderNewModal() {
    return (
      <Modal
        open={newModalOpen}
        onClose={() => { if (!importing) setNewModalOpen(false); }}
        closeOnBackdrop={!importing}
        closeOnEscape={!importing}
        ariaLabel="New or import resume"
        zClass="z-modal"
        panelClassName="w-full max-w-[540px] rounded-sheet border border-hair-strong bg-panel overflow-hidden shadow-2xl"
      >
          <div className="flex h-12 items-center justify-between border-b border-hair px-4">
            <span className="text-[13.5px] font-semibold text-ink">New or Import Resume</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              iconOnly
              disabled={importing}
              onClick={() => setNewModalOpen(false)}
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>

          <div className="space-y-4 p-4">
            <div>
              <label className="mb-1.5 block text-[10.5px] font-medium uppercase tracking-[0.06em] text-ink-3">
                Resume name (optional)
              </label>
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g., Master Resume, Backend Focus"
                className="h-9 w-full rounded-control border border-hair bg-canvas px-3 text-[12.5px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong focus:bg-card"
              />
            </div>

            {importError && <Banner tone="error">{importError}</Banner>}
            {importing && (
              <div className="flex items-center gap-2 rounded-control border border-hair-strong bg-card px-3 py-2 text-[12px] text-ink-2">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>{importStatus || 'Processing…'}</span>
              </div>
            )}

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                disabled={importing}
                onClick={() => void handleCreateQuick('profile')}
                className="rounded-card border border-hair bg-card px-3 py-2.5 text-left hover:border-hair-strong hover:bg-card-hover disabled:opacity-40 transition-colors"
              >
                <div className="text-[12.5px] font-medium text-ink">From profile.json</div>
                <div className="mt-0.5 text-[11px] text-ink-3">Deterministic ats-classic</div>
              </button>

              <button
                type="button"
                disabled={importing}
                onClick={() => void handleCreateQuick('template')}
                className="rounded-card border border-hair bg-card px-3 py-2.5 text-left hover:border-hair-strong hover:bg-card-hover disabled:opacity-40 transition-colors"
              >
                <div className="text-[12.5px] font-medium text-ink">Blank ats-classic</div>
                <div className="mt-0.5 text-[11px] text-ink-3">Starter Typst template</div>
              </button>

              {activeResume && (
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => void handleCreateQuick('clone')}
                  className="rounded-card border border-hair bg-card px-3 py-2.5 text-left hover:border-hair-strong hover:bg-card-hover disabled:opacity-40 transition-colors"
                >
                  <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-ink">
                    <Copy className="h-3.5 w-3.5" />
                    Clone current
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-ink-3">{activeResume.name}</div>
                </button>
              )}

              {onboardingStatus?.resume?.exists && (
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => void handleImportWithAgy({ setAsMaster: false })}
                  className="rounded-card border border-hair bg-card px-3 py-2.5 text-left hover:border-hair-strong hover:bg-card-hover disabled:opacity-40 transition-colors"
                >
                  <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-ink">
                    <Sparkles className="h-3.5 w-3.5" />
                    Import uploaded PDF
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-ink-3">
                    {onboardingStatus.resume.name || 'Via Pops'}
                  </div>
                </button>
              )}
            </div>

            <div className="border-t border-hair pt-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-medium text-ink-2">
                  Upload .typ, .tex, .pdf, or .md file
                </span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".typ,.tex,.pdf,.md,.txt"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleImportWithAgy({ file });
                    e.target.value = '';
                  }}
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={importing}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload className="h-3 w-3" />
                  Choose file…
                </Button>
              </div>
            </div>

            <div className="border-t border-hair pt-3">
              <label className="mb-1.5 block text-[12px] font-medium text-ink-2">
                Or paste LaTeX (.tex) / Markdown to convert via Pops
              </label>
              <textarea
                rows={4}
                value={pasteSource}
                onChange={(e) => setPasteSource(e.target.value)}
                placeholder="Paste your .tex or resume text here…"
                className="w-full rounded-control border border-hair bg-canvas p-2.5 font-mono text-[11.5px] text-ink placeholder:text-ink-4 outline-none focus:border-hair-strong focus:bg-card"
              />
              <div className="mt-2.5 flex justify-end">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={importing || !pasteSource.trim()}
                  onClick={() => void handleImportWithAgy({ rawSource: pasteSource })}
                >
                  <Sparkles className="h-3 w-3" />
                  Convert to Typst
                </Button>
              </div>
            </div>
          </div>
      </Modal>
    );
  }

  if (!activeResume) {
    const hasUploadedPdf = Boolean(onboardingStatus?.resume?.exists);
    return (
      <div className="flex flex-1 items-center justify-center overflow-y-auto bg-canvas p-6">
        <div className="w-full max-w-[600px] rounded-sheet border border-hair-strong bg-panel p-6">
          <div className="flex items-center gap-3">
            <div className="grid h-9 w-9 place-items-center rounded-card border border-hair-strong bg-card text-ink">
              <FileCode2 className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-ink">Resume Studio</h2>
              <p className="text-[12px] text-ink-3">
                Offline Typst editor &amp; live WASM PDF compiler using New Computer Modern.
              </p>
            </div>
          </div>

          {importError && (
            <div className="mt-4">
              <Banner tone="error">{importError}</Banner>
            </div>
          )}
          {importing && (
            <div className="mt-4 flex items-center gap-2 rounded-control border border-hair-strong bg-card px-3 py-2.5 text-[12px] text-ink-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>{importStatus || 'Working…'}</span>
            </div>
          )}

          <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {hasUploadedPdf && (
              <button
                type="button"
                disabled={importing}
                onClick={() => void handleImportWithAgy({ setAsMaster: true })}
                className="sm:col-span-2 flex items-center justify-between rounded-card border border-transparent bg-[var(--btn-primary-bg)] px-4 py-3 text-left text-[var(--btn-primary-fg)] transition-colors hover:bg-[var(--btn-primary-hover)] disabled:opacity-50"
              >
                <div>
                  <div className="text-[13px] font-semibold">Import from Uploaded Resume PDF (Pops)</div>
                  <div className="mt-0.5 text-[11.5px] text-canvas/70">
                    Converts {onboardingStatus?.resume?.name || 'your uploaded PDF'} into ats-classic Typst while preserving links &amp; metrics.
                  </div>
                </div>
                <Sparkles className="h-4 w-4 shrink-0" />
              </button>
            )}

            <button
              type="button"
              disabled={importing}
              onClick={() => void handleCreateQuick('profile')}
              className="flex flex-col items-start rounded-card border border-hair-strong bg-card px-4 py-3 text-left transition-colors hover:bg-card-hover disabled:opacity-50"
            >
              <div className="text-[12.5px] font-semibold text-ink">Generate from profile.json</div>
              <div className="mt-1 text-[11.5px] text-ink-3">
                Instant deterministic ats-classic Typst resume from your profile &amp; cv.md.
              </div>
            </button>

            <button
              type="button"
              disabled={importing}
              onClick={() => void handleCreateQuick('template')}
              className="flex flex-col items-start rounded-card border border-hair bg-card px-4 py-3 text-left transition-colors hover:border-hair-strong hover:bg-card-hover disabled:opacity-50"
            >
              <div className="text-[12.5px] font-semibold text-ink">Blank ats-classic Template</div>
              <div className="mt-1 text-[11.5px] text-ink-3">
                Start from the clean single-page New Computer Modern template.
              </div>
            </button>
          </div>

          <div className="mt-5 flex items-center justify-between border-t border-hair pt-4">
            <span className="text-[11.5px] text-ink-3">Or import a .typ, .tex, .md, or .pdf file</span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={importing}
              onClick={() => setNewModalOpen(true)}
            >
              <Upload className="h-3 w-3" />
              Import file / LaTeX
            </Button>
          </div>
        </div>
        {renderNewModal()}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-canvas">
      {/* Studio Toolbar */}
      <div className="flex h-11 flex-none flex-wrap items-center gap-2 border-b border-hair bg-panel px-3.5">
        <div className="relative">
          <button
            type="button"
            onClick={() => setSwitcherOpen((v) => !v)}
            className="flex h-7 max-w-[260px] items-center gap-2 rounded-control border border-hair-strong bg-card px-2.5 text-[12px] text-ink hover:bg-card-hover transition-colors"
          >
            {activeResume.is_master && (
              <span className="rounded bg-info-bg border border-info-line px-1.5 py-px font-mono text-[9.5px] font-semibold uppercase text-info">
                Master
              </span>
            )}
            <span className="truncate font-medium">{activeResume.name}</span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-3" />
          </button>

          {switcherOpen && (
            <>
              <div className="fixed inset-0 z-dropdown" onClick={() => setSwitcherOpen(false)} />
              <div className="absolute left-0 top-full z-modal mt-1 w-[320px] rounded-card border border-hair-strong bg-panel p-1.5 shadow-2xl">
                <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-[0.07em] text-ink-4">
                  Saved Resumes ({resumes.length})
                </div>
                <div className="max-h-[280px] overflow-y-auto space-y-0.5">
                  {resumes.map((r) => {
                    const selected = r.id === activeResume.id;
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => void handleSelectResume(r.id)}
                        className={`flex w-full items-center justify-between gap-2 rounded-control px-2.5 py-2 text-left text-[12px] transition-colors ${
                          selected
                            ? 'bg-elevated text-ink font-medium'
                            : 'text-ink-2 hover:bg-card-hover hover:text-ink'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            {r.is_master && <Star className="h-3 w-3 shrink-0 fill-warn text-warn" />}
                            <span className="truncate">{r.name}</span>
                          </div>
                          <div className="mt-0.5 flex items-center gap-2 font-mono text-[10.5px] text-ink-3">
                            <span>{r.page_count > 0 ? `${r.page_count}p` : 'draft'}</span>
                            {r.company_name && <span className="truncate">· {r.company_name}</span>}
                          </div>
                        </div>
                        {selected && <Check className="h-3.5 w-3.5 shrink-0 text-ok" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>

        {renaming ? (
          <form onSubmit={handleRenameSubmit} className="flex items-center gap-1">
            <input
              autoFocus
              value={renameVal}
              onChange={(e) => setRenameVal(e.target.value)}
              onBlur={() => setRenaming(false)}
              className="h-7 w-44 rounded-control border border-hair-strong bg-card px-2 text-[12px] text-ink outline-none"
            />
          </form>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setRenameVal(activeResume.name);
              setRenaming(true);
            }}
            className="hidden sm:inline-flex"
          >
            Rename
          </Button>
        )}

        <button
          type="button"
          onClick={() => void handleToggleMaster()}
          title={activeResume.is_master ? 'Master Resume' : 'Set as Master Resume'}
          className={`hidden md:inline-flex h-7 items-center gap-1 rounded-control border px-2 text-[11px] transition-colors ${
            activeResume.is_master
              ? 'border-warn-line bg-warn-bg text-warn'
              : 'border-hair text-ink-3 hover:border-hair-strong hover:text-ink'
          }`}
        >
          <Star className={`h-3 w-3 ${activeResume.is_master ? 'fill-warn' : ''}`} />
          <span>{activeResume.is_master ? 'Master' : 'Set Master'}</span>
        </button>

        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => {
            setImportError('');
            setNewModalOpen(true);
          }}
        >
          <Plus className="h-3 w-3" />
          <span className="hidden sm:inline">New / Import</span>
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          iconOnly
          onClick={() => setConfirmDeleteOpen(true)}
          title="Delete resume"
          aria-label="Delete resume"
          className="hover:text-bad hover:bg-bad-bg"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>

        <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
          <div className="hidden lg:flex items-center gap-2 font-mono text-[11px]">
            <span className={dirty ? 'text-warn' : 'text-ink-4'}>
              {dirty ? 'unsaved' : 'saved'}
            </span>
            {compiling ? (
              <span className="flex items-center gap-1 text-ink-3">
                <Loader2 className="h-3 w-3 animate-spin" />
                compiling
              </span>
            ) : pageCount > 0 ? (
              <span
                className={`rounded-control border px-1.5 py-0.5 text-[10.5px] ${
                  pageCount === 1
                    ? 'border-ok-line bg-ok-bg text-ok'
                    : 'border-warn-line bg-warn-bg text-warn'
                }`}
                title={pageCount > 1 ? 'Exceeds 1 page — tighten bullets or margins' : 'Fits on 1 page'}
              >
                {pageCount} {pageCount === 1 ? 'page' : 'pages'}
                {compileMs !== null ? ` · ${compileMs}ms` : ''}
              </span>
            ) : null}
          </div>

          <a
            href={`/api/resumes/${activeResume.id}/source`}
            download={`${activeResume.slug}.typ`}
            title="Download .typ source"
            className="hidden sm:inline-flex h-7 items-center gap-1 rounded-control border border-hair px-2 text-[11px] text-ink-2 hover:border-hair-strong hover:text-ink transition-colors"
          >
            <FileText className="h-3 w-3" />
            <span>.typ</span>
          </a>

          <InlineActionError error={actionError} />

          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={saving}
            succeeded={saveSucceeded}
            onClick={() => void handleSave()}
          >
            <Save className="h-3 w-3" />
            <span>Save</span>
          </Button>

          <Button
            type="button"
            variant="primary"
            size="sm"
            loading={exportingPdf}
            succeeded={exportSucceeded}
            disabled={Boolean(compileError)}
            onClick={() => void handleDownloadPDF()}
          >
            <Download className="h-3 w-3" />
            <span>Download PDF</span>
          </Button>

          <Button
            type="button"
            variant={asideOpen ? 'secondary' : 'ghost'}
            size="sm"
            onClick={() => setAsideOpen((v) => !v)}
            className={asideOpen ? 'bg-elevated' : ''}
          >
            <Sparkles className="h-3 w-3" />
            <span className="hidden md:inline">Assistant</span>
          </Button>
        </div>
      </div>

      {/* Main 3-pane Studio Area */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div
          ref={splitContainerRef}
          className="flex min-w-0 flex-1 flex-col lg:flex-row overflow-hidden"
        >
          <div
            style={{ '--split-pct': `${splitPct}%` } as React.CSSProperties}
            className="h-1/2 lg:h-full w-full lg:w-[var(--split-pct)] shrink-0 overflow-hidden border-b lg:border-b-0 border-hair"
          >
            <ResumeCodeEditor
              value={source}
              onChange={setSource}
              onSave={() => void handleSave()}
            />
          </div>

          <div
            role="separator"
            aria-orientation="vertical"
            onMouseDown={startSplitDrag}
            className="hidden lg:block w-1 shrink-0 cursor-col-resize bg-hair hover:bg-hair-strong transition-colors"
          />

          <div className="flex min-w-0 flex-1 flex-col bg-canvas overflow-hidden">
            <div className="flex h-9 flex-none items-center justify-between border-b border-hair bg-panel px-3 text-[11px] text-ink-3">
              <div className="flex items-center gap-2">
                <span className="font-medium text-ink-2">Live Typst Preview</span>
                {pageCount > 1 && (
                  <span className="inline-flex items-center gap-1 text-warn">
                    <AlertTriangle className="h-3 w-3" />
                    Spans {pageCount} pages
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1">
                {(['fit', 75, 100, 125] as const).map((z) => (
                  <button
                    key={String(z)}
                    type="button"
                    onClick={() => setZoom(z)}
                    className={`rounded-control px-1.5 py-0.5 font-mono text-[10.5px] transition-colors ${
                      zoom === z ? 'bg-elevated text-ink font-medium' : 'text-ink-3 hover:text-ink'
                    }`}
                  >
                    {z === 'fit' ? 'Fit' : `${z}%`}
                  </button>
                ))}
                <button
                  type="button"
                  aria-label="Zoom out"
                  onClick={() => setZoom((z) => (z === 125 ? 100 : 75))}
                  className="p-1 text-ink-3 hover:text-ink"
                >
                  <ZoomOut className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  aria-label="Zoom in"
                  onClick={() => setZoom((z) => (z === 75 ? 100 : 125))}
                  className="p-1 text-ink-3 hover:text-ink"
                >
                  <ZoomIn className="h-3 w-3" />
                </button>
              </div>
            </div>

            {compileError && (
              <div className="flex-none border-b border-bad-line bg-bad-bg px-3.5 py-2 font-mono text-[11px] text-bad whitespace-pre-wrap">
                {compileError}
              </div>
            )}

            <div className="min-h-0 flex-1 overflow-auto p-4 sm:p-6">
              {svgs.length === 0 && !compiling && !compileError && (
                <div className="flex h-full items-center justify-center text-[12px] text-ink-3">
                  Write Typst on the left to preview…
                </div>
              )}

              <div className="mx-auto flex flex-col items-center gap-5">
                {svgs.map((svg, idx) => (
                  <div
                    key={idx}
                    style={{
                      width:
                        zoom === 'fit'
                          ? 'min(100%, 660px)'
                          : `${Math.round((596 * zoom) / 100)}px`,
                    }}
                    className={`overflow-hidden rounded-[4px] border border-hair-strong bg-white shadow-2xl transition-opacity ${
                      compileError ? 'opacity-45' : 'opacity-100'
                    }`}
                  >
                    <div
                      className="typst-svg-page [&>svg]:block [&>svg]:h-auto [&>svg]:w-full"
                      dangerouslySetInnerHTML={{ __html: svg }}
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {asideOpen && !isMobile && (
          <div className="w-[310px] xl:w-[340px] shrink-0 hidden md:flex flex-col overflow-hidden">
            <ResumeAssistantAside
              resume={activeResume}
              currentSource={source}
              messages={messages}
              targetPlacement={targetPlacement}
              onMessagesChange={setMessages}
              onApplyProposedSource={handleApplyProposedSource}
              canRevert={undoStack.length > 0}
              onRevertLastApply={handleRevertLastApply}
              onClose={() => setAsideOpen(false)}
            />
          </div>
        )}
      </div>

      <Drawer
        open={asideOpen && isMobile}
        onClose={() => setAsideOpen(false)}
        ariaLabel="Resume assistant"
        zClass="z-sheet"
        panelClassName="h-full w-full max-w-[360px]"
      >
        <ResumeAssistantAside
          resume={activeResume}
          currentSource={source}
          messages={messages}
          targetPlacement={targetPlacement}
          onMessagesChange={setMessages}
          onApplyProposedSource={handleApplyProposedSource}
          canRevert={undoStack.length > 0}
          onRevertLastApply={handleRevertLastApply}
          onClose={() => setAsideOpen(false)}
        />
      </Drawer>

      <ConfirmDialog
        open={confirmDeleteOpen}
        title={`Delete "${activeResume.name}"?`}
        body="This permanently removes the resume source and compiled PDF from your studio. This cannot be undone."
        confirmLabel="Delete resume"
        danger
        onClose={() => setConfirmDeleteOpen(false)}
        onConfirm={() => void handleDeleteConfirmed()}
      />

      {renderNewModal()}
    </div>
  );
};
