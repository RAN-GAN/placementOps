import React from 'react';

type Block =
  | { type: 'paragraph'; text: string }
  | { type: 'heading'; level: number; text: string }
  | { type: 'code'; lang: string; code: string }
  | { type: 'ul'; items: string[] }
  | { type: 'ol'; items: string[] }
  | { type: 'quote'; text: string }
  | { type: 'hr' }
  | { type: 'table'; headers: string[]; rows: string[][] };

const INLINE_PATTERN =
  /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\[[^\]]+\]\([^)]+\)|https?:\/\/[^\s<>()]+|\*[^*\n]+\*|_[^_\n]+_)/;

function isSafeLink(url: string): boolean {
  const trimmed = url.trim();
  if (trimmed.startsWith('/') || trimmed.startsWith('#')) return true;
  return /^(https?:|file:)\/\//i.test(trimmed);
}

function renderInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  // Each call needs its own stateful regex: rendering recurses for bold,
  // italic, and link labels, and a shared /g instance would reset the outer
  // loop's lastIndex and re-match the same token forever.
  const pattern = new RegExp(INLINE_PATTERN.source, 'g');

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    if (token.startsWith('**') || token.startsWith('__')) {
      nodes.push(<strong key={key++} className="font-semibold text-ink">{renderInline(token.slice(2, -2))}</strong>);
    } else if (token.startsWith('`')) {
      nodes.push(
        <code key={key++} className="rounded border border-hair bg-[#08080a] px-1 py-px font-mono text-[10.5px] text-[#d4d4d4]">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('[')) {
      const split = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (split && isSafeLink(split[2])) {
        const href = split[2].trim();
        const isFile = /^file:\/\//i.test(href);
        if (isFile) {
          const localPath = href.replace(/^file:\/\//i, '');
          nodes.push(
            <button
              key={key++}
              type="button"
              title={localPath}
              onClick={() => { void navigator.clipboard?.writeText(localPath); }}
              className="inline font-mono text-[10.5px] text-ink-2 underline decoration-hair-strong underline-offset-2 hover:text-ink hover:decoration-ink-2"
            >
              {renderInline(split[1])}
            </button>,
          );
        } else {
          nodes.push(
            <a
              key={key++}
              href={href}
              target="_blank"
              rel="noreferrer"
              className="text-ink underline decoration-hair-strong underline-offset-2 hover:decoration-ink-2"
            >
              {renderInline(split[1])}
            </a>,
          );
        }
      } else {
        nodes.push(token);
      }
    } else if (/^https?:\/\//i.test(token)) {
      nodes.push(
        <a
          key={key++}
          href={token}
          target="_blank"
          rel="noreferrer"
          className="break-all text-ink underline decoration-hair-strong underline-offset-2 hover:decoration-ink-2"
        >
          {token}
        </a>,
      );
    } else {
      nodes.push(<em key={key++} className="text-ink-2">{renderInline(token.slice(1, -1))}</em>);
    }

    lastIndex = match.index + token.length;
    pattern.lastIndex = lastIndex;
  }

  if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
  return nodes;
}

function splitRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line);
}

