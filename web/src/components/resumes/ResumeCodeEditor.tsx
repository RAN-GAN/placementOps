import React, { useEffect, useRef } from 'react';
import { basicSetup, EditorView } from 'codemirror';
import { EditorState, Compartment } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { indentWithTab } from '@codemirror/commands';
import { tags } from '@lezer/highlight';
import { typst_lezer } from 'codemirror-lang-typst/lezer';

interface Props {
  value: string;
  onChange: (next: string) => void;
  onSave?: () => void;
  readOnly?: boolean;
  className?: string;
}

const monochromeTheme = EditorView.theme(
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
      padding: '12px 0',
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
      minWidth: '42px',
    },
    '.cm-activeLineGutter': {
      backgroundColor: '#111113',
      color: '#b4b4b4',
    },
    '.cm-activeLine': {
      backgroundColor: '#111113',
    },
    '.cm-foldPlaceholder': {
      backgroundColor: '#17171a',
      border: '1px solid #2f2f36',
      color: '#a1a1aa',
    },
    '.cm-panels': {
      backgroundColor: '#0c0c0e',
      color: '#f2f2f2',
      borderTop: '1px solid #1c1c20',
      borderBottom: '1px solid #1c1c20',
    },
    '.cm-panels input': {
      backgroundColor: '#000000',
      color: '#f2f2f2',
      border: '1px solid #2f2f36',
      borderRadius: '4px',
      padding: '2px 6px',
    },
    '.cm-panels button': {
      backgroundColor: '#141416',
      color: '#f2f2f2',
      border: '1px solid #2f2f36',
      borderRadius: '4px',
      padding: '2px 8px',
    },
    '.cm-tooltip': {
      backgroundColor: '#121214',
      border: '1px solid #2f2f36',
      color: '#f2f2f2',
    },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
      backgroundColor: '#27272a',
      color: '#ffffff',
    },
    '.cm-matchingBracket': {
      backgroundColor: 'rgba(255, 255, 255, 0.14)',
      outline: '1px solid #52525b',
    },
  },
  { dark: true },
);

const monochromeHighlight = HighlightStyle.define([
  { tag: tags.comment, color: '#6b6b6b', fontStyle: 'italic' },
  { tag: tags.heading, color: '#ffffff', fontWeight: '600' },
  { tag: tags.strong, color: '#f2f2f2', fontWeight: '600' },
  { tag: tags.emphasis, color: '#d4d4d8', fontStyle: 'italic' },
  { tag: tags.keyword, color: '#e4e4e7', fontWeight: '600' },
  { tag: tags.function(tags.variableName), color: '#93b4ff' },
  { tag: tags.string, color: '#86efac' },
  { tag: tags.number, color: '#fbbf24' },
  { tag: tags.operator, color: '#a1a1aa' },
  { tag: tags.punctuation, color: '#71717a' },
  { tag: tags.link, color: '#93b4ff', textDecoration: 'underline' },
  { tag: tags.escape, color: '#c4b5fd' },
  { tag: tags.monospace, color: '#d4d4d8' },
  { tag: tags.invalid, color: '#f87171' },
]);

export const ResumeCodeEditor: React.FC<Props> = ({
  value,
  onChange,
  onSave,
  readOnly = false,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  const readOnlyCompRef = useRef(new Compartment());

  onChangeRef.current = onChange;
  onSaveRef.current = onSave;

  useEffect(() => {
    const parent = containerRef.current;
    if (!parent) return;

    const state = EditorState.create({
      doc: value,
      extensions: [
        basicSetup,
        typst_lezer(),
        monochromeTheme,
        syntaxHighlighting(monochromeHighlight),
        EditorView.lineWrapping,
        readOnlyCompRef.current.of(EditorState.readOnly.of(readOnly)),
        keymap.of([
          {
            key: 'Mod-s',
            preventDefault: true,
            run: () => {
              onSaveRef.current?.();
              return true;
            },
          },
          indentWithTab,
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
    // Initialize editor once on mount; external value/readOnly updates are synced below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (value !== current) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: readOnlyCompRef.current.reconfigure(EditorState.readOnly.of(readOnly)),
    });
  }, [readOnly]);

  return (
    <div
      ref={containerRef}
      data-testid="resume-code-editor"
      className={`h-full w-full overflow-hidden bg-[#0a0a0b] ${className}`}
    />
  );
};
