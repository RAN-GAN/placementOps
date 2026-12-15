import React, { useEffect, useRef } from 'react';
import { basicSetup, EditorView } from 'codemirror';
import { EditorState } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { indentWithTab } from '@codemirror/commands';
import { Code2, Send, Trash2 } from 'lucide-react';
import { Button, Select } from '../ui';

export const CODE_PAD_LANGUAGES = [
  { id: 'python', label: 'Python' },
  { id: 'cpp', label: 'C++' },
  { id: 'java', label: 'Java' },
  { id: 'go', label: 'Go' },
  { id: 'typescript', label: 'TypeScript' },
  { id: 'design', label: 'Architecture Notes' },
] as const;

export function defaultWorkspaceTemplate(focus: string, language: string): string {
  const low = focus.toLowerCase();
  if (low.includes('system design') || low.includes('architecture') || language === 'design') {
    return [
      '# 1. Functional & Non-Functional Requirements',
      '- Scale / QPS / Latency target:',
      '',
      '# 2. API & Core Data Model',
      '- Endpoints / Entities:',
      '',
      '# 3. High-Level Architecture & Bottlenecks',
      '- Components, Caching, Partitioning:',
      '',
      '# 4. Failure Modes & Trade-offs',
      '- ',
    ].join('\n');
  }
  switch (language) {
    case 'python':
      return '# Clarify constraints & complexity before coding\ndef solve():\n    pass\n';
    case 'cpp':
      return '// Clarify constraints & complexity before coding\n#include <bits/stdc++.h>\nusing namespace std;\n\n';
    case 'java':
      return '// Clarify constraints & complexity before coding\nclass Solution {\n    public void solve() {\n        \n    }\n}\n';
    case 'go':
      return '// Clarify constraints & complexity before coding\npackage main\n\nfunc solve() {\n\t\n}\n';
    case 'typescript':
      return '// Clarify constraints & complexity before coding\nfunction solve(): void {\n  \n}\n';
    default:
      return '';
  }
}

interface InterviewCodePadProps {
  focus: string;
  language: string;
  value: string;
  disabled?: boolean;
  sending?: boolean;
  onLanguageChange: (lang: string) => void;
  onChange: (next: string) => void;
  onSendSnapshot?: () => void;
}

const padTheme = EditorView.theme(
  {
    '&': {
      backgroundColor: '#0a0a0b',
      color: '#f2f2f2',
      height: '100%',
      fontSize: '12.5px',
      fontFamily: '"Geist Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
    },
    '.cm-content': {
      caretColor: '#ffffff',
      padding: '10px 0',
      lineHeight: '1.6',
    },
    '.cm-cursor, .cm-dropCursor': {
      borderLeftColor: '#ffffff',
      borderLeftWidth: '1.5px',
    },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
      backgroundColor: 'rgba(255, 255, 255, 0.16)',
    },
    '.cm-gutters': {
      backgroundColor: '#0a0a0b',
      color: '#52525b',
      borderRight: '1px solid #1c1c20',
      fontSize: '11px',
      minWidth: '38px',
    },
    '.cm-activeLineGutter': {
      backgroundColor: '#111113',
      color: '#b4b4b4',
    },
    '.cm-activeLine': {
      backgroundColor: '#111113',
    },
  },
  { dark: true },
);

export const InterviewCodePad: React.FC<InterviewCodePadProps> = ({
  focus,
  language,
  value,
  disabled = false,
  sending = false,
  onLanguageChange,
  onChange,
  onSendSnapshot,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onSendRef = useRef(onSendSnapshot);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    onSendRef.current = onSendSnapshot;
  }, [onSendSnapshot]);

  useEffect(() => {
    const parent = hostRef.current;
    if (!parent) return;

    const state = EditorState.create({
      doc: value,
      extensions: [
        basicSetup,
        padTheme,
        EditorView.lineWrapping,
        keymap.of([
          indentWithTab,
          {
            key: 'Mod-Enter',
            run: () => {
              onSendRef.current?.();
              return true;
            },
          },
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const cur = view.state.doc.toString();
    if (cur !== value) {
      view.dispatch({
        changes: { from: 0, to: cur.length, insert: value },
      });
    }
  }, [value]);

  const lineCount = value ? value.split('\n').length : 0;

  return (
    <section className="flex flex-col min-h-0 h-full rounded-card border border-hair-strong bg-canvas overflow-hidden">
      <div className="flex-none border-b border-hair bg-panel px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Code2 className="h-3.5 w-3.5 text-ink-2" />
          <span className="text-[12px] font-semibold text-ink">
            {focus.toLowerCase().includes('system design') ? 'Architecture Scratchpad' : 'Code Editor'}
          </span>
          <Select
            size="sm"
            value={language}
            onChange={(e) => onLanguageChange(e.target.value)}
            aria-label="Scratchpad language"
          >
            {CODE_PAD_LANGUAGES.map((l) => (
              <option key={l.id} value={l.id} className="bg-panel text-ink">
                {l.label}
              </option>
            ))}
          </Select>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="font-mono text-[10.5px] text-ink-4 mr-1">{lineCount}L</span>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={disabled || !value.trim()}
            onClick={() => onChange('')}
            title="Clear scratchpad"
          >
            <Trash2 className="h-3 w-3" />
          </Button>
          {onSendSnapshot && (
            <Button
              type="button"
              variant="secondary"
              size="xs"
              loading={sending}
              disabled={disabled || !value.trim()}
              onClick={onSendSnapshot}
              title="Send current code/notes to the interviewer (Ctrl/Cmd+Enter)"
            >
              <Send className="h-3 w-3" />
              Share with Interviewer
            </Button>
          )}
        </div>
      </div>

      <div ref={hostRef} className="flex-1 min-h-0 overflow-auto" />
    </section>
  );
};
