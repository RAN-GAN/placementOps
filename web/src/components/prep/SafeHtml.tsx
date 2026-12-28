import React, { useMemo } from 'react';

const BLOCKED_TAGS = new Set(['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'link', 'meta']);

/**
 * Sanitizes scraped HTML fragments (removes scripts, event handlers, and unsafe URLs)
 * so problem statements, project specs, and formatted MCQs render safely.
 */
export function sanitizePrepHtml(raw: string): string {
  if (!raw) return '';
  if (typeof window === 'undefined' || typeof DOMParser === 'undefined') {
    return raw.replace(/<script[\s\S]*?<\/script>/gi, '');
  }
  const doc = new DOMParser().parseFromString(raw, 'text/html');
  const walk = (node: Element) => {
    const children = Array.from(node.children);
    for (const child of children) {
      const tag = child.tagName.toLowerCase();
      if (BLOCKED_TAGS.has(tag)) {
        child.remove();
        continue;
      }
      for (const attr of Array.from(child.attributes)) {
        const name = attr.name.toLowerCase();
        const val = attr.value.trim().toLowerCase();
        if (name.startsWith('on')) {
          child.removeAttribute(attr.name);
        } else if ((name === 'href' || name === 'src') && (val.startsWith('javascript:') || val.startsWith('data:text/html'))) {
          child.removeAttribute(attr.name);
        }
      }
      if (tag === 'a') {
        child.setAttribute('target', '_blank');
        child.setAttribute('rel', 'noreferrer noopener');
      }
      walk(child);
    }
  };
  walk(doc.body);
  return doc.body.innerHTML;
}

interface SafeHtmlProps {
  html: string;
  className?: string;
}

export const SafeHtml: React.FC<SafeHtmlProps> = ({ html, className = '' }) => {
  const clean = useMemo(() => sanitizePrepHtml(html), [html]);
  if (!clean) return null;

  return (
    <div
      className={`prep-html text-[13.5px] leading-[1.68] text-ink-2 [&_p]:my-2.5 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_strong]:font-semibold [&_strong]:text-ink [&_h1]:text-[16px] [&_h1]:font-semibold [&_h1]:text-ink [&_h1]:mt-4 [&_h1]:mb-2 [&_h2]:text-[14.5px] [&_h2]:font-semibold [&_h2]:text-ink [&_h2]:mt-4 [&_h2]:mb-2 [&_h3]:text-[13.5px] [&_h3]:font-semibold [&_h3]:text-ink [&_h3]:mt-3 [&_h3]:mb-1.5 [&_h4]:text-[13px] [&_h4]:font-semibold [&_h4]:text-ink [&_h4]:mt-3 [&_h4]:mb-1 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:my-2 [&_li]:my-1 [&_code]:font-mono [&_code]:text-[11.5px] [&_code]:bg-canvas [&_code]:border [&_code]:border-hair [&_code]:rounded [&_code]:px-1.5 [&_code]:py-px [&_code]:text-ink [&_pre]:my-3 [&_pre]:p-3 [&_pre]:rounded-card [&_pre]:border [&_pre]:border-hair [&_pre]:bg-canvas [&_pre]:font-mono [&_pre]:text-[11.5px] [&_pre]:overflow-x-auto [&_pre_code]:border-0 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_table]:block [&_table]:overflow-x-auto [&_table]:max-w-full [&_table]:my-3 [&_table]:border-collapse [&_th]:text-left [&_th]:text-[11.5px] [&_th]:font-medium [&_th]:text-ink-3 [&_th]:border-b [&_th]:border-hair-strong [&_th]:py-1.5 [&_th]:px-2 [&_td]:py-1.5 [&_td]:px-2 [&_td]:border-b [&_td]:border-hair [&_td]:text-[12px] [&_a]:text-info [&_a]:underline [&_a]:underline-offset-2 ${className}`}
      dangerouslySetInnerHTML={{ __html: clean }}
    />
  );
};
