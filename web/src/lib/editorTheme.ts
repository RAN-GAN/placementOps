import { EditorView } from '@codemirror/view';
import { HighlightStyle } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import type { ITheme } from '@xterm/xterm';

/**
 * Shared Soft Dark (Dim Slate) CodeMirror theme across Resume Studio,
 * Interview Code Pad, and Coding Lab editors. Driven by CSS variables so
 * surfaces stay consistent with the surrounding chrome without OLED glare.
 */
export const softDarkEditorTheme = EditorView.theme(
  {
    '&': {
      backgroundColor: 'var(--editor-bg)',
      color: 'var(--text-1)',
      height: '100%',
      fontSize: '13.5px',
      fontFamily: '"JetBrains Mono", "JetBrainsMono Nerd Font", "Adwaita Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
    },
    '.cm-scroller': {
      overflow: 'auto',
      fontFamily: 'inherit',
    },
    '.cm-content': {
      caretColor: 'var(--accent)',
      padding: '12px 0',
      lineHeight: '1.65',
    },
    '.cm-cursor, .cm-dropCursor': {
      borderLeftColor: 'var(--accent)',
      borderLeftWidth: '1.75px',
    },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
      backgroundColor: 'rgba(138, 176, 236, 0.22)',
    },
    '.cm-gutters': {
      backgroundColor: 'var(--editor-gutter)',
      color: '#6e7888',
      borderRight: '1px solid var(--line)',
      fontSize: '11.5px',
      minWidth: '44px',
    },
    '.cm-activeLineGutter': {
      backgroundColor: 'var(--editor-active)',
      color: 'var(--text-2)',
    },
    '.cm-activeLine': {
      backgroundColor: 'rgba(255, 255, 255, 0.03)',
    },
    '.cm-foldPlaceholder': {
      backgroundColor: 'var(--card)',
      border: '1px solid var(--line-strong)',
      color: 'var(--text-3)',
    },
    '.cm-panels': {
      backgroundColor: 'var(--panel)',
      color: 'var(--text-1)',
      borderTop: '1px solid var(--line)',
      borderBottom: '1px solid var(--line)',
    },
    '.cm-panels input': {
      backgroundColor: 'var(--canvas)',
      color: 'var(--text-1)',
      border: '1px solid var(--line-strong)',
      borderRadius: '4px',
      padding: '2px 6px',
    },
    '.cm-panels button': {
      backgroundColor: 'var(--card)',
      color: 'var(--text-1)',
      border: '1px solid var(--line-strong)',
      borderRadius: '4px',
      padding: '2px 8px',
    },
    '.cm-tooltip': {
      backgroundColor: 'var(--overlay)',
      border: '1px solid var(--line-strong)',
      color: 'var(--text-1)',
    },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
      backgroundColor: 'var(--elevated)',
      color: 'var(--text-1)',
    },
    '.cm-matchingBracket': {
      backgroundColor: 'rgba(138, 176, 236, 0.18)',
      outline: '1px solid var(--line-strong)',
    },
  },
  { dark: true },
);

/**
 * Balanced low-fatigue syntax palette inspired by GitHub Dark Dimmed.
 * Keeps comments readable (~5:1 on editor surface) while avoiding neon peaks.
 */
export const softDarkHighlight = HighlightStyle.define([
  { tag: tags.comment, color: '#7d8797', fontStyle: 'italic' },
  { tag: tags.heading, color: '#e2e5ea', fontWeight: '600' },
  { tag: tags.strong, color: '#e2e5ea', fontWeight: '600' },
  { tag: tags.emphasis, color: '#cfd6e1', fontStyle: 'italic' },
  { tag: [tags.keyword, tags.modifier, tags.operatorKeyword], color: '#c6a4e8', fontWeight: '500' },
  { tag: [tags.typeName, tags.className, tags.namespace], color: '#e5b55c' },
  { tag: [tags.function(tags.variableName), tags.propertyName], color: '#8ab0ec' },
  { tag: [tags.variableName, tags.attributeName], color: '#d5dbe5' },
  { tag: [tags.string, tags.special(tags.string)], color: '#89c997' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: '#e5b55c' },
  { tag: tags.operator, color: '#a5b0c0' },
  { tag: tags.punctuation, color: '#808a9a' },
  { tag: tags.link, color: '#8ab0ec', textDecoration: 'underline' },
  { tag: [tags.escape, tags.regexp], color: '#7fd1c9' },
  { tag: tags.monospace, color: '#cfd6e1' },
  { tag: tags.invalid, color: '#e57b7b' },
]);

/**
 * Soft Dark xterm.js palette with toned-down ANSI accents so logs and shells
 * stay comfortable during long debugging sessions.
 */
export const softDarkTerminalTheme: ITheme = {
  background: '#16191e',
  foreground: '#d5dbe5',
  cursor: '#8ab0ec',
  cursorAccent: '#16191e',
  selectionBackground: 'rgba(138, 176, 236, 0.24)',
  black: '#1f2329',
  red: '#e57b7b',
  green: '#89c997',
  yellow: '#e5b55c',
  blue: '#8ab0ec',
  magenta: '#c6a4e8',
  cyan: '#7fd1c9',
  white: '#cfd6e1',
  brightBlack: '#6e7888',
  brightRed: '#ee9a9a',
  brightGreen: '#a3d9af',
  brightYellow: '#edd082',
  brightBlue: '#a5c4f4',
  brightMagenta: '#d5bdef',
  brightCyan: '#9ce0d9',
  brightWhite: '#e2e5ea',
};
