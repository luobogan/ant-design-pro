import React, { useMemo } from 'react';
import { isRichTextEmpty } from '@/components/RichTextEditor';

const ALLOWED_TAGS = new Set([
  'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'ul', 'ol', 'li',
  'blockquote', 'pre', 'code', 'span', 'div', 'a', 'img',
  'table', 'thead', 'tbody', 'tr', 'td', 'th', 'sub', 'sup',
]);

const FORBIDDEN_TAGS = new Set(['script', 'iframe', 'object', 'embed', 'link', 'meta', 'style', 'svg']);

const ALLOWED_ATTRS: Record<string, string[]> = {
  a: ['href', 'title'],
  img: ['src', 'alt', 'width', 'height'],
};

function isSafeHref(value: string): boolean {
  const v = value.trim();
  return /^(https?:|mailto:|\/|#)/i.test(v);
}

function isSafeSrc(value: string): boolean {
  const v = value.trim();
  return /^(https?:|\/|data:image\/)/i.test(v);
}

function sanitizeHtml(html: string): string {
  if (typeof window === 'undefined' || !('DOMParser' in window)) {
    return html
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/\son\w+\s*=\s*(['"]).*?\1/gi, '')
      .replace(/javascript:/gi, '');
  }

  const doc = new DOMParser().parseFromString(html, 'text/html');
  const clean = (node: Element) => {
    Array.from(node.children).forEach((child) => {
      clean(child);
      const tag = child.tagName.toLowerCase();
      if (FORBIDDEN_TAGS.has(tag)) {
        child.remove();
        return;
      }
      if (!ALLOWED_TAGS.has(tag)) {
        child.replaceWith(...Array.from(child.childNodes));
        return;
      }
      Array.from(child.attributes).forEach((attr) => {
        const name = attr.name.toLowerCase();
        if (/^on/i.test(name) || !(ALLOWED_ATTRS[tag] || []).includes(name)) {
          child.removeAttribute(attr.name);
          return;
        }
        if (name === 'href' && !isSafeHref(attr.value)) child.removeAttribute(attr.name);
        if (name === 'src' && !isSafeSrc(attr.value)) child.removeAttribute(attr.name);
      });
      if (tag === 'a' && child.hasAttribute('href')) {
        child.setAttribute('target', '_blank');
        child.setAttribute('rel', 'noopener noreferrer');
      }
    });
  };
  clean(doc.body);
  return doc.body.innerHTML;
}

export interface SafeRichTextViewProps {
  html?: string;
  className?: string;
  style?: React.CSSProperties;
  maxLines?: number;
}

const SafeRichTextView: React.FC<SafeRichTextViewProps> = ({ html, className, style, maxLines }) => {
  const cleanHtml = useMemo(() => sanitizeHtml(html || ''), [html]);

  if (isRichTextEmpty(html)) {
    return <span style={{ color: 'var(--th-text-quaternary, #bfbfbf)' }}>—</span>;
  }

  const clampStyle: React.CSSProperties | undefined = maxLines
    ? {
        display: '-webkit-box',
        WebkitBoxOrient: 'vertical',
        WebkitLineClamp: maxLines,
        overflow: 'hidden',
      }
    : undefined;

  return (
    <div
      className={className}
      style={{ wordBreak: 'break-all', ...clampStyle, ...style }}
      dangerouslySetInnerHTML={{ __html: cleanHtml }}
    />
  );
};

export default SafeRichTextView;
