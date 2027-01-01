import React, { useEffect, useRef } from 'react';
import { basicSetup, EditorView } from 'codemirror';
import { EditorState } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { indentWithTab } from '@codemirror/commands';
import { syntaxHighlighting } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { Save, RotateCcw, X, FileCode2, Search } from 'lucide-react';
import { Button } from '../../ui';
import { softDarkEditorTheme, softDarkHighlight } from '../../lib/editorTheme';
import { getFileAccentClass } from './labUtils';

export interface OpenTab {
  path: string;
  content: string;
  savedContent: string;
}

interface CodeTabsProps {
  tabs: OpenTab[];
  activePath: string | null;
  saving?: boolean;
  resetting?: boolean;
  onSelectTab: (path: string) => void;
  onCloseTab: (path: string) => void;
  onChangeContent: (path: string, content: string) => void;
  onSaveTab: (path: string) => void;
  onResetTab?: (path: string) => void;
  onQuickOpen?: () => void;
}

function langExtensionFor(filePath: string) {
  const low = filePath.toLowerCase();
  if (low.endsWith('.json')) return json();
  if (low.endsWith('.ts') || low.endsWith('.tsx')) return javascript({ typescript: true, jsx: low.endsWith('.tsx') });
  if (low.endsWith('.jsx')) return javascript({ jsx: true });
  return javascript();
}

