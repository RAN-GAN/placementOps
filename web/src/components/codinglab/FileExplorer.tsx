import React, { useMemo, useState } from 'react';
import {
  ChevronRight,
  ChevronDown,
  FileCode2,
  Folder,
  FolderOpen,
  FilePlus,
  FolderPlus,
  Pencil,
  Trash2,
  RefreshCw,
  Search,
  X,
  Check,
} from 'lucide-react';
import { FileNode } from './api';
import { getFileAccentClass } from './labUtils';

interface FileExplorerProps {
  files: FileNode[];
  activePath: string | null;
  onSelectFile: (path: string) => void;
  onCreateFile: (path: string) => Promise<void>;
  onCreateFolder: (path: string) => Promise<void>;
  onRename: (oldPath: string, newPath: string) => Promise<void>;
  onDelete: (path: string) => Promise<void>;
  onRefresh: () => void;
}

type InlineMode =
  | null
  | { type: 'new-file' }
  | { type: 'new-folder' }
  | { type: 'rename'; oldPath: string }
  | { type: 'delete'; targetPath: string };

function filterTree(nodes: FileNode[], q: string): FileNode[] {
  if (!q) return nodes;
  const out: FileNode[] = [];
  for (const node of nodes) {
    if (node.is_dir) {
      const children = filterTree(node.children || [], q);
      if (children.length > 0 || node.name.toLowerCase().includes(q)) {
        out.push({ ...node, children });
      }
    } else if (node.name.toLowerCase().includes(q) || node.path.toLowerCase().includes(q)) {
      out.push(node);
    }
  }
  return out;
}

