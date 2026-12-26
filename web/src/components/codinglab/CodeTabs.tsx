import React, { useEffect, useRef } from 'react';
import { basicSetup, EditorView } from 'codemirror';
import { EditorState } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { indentWithTab } from '@codemirror/commands';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { Save, X, FileCode2 } from 'lucide-react';
import { Button } from '../../ui';

export interface OpenTab {
  path: string;
  content: string;
  savedContent: string;
}

interface CodeTabsProps {
  tabs: OpenTab[];
  activePath: string | null;
  saving?: boolean;
  onSelectTab: (path: string) => void;
  onCloseTab: (path: string) => void;
  onChangeContent: (path: string, content: string) => void;
  onSaveTab: (path: string) => void;
}

const labEditorTheme = EditorView.theme(
  {
    '&': {
      backgroundColor: '#070709',
      color: '#f4f4f6',
      height: '100%',
      fontSize: '12.5px',
      fontFamily: '"Geist Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
    },
    '.cm-scroller': {
      overflow: 'auto',
    },
    '.cm-content': {
      caretColor: '#8ab4ff',
      padding: '10px 0',
      lineHeight: '1.6',
    },
    '.cm-cursor, .cm-dropCursor': {
      borderLeftColor: '#8ab4ff',
      borderLeftWidth: '1.5px',
    },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
      backgroundColor: 'rgba(138, 180, 255, 0.22)',
    },
    '.cm-gutters': {
      backgroundColor: '#0a0a0c',
      color: '#60606b',
      borderRight: '1px solid #1e1e24',
      fontSize: '11px',
      minWidth: '42px',
    },
    '.cm-activeLineGutter': {
      backgroundColor: '#111114',
      color: '#b8b8c2',
    },
    '.cm-activeLine': {
      backgroundColor: 'rgba(255, 255, 255, 0.03)',
    },
  },
  { dark: true },
);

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
  onSelectTab,
  onCloseTab,
  onChangeContent,
  onSaveTab,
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
        labEditorTheme,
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
    <div className="flex flex-col h-full min-w-0 bg-[#070709]">
      {/* Tab bar */}
      <div className="h-9 flex items-center border-b border-hair bg-panel overflow-x-auto shrink-0">
        <div className="flex items-center flex-1 min-w-0">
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
                className={`h-9 px-3 flex items-center gap-2 border-r border-hair text-[11.5px] font-mono shrink-0 cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#070709] text-ink border-b-2 border-b-accent'
                    : 'bg-panel text-ink-3 hover:bg-card-hover hover:text-ink-2'
                }`}
              >
                <FileCode2 className="w-3 h-3 text-ink-4 shrink-0" />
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
                  className="p-0.5 rounded hover:bg-overlay text-ink-4 hover:text-ink"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </div>
            );
          })}
        </div>

        {activeTab && (
          <div className="px-2 shrink-0 flex items-center gap-1.5 border-l border-hair h-full bg-panel">
            <Button
              variant={activeIsDirty ? 'primary' : 'ghost'}
              size="xs"
              loading={saving}
              disabled={!activeIsDirty || saving}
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
        <div className="flex-1 grid place-items-center text-ink-4 text-[12.5px] px-4 text-center">
          <div>
            <FileCode2 className="w-7 h-7 mx-auto mb-2 text-ink-4 opacity-50" />
            <div>Select a file from the Explorer to start editing.</div>
            <div className="mt-1 text-[11px] font-mono text-ink-4">
              Ctrl/Cmd+S to save · Ctrl/Cmd+F to search
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
