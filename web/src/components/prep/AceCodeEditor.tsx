import React, { useEffect, useRef, useState } from 'react';
import ace from 'ace-builds/src-noconflict/ace';
import 'ace-builds/src-noconflict/theme-one_dark';
import 'ace-builds/src-noconflict/ext-language_tools';
import 'ace-builds/src-noconflict/ext-searchbox';
import 'ace-builds/src-noconflict/mode-python';
import 'ace-builds/src-noconflict/mode-c_cpp';
import 'ace-builds/src-noconflict/mode-java';
import 'ace-builds/src-noconflict/mode-csharp';
import 'ace-builds/src-noconflict/mode-sql';
import 'ace-builds/src-noconflict/mode-javascript';
import 'ace-builds/src-noconflict/mode-typescript';
import 'ace-builds/src-noconflict/mode-golang';
import 'ace-builds/src-noconflict/snippets/python';
import 'ace-builds/src-noconflict/snippets/c_cpp';
import 'ace-builds/src-noconflict/snippets/java';
import 'ace-builds/src-noconflict/snippets/csharp';
import 'ace-builds/src-noconflict/snippets/sql';
import type { Ace } from 'ace-builds';
import { Minus, Plus, Search, WrapText } from 'lucide-react';

export interface AceCodeEditorProps {
  value: string;
  language: string;
  onChange?: (next: string) => void;
  onRunShortcut?: () => void;
  readOnly?: boolean;
  ariaLabel?: string;
  showStatusBar?: boolean;
}

function resolveAceMode(language: string): string {
  switch (language.toLowerCase()) {
    case 'python':
    case 'py':
      return 'ace/mode/python';
    case 'cpp':
    case 'c++':
    case 'c':
      return 'ace/mode/c_cpp';
    case 'java':
      return 'ace/mode/java';
    case 'csharp':
    case 'cs':
    case 'c#':
      return 'ace/mode/csharp';
    case 'sql':
      return 'ace/mode/sql';
    case 'js':
    case 'javascript':
      return 'ace/mode/javascript';
    case 'ts':
    case 'typescript':
      return 'ace/mode/typescript';
    case 'go':
    case 'golang':
      return 'ace/mode/golang';
    default:
      return 'ace/mode/python';
  }
}

export const AceCodeEditor: React.FC<AceCodeEditorProps> = ({
  value,
  language,
  onChange,
  onRunShortcut,
  readOnly = false,
  ariaLabel = 'Code editor',
  showStatusBar = true,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<Ace.Editor | null>(null);
  const suppressChangeRef = useRef(false);
  const onChangeRef = useRef(onChange);
  const onRunRef = useRef(onRunShortcut);
  onChangeRef.current = onChange;
  onRunRef.current = onRunShortcut;

  const [cursor, setCursor] = useState({ row: 1, column: 1 });
  const [fontSize, setFontSize] = useState(13);
  const [wrap, setWrap] = useState(false);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    const editor = ace.edit(el, {
      mode: resolveAceMode(language),
      theme: 'ace/theme/one_dark',
      value,
      readOnly,
      fontSize,
      tabSize: 4,
      useSoftTabs: true,
      showPrintMargin: false,
      highlightActiveLine: true,
      highlightGutterLine: true,
      enableBasicAutocompletion: !readOnly,
      enableLiveAutocompletion: !readOnly,
      enableSnippets: !readOnly,
      scrollPastEnd: 0.35,
      wrap,
      fadeFoldWidgets: true,
      showFoldWidgets: true,
      displayIndentGuides: true,
      animatedScroll: true,
    });

    editor.setOptions({
      useWorker: false,
      fontFamily: '"Geist Mono", "SF Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
    });

    editor.renderer.setScrollMargin(10, 10, 0, 0);
    editor.renderer.setPadding(10);

    const textarea = editor.textInput?.getElement?.();
    if (textarea) {
      textarea.setAttribute('aria-label', ariaLabel);
    }

    editor.commands.addCommand({
      name: 'prepRunTests',
      bindKey: { win: 'Ctrl-Enter', mac: 'Command-Enter' },
      exec: () => {
        onRunRef.current?.();
      },
    });

    editor.session.on('change', () => {
      if (suppressChangeRef.current) return;
      onChangeRef.current?.(editor.getValue());
    });

    editor.selection.on('changeCursor', () => {
      const pos = editor.getCursorPosition();
      setCursor({ row: pos.row + 1, column: pos.column + 1 });
    });

    const ro = new ResizeObserver(() => {
      editor.resize();
    });
    ro.observe(el);

    editorRef.current = editor;
    return () => {
      ro.disconnect();
      editor.destroy();
      editorRef.current = null;
    };
  }, []);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.session.setMode(resolveAceMode(language));
  }, [language]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.setFontSize(fontSize);
  }, [fontSize]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.session.setUseWrapMode(wrap);
  }, [wrap]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    if (editor.getValue() !== value) {
      suppressChangeRef.current = true;
      const pos = editor.getCursorPosition();
      editor.setValue(value, -1);
      editor.moveCursorToPosition(pos);
      editor.clearSelection();
      suppressChangeRef.current = false;
    }
  }, [value]);

  return (
    <div className="h-full w-full flex flex-col overflow-hidden bg-canvas">
      <div ref={hostRef} className="prep-ace-host flex-1 min-h-0 w-full" />
      {showStatusBar && (
        <div className="h-7 flex-none border-t border-hair bg-panel px-3 flex items-center justify-between gap-2 text-[11px] font-mono text-ink-3 select-none">
          <div className="flex items-center gap-3 tabular-nums">
            <span>Ln {cursor.row}, Col {cursor.column}</span>
            <span className="hidden sm:inline text-ink-4">Spaces: 4</span>
            {onRunShortcut && (
              <span className="hidden md:inline text-ink-4">⌘↵ Run</span>
            )}
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => editorRef.current?.execCommand('find')}
              aria-label="Find in editor"
              title="Find (⌘F)"
              className="h-5 px-1.5 rounded text-ink-3 hover:text-ink hover:bg-card-hover inline-flex items-center gap-1 transition-colors"
            >
              <Search className="w-3 h-3" />
              <span className="hidden sm:inline text-[10.5px]">Find</span>
            </button>
            <button
              type="button"
              onClick={() => setWrap((w) => !w)}
              aria-label="Toggle word wrap"
              aria-pressed={wrap}
              title="Toggle word wrap"
              className={`h-5 px-1.5 rounded inline-flex items-center gap-1 transition-colors ${
                wrap ? 'bg-elevated text-ink' : 'text-ink-3 hover:text-ink hover:bg-card-hover'
              }`}
            >
              <WrapText className="w-3 h-3" />
            </button>
            <div className="inline-flex items-center rounded border border-hair bg-canvas ml-1">
              <button
                type="button"
                onClick={() => setFontSize((s) => Math.max(11, s - 1))}
                aria-label="Decrease editor font size"
                title="Decrease font size"
                className="h-5 w-5 grid place-items-center text-ink-3 hover:text-ink transition-colors"
              >
                <Minus className="w-2.5 h-2.5" />
              </button>
              <span className="px-1.5 text-[10.5px] text-ink-2 tabular-nums">{fontSize}</span>
              <button
                type="button"
                onClick={() => setFontSize((s) => Math.min(18, s + 1))}
                aria-label="Increase editor font size"
                title="Increase font size"
                className="h-5 w-5 grid place-items-center text-ink-3 hover:text-ink transition-colors"
              >
                <Plus className="w-2.5 h-2.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