export const CodeTabs: React.FC<CodeTabsProps> = ({
  tabs,
  activePath,
  saving = false,
  resetting = false,
  onSelectTab,
  onCloseTab,
  onChangeContent,
  onSaveTab,
  onResetTab,
  onQuickOpen,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChangeContent);
  const onSaveRef = useRef(onSaveTab);
  const activePathRef = useRef(activePath);

  useEffect(() => {
    onChangeRef.current = onChangeContent;
  }, [onChangeContent]);
  useEffect(() => {
    onSaveRef.current = onSaveTab;
  }, [onSaveTab]);
  useEffect(() => {
    activePathRef.current = activePath;
  }, [activePath]);

  const activeTab = tabs.find((t) => t.path === activePath) || null;
  const activeIsDirty = !!activeTab && activeTab.content !== activeTab.savedContent;

  useEffect(() => {
    if (!hostRef.current || !activeTab) {
      viewRef.current?.destroy();
      viewRef.current = null;
      return;
    }

    const startState = EditorState.create({
      doc: activeTab.content,
      extensions: [
        basicSetup,
        softDarkEditorTheme,
        syntaxHighlighting(softDarkHighlight),
        langExtensionFor(activeTab.path),
        keymap.of([
          indentWithTab,
          {
            key: 'Mod-s',
            run: () => {
              if (activePathRef.current) {
                onSaveRef.current(activePathRef.current);
              }
              return true;
            },
          },
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && activePathRef.current) {
            onChangeRef.current(activePathRef.current, update.state.doc.toString());
          }
        }),
      ],
    });

    if (viewRef.current) {
      viewRef.current.destroy();
    }
    viewRef.current = new EditorView({
      state: startState,
      parent: hostRef.current,
    });

    return () => {
      viewRef.current?.destroy();
      viewRef.current = null;
    };
    // Rebuild editor when switching active tab file.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab?.path]);

  // Sync external reload updates into the active CodeMirror buffer if it diverged.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !activeTab) return;
    const current = view.state.doc.toString();
    if (current !== activeTab.content) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: activeTab.content },
      });
    }
  }, [activeTab?.content]);

  return (
    <div className="flex flex-col h-full min-w-0 bg-editor">
      {/* Tab bar */}
      <div className="h-9 flex items-center border-b border-hair bg-panel overflow-x-auto shrink-0 no-scrollbar">
        <div className="flex items-center flex-1 min-w-0 h-full">
          {tabs.map((tab) => {
            const name = tab.path.split('/').pop() || tab.path;
            const dirty = tab.content !== tab.savedContent;
            const active = tab.path === activePath;
            return (
              <div
                key={tab.path}
                role="button"
                tabIndex={0}
                title={tab.path}
                onClick={() => onSelectTab(tab.path)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectTab(tab.path);
                  }
                }}
                className={`group h-9 px-3 flex items-center gap-2 border-r border-hair text-[11.5px] font-mono shrink-0 cursor-pointer transition-colors ${
                  active
                    ? 'bg-editor text-ink border-b-2 border-b-accent'
                    : 'bg-panel text-ink-3 hover:bg-card-hover hover:text-ink-2'
                }`}
              >
                <FileCode2 className={`w-3 h-3 shrink-0 ${getFileAccentClass(tab.path)}`} />
                <span className="truncate max-w-[160px]">{name}</span>
                {dirty && (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-warn shrink-0"
                    title="Unsaved changes"
                  />
                )}
                <button
                  type="button"
                  title="Close tab"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseTab(tab.path);
                  }}
                  className="p-0.5 rounded-control hover:bg-overlay text-ink-4 hover:text-ink opacity-70 group-hover:opacity-100"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </div>
            );
          })}
        </div>

        {activeTab && (
          <div className="px-2 shrink-0 flex items-center gap-1.5 border-l border-hair h-full bg-panel">
            {onResetTab && (
              <Button
                variant="ghost"
                size="xs"
                loading={resetting}
                disabled={saving || resetting}
                title="Reset file to original challenge state"
                onClick={() => onResetTab(activeTab.path)}
              >
                <RotateCcw className="w-3 h-3" />
                Reset
              </Button>
            )}
            <Button
              variant={activeIsDirty ? 'primary' : 'ghost'}
              size="xs"
              loading={saving}
              disabled={!activeIsDirty || saving || resetting}
              onClick={() => onSaveTab(activeTab.path)}
            >
              <Save className="w-3 h-3" />
              Save
            </Button>
          </div>
        )}
      </div>

      {/* Editor body */}
      {activeTab ? (
        <div ref={hostRef} className="flex-1 min-h-0 overflow-hidden" />
      ) : (
        <div className="flex-1 grid place-items-center text-ink-4 px-6 text-center">
          <div className="space-y-5 max-w-sm">
            <div className="space-y-2">
              <div className="mx-auto h-10 w-10 rounded-control border border-hair bg-panel grid place-items-center">
                <FileCode2 className="w-5 h-5 text-ink-3" />
              </div>
              <div className="text-[14px] font-medium text-ink-2">Open a file to begin</div>
              <p className="text-[12.5px] text-ink-4">
                Choose a file from the sidebar or jump straight in with Quick Open.
              </p>
            </div>

            {onQuickOpen && (
              <button
                type="button"
                onClick={onQuickOpen}
                className="mx-auto h-7 px-3 rounded-control border border-hair-strong bg-panel hover:bg-card text-[12px] font-medium text-ink-2 hover:text-ink inline-flex items-center gap-2 transition-colors"
              >
                <Search className="w-3.5 h-3.5 text-ink-4" />
                Quick Open
                <kbd className="font-mono text-[10px] px-1 py-px rounded-control border border-hair bg-canvas text-ink-4">
                  ⌘P
                </kbd>
              </button>
            )}

            <div className="grid grid-cols-2 gap-x-6 gap-y-2 pt-3 border-t border-hair text-[11.5px] text-ink-4">
              <div className="flex items-center justify-between gap-2">
                <span>Save file</span>
                <kbd className="font-mono text-[10px] px-1.5 py-px rounded border border-hair bg-panel text-ink-3">⌘S</kbd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>Run tests</span>
                <kbd className="font-mono text-[10px] px-1.5 py-px rounded border border-hair bg-panel text-ink-3">⌘⇧↵</kbd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>Find in file</span>
                <kbd className="font-mono text-[10px] px-1.5 py-px rounded border border-hair bg-panel text-ink-3">⌘F</kbd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>Toggle files</span>
                <kbd className="font-mono text-[10px] px-1.5 py-px rounded border border-hair bg-panel text-ink-3">⌘B</kbd>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