function parseBlocks(content: string): Block[] {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];

    if (!line.trim()) {
      index++;
      continue;
    }

    if (/^\s*```/.test(line)) {
      const lang = line.trim().replace(/^```/, '').trim();
      const code: string[] = [];
      index++;
      while (index < lines.length && !/^\s*```/.test(lines[index])) {
        code.push(lines[index]);
        index++;
      }
      if (index < lines.length) index++;
      blocks.push({ type: 'code', lang, code: code.join('\n') });
      continue;
    }

    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2] });
      index++;
      continue;
    }

    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      blocks.push({ type: 'hr' });
      index++;
      continue;
    }

    if (line.trimStart().startsWith('>')) {
      const quote: string[] = [];
      while (index < lines.length && lines[index].trimStart().startsWith('>')) {
        quote.push(lines[index].trimStart().replace(/^>\s?/, ''));
        index++;
      }
      blocks.push({ type: 'quote', text: quote.join('\n') });
      continue;
    }

    if (line.includes('|') && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
      const headers = splitRow(line);
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length && lines[index].includes('|') && lines[index].trim()) {
        rows.push(splitRow(lines[index]));
        index++;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (index < lines.length && /^\s*[-*+]\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\s*[-*+]\s+/, ''));
        index++;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (index < lines.length && /^\s*\d+[.)]\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\s*\d+[.)]\s+/, ''));
        index++;
      }
      blocks.push({ type: 'ol', items });
      continue;
    }

    const paragraph: string[] = [line];
    index++;
    while (index < lines.length && lines[index].trim()) {
      const next = lines[index];
      if (
        /^\s*```/.test(next) ||
        /^(#{1,4})\s+/.test(next) ||
        /^\s*[-*+]\s+/.test(next) ||
        /^\s*\d+[.)]\s+/.test(next) ||
        next.trimStart().startsWith('>') ||
        (next.includes('|') && index + 1 < lines.length && isTableSeparator(lines[index + 1]))
      ) {
        break;
      }
      paragraph.push(next);
      index++;
    }
    blocks.push({ type: 'paragraph', text: paragraph.join('\n') });
  }

  return blocks;
}

function renderBlock(block: Block, key: number): React.ReactNode {
  switch (block.type) {
    case 'heading': {
      const size = block.level === 1 ? 'text-[14px]' : block.level === 2 ? 'text-[13px]' : 'text-[12px]';
      return (
        <p key={key} className={`${size} font-semibold tracking-[-0.015em] text-ink`}>
          {renderInline(block.text)}
        </p>
      );
    }
    case 'code':
      return (
        <pre
          key={key}
          className="overflow-x-auto rounded-md border border-hair bg-[#08080a] p-2.5 font-mono text-[10.5px] leading-relaxed text-[#d4d4d4]"
        >
          <code>{block.code}</code>
        </pre>
      );
    case 'ul':
      return (
        <ul key={key} className="space-y-1 pl-4">
          {block.items.map((item, i) => (
            <li key={i} className="list-disc text-ink-2 marker:text-ink-4">
              {renderInline(item)}
            </li>
          ))}
        </ul>
      );
    case 'ol':
      return (
        <ol key={key} className="space-y-1 pl-4">
          {block.items.map((item, i) => (
            <li key={i} className="list-decimal text-ink-2 marker:text-ink-4">
              {renderInline(item)}
            </li>
          ))}
        </ol>
      );
    case 'quote':
      return (
        <blockquote key={key} className="border-l-2 border-hair-strong pl-2.5 text-ink-2">
          {renderInline(block.text)}
        </blockquote>
      );
    case 'hr':
      return <hr key={key} className="border-hair" />;
    case 'table':
      return (
        <div key={key} className="overflow-x-auto rounded-md border border-hair">
          <table className="w-full border-collapse text-[10.5px]">
            <thead>
              <tr className="border-b border-hair bg-[#0c0c0e]">
                {block.headers.map((header, i) => (
                  <th key={i} className="px-2 py-1.5 text-left font-medium text-ink-2">
                    {renderInline(header)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr key={rowIndex} className="border-b border-hair last:border-0">
                  {row.map((cell, cellIndex) => (
                    <td key={cellIndex} className="px-2 py-1.5 text-ink-2">
                      {renderInline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    default:
      return (
        <p key={key} className="whitespace-pre-wrap break-words leading-relaxed text-ink-2">
          {renderInline(block.text)}
        </p>
      );
  }
}

const MarkdownContent: React.FC<{ content: string; className?: string }> = ({ content, className }) => {
  const blocks = parseBlocks(content || '');
  return <div className={`space-y-2 text-[11.5px] ${className || ''}`}>{blocks.map(renderBlock)}</div>;
};

// Memoized so composer keystrokes do not re-parse every rendered message.
export const Markdown = React.memo(MarkdownContent);
