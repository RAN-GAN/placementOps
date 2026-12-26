import React, { useState } from 'react';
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
} from 'lucide-react';
import { FileNode } from './api';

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

  const toggleDir = (path: string) => {
    setExpanded((prev) => ({ ...prev, [path]: !prev[path] }));
  };

  const handleNewFile = async () => {
    const p = window.prompt('New file path (relative to workspace):', 'src/newFile.js');
    if (p && p.trim()) {
      await onCreateFile(p.trim());
    }
  };

  const handleNewFolder = async () => {
    const p = window.prompt('New folder path (relative to workspace):', 'src/helpers');
    if (p && p.trim()) {
      await onCreateFolder(p.trim());
    }
  };

  const handleRenameNode = async (e: React.MouseEvent, node: FileNode) => {
    e.stopPropagation();
    const next = window.prompt('Rename / move to:', node.path);
    if (next && next.trim() && next.trim() !== node.path) {
      await onRename(node.path, next.trim());
    }
  };

  const handleDeleteNode = async (e: React.MouseEvent, node: FileNode) => {
    e.stopPropagation();
    if (window.confirm(`Delete "${node.path}"?`)) {
      await onDelete(node.path);
    }
  };

  const renderNode = (node: FileNode, depth: number) => {
    const isOpen = !!expanded[node.path];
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
          style={{ paddingLeft: `${8 + depth * 12}px` }}
          className={`group flex items-center gap-1.5 pr-1.5 py-1 text-[12px] select-none cursor-pointer transition-colors ${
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
              <FileCode2 className="w-3.5 h-3.5 text-ink-3 shrink-0" />
            </>
          )}
          <span className="flex-1 truncate font-mono text-[11.5px]">{node.name}</span>
          <span className="hidden group-hover:flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              title="Rename"
              onClick={(e) => void handleRenameNode(e, node)}
              className="p-0.5 rounded hover:bg-overlay text-ink-4 hover:text-ink"
            >
              <Pencil className="w-2.5 h-2.5" />
            </button>
            <button
              type="button"
              title="Delete"
              onClick={(e) => void handleDeleteNode(e, node)}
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
    <div className="flex flex-col h-full bg-panel border-r border-hair select-none">
      <div className="h-9 px-2.5 border-b border-hair flex items-center justify-between gap-1 shrink-0">
        <span className="text-[10.5px] font-medium uppercase tracking-[0.07em] text-ink-3 truncate">
          Explorer
        </span>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            title="New file"
            onClick={() => void handleNewFile()}
            className="p-1 rounded hover:bg-card-hover text-ink-3 hover:text-ink"
          >
            <FilePlus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="New folder"
            onClick={() => void handleNewFolder()}
            className="p-1 rounded hover:bg-card-hover text-ink-3 hover:text-ink"
          >
            <FolderPlus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Refresh explorer"
            onClick={onRefresh}
            className="p-1 rounded hover:bg-card-hover text-ink-3 hover:text-ink"
          >
            <RefreshCw className="w-3 h-3" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto py-1">
        {files.length === 0 ? (
          <div className="px-3 py-4 text-[11.5px] text-ink-4">
            No workspace files yet.
          </div>
        ) : (
          files.map((node) => renderNode(node, 0))
        )}
      </div>
    </div>
  );
};