export const FileExplorer: React.FC<FileExplorerProps> = ({
  files,
  activePath,
  onSelectFile,
  onCreateFile,
  onCreateFolder,
  onRename,
  onDelete,
  onRefresh,
}) => {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({ src: true });
  const [filterQ, setFilterQ] = useState('');
  const [inlineMode, setInlineMode] = useState<InlineMode>(null);
  const [draftValue, setDraftValue] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const visibleFiles = useMemo(
    () => filterTree(files, filterQ.trim().toLowerCase()),
    [files, filterQ],
  );

  const toggleDir = (path: string) => {
    setExpanded((prev) => ({ ...prev, [path]: !prev[path] }));
  };

  const openInline = (mode: InlineMode, initial = '') => {
    setInlineMode(mode);
    setDraftValue(initial);
  };

  const submitInline = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!inlineMode || submitting) return;
    const trimmed = draftValue.trim();

    if (inlineMode.type === 'delete') {
      setSubmitting(true);
      try {
        await onDelete(inlineMode.targetPath);
        setInlineMode(null);
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!trimmed) {
      setInlineMode(null);
      return;
    }

    setSubmitting(true);
    try {
      if (inlineMode.type === 'new-file') {
        await onCreateFile(trimmed);
      } else if (inlineMode.type === 'new-folder') {
        await onCreateFolder(trimmed);
      } else if (inlineMode.type === 'rename' && trimmed !== inlineMode.oldPath) {
        await onRename(inlineMode.oldPath, trimmed);
      }
      setInlineMode(null);
    } finally {
      setSubmitting(false);
    }
  };

  const renderNode = (node: FileNode, depth: number) => {
    const isOpen = filterQ.trim().length > 0 || !!expanded[node.path];
    const isActive = activePath === node.path;

    return (
      <div key={node.path}>
        <div
          role="button"
          tabIndex={0}
          onClick={() => (node.is_dir ? toggleDir(node.path) : onSelectFile(node.path))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              if (node.is_dir) toggleDir(node.path);
              else onSelectFile(node.path);
            }
          }}
          style={{ paddingLeft: `${10 + depth * 12}px` }}
          className={`group flex items-center gap-1.5 pr-1.5 py-[5px] text-[12px] select-none cursor-pointer transition-colors ${
            isActive
              ? 'bg-elevated text-ink font-medium'
              : 'text-ink-2 hover:bg-card-hover hover:text-ink'
          }`}
        >
          {node.is_dir ? (
            <>
              {isOpen ? (
                <ChevronDown className="w-3 h-3 text-ink-4 shrink-0" />
              ) : (
                <ChevronRight className="w-3 h-3 text-ink-4 shrink-0" />
              )}
              {isOpen ? (
                <FolderOpen className="w-3.5 h-3.5 text-accent shrink-0" />
              ) : (
                <Folder className="w-3.5 h-3.5 text-ink-3 shrink-0" />
              )}
            </>
          ) : (
            <>
              <span className="w-3 shrink-0" />
              <FileCode2 className={`w-3.5 h-3.5 shrink-0 ${getFileAccentClass(node.path)}`} />
            </>
          )}
          <span className="flex-1 truncate font-mono text-[11.5px]">{node.name}</span>
          <span className="hidden group-hover:flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              title="Rename"
              onClick={(e) => {
                e.stopPropagation();
                openInline({ type: 'rename', oldPath: node.path }, node.path);
              }}
              className="p-0.5 rounded hover:bg-overlay text-ink-4 hover:text-ink"
            >
              <Pencil className="w-2.5 h-2.5" />
            </button>
            <button
              type="button"
              title="Delete"
              onClick={(e) => {
                e.stopPropagation();
                openInline({ type: 'delete', targetPath: node.path });
              }}
              className="p-0.5 rounded hover:bg-bad-bg text-ink-4 hover:text-bad"
            >
              <Trash2 className="w-2.5 h-2.5" />
            </button>
          </span>
        </div>
        {node.is_dir && isOpen && node.children?.map((child) => renderNode(child, depth + 1))}
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full bg-panel select-none">
      {/* Header */}
      <div className="h-9 px-2.5 border-b border-hair flex items-center justify-between gap-1 shrink-0">
        <span className="text-[10.5px] font-medium uppercase tracking-[0.07em] text-ink-3 truncate">
          Explorer
        </span>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            title="New file"
            onClick={() => openInline({ type: 'new-file' }, 'src/')}
            className="h-6 w-6 rounded-control grid place-items-center hover:bg-card-hover text-ink-3 hover:text-ink transition-colors"
          >
            <FilePlus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="New folder"
            onClick={() => openInline({ type: 'new-folder' }, 'src/')}
            className="h-6 w-6 rounded-control grid place-items-center hover:bg-card-hover text-ink-3 hover:text-ink transition-colors"
          >
            <FolderPlus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Refresh files"
            onClick={onRefresh}
            className="h-6 w-6 rounded-control grid place-items-center hover:bg-card-hover text-ink-3 hover:text-ink transition-colors"
          >
            <RefreshCw className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Inline filter bar */}
      <div className="px-2 pt-2 pb-1 shrink-0">
        <div className="relative">
          <Search className="w-3 h-3 text-ink-4 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={filterQ}
            onChange={(e) => setFilterQ(e.target.value)}
            placeholder="Filter…"
            className="w-full h-7 pl-6 pr-6 rounded-control border border-hair bg-canvas text-[11.5px] text-ink placeholder:text-ink-4 focus:outline-none focus:border-accent transition-colors"
          />
          {filterQ && (
            <button
              type="button"
              onClick={() => setFilterQ('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-4 hover:text-ink"
              aria-label="Clear filter"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Inline create / rename / delete bar (replaces native browser prompts) */}
      {inlineMode && (
        <div className="mx-2 mt-1 mb-1 rounded-control border border-hair-strong bg-card p-2 space-y-1.5 shrink-0">
          {inlineMode.type === 'delete' ? (
            <>
              <div className="text-[11px] text-ink-2 leading-snug break-all">
                Delete <span className="font-mono text-ink">{inlineMode.targetPath}</span>?
              </div>
              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setInlineMode(null)}
                  className="px-2 py-0.5 rounded-control text-[11px] text-ink-3 hover:text-ink hover:bg-overlay"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void submitInline()}
                  className="px-2.5 py-0.5 rounded-control text-[11px] font-medium bg-bad-bg border border-bad-line text-bad hover:bg-bad/20"
                >
                  Delete
                </button>
              </div>
            </>
          ) : (
            <form onSubmit={(e) => void submitInline(e)} className="space-y-1.5">
              <div className="text-[10.5px] font-medium uppercase tracking-[0.05em] text-ink-4">
                {inlineMode.type === 'new-file'
                  ? 'New file'
                  : inlineMode.type === 'new-folder'
                    ? 'New folder'
                    : 'Rename path'}
              </div>
              <div className="flex items-center gap-1">
                <input
                  autoFocus
                  type="text"
                  value={draftValue}
                  onChange={(e) => setDraftValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setInlineMode(null);
                  }}
                  className="flex-1 min-w-0 h-6 px-2 rounded border border-hair-strong bg-canvas font-mono text-[11px] text-ink focus:outline-none focus:border-accent"
                />
                <button
                  type="submit"
                  disabled={submitting}
                  title="Confirm"
                  className="h-6 w-6 rounded grid place-items-center bg-elevated text-ok hover:bg-overlay shrink-0"
                >
                  <Check className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => setInlineMode(null)}
                  title="Cancel"
                  className="h-6 w-6 rounded grid place-items-center text-ink-4 hover:text-ink hover:bg-overlay shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* Tree */}
      <div className="flex-1 overflow-y-auto py-1.5 space-y-[1px]">
        {visibleFiles.length === 0 ? (
          <div className="px-3 py-6 text-center text-[11.5px] text-ink-4">
            {filterQ ? 'No matching files.' : 'No workspace files yet.'}
          </div>
        ) : (
          visibleFiles.map((node) => renderNode(node, 0))
        )}
      </div>
    </div>
  );
};
