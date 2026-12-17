import type { ReactNode } from 'react';

/**
 * Renders agreement rich text without ever injecting it as HTML.
 *
 * The server sanitizes agreement content at write time to the editor
 * toolbar's allow-list (paragraphs, two heading levels, lists, emphasis);
 * this walks the parsed tree and rebuilds only those elements as React
 * nodes, so nothing the document carries — attributes included — can
 * become markup in the app. Unknown elements keep their text, matching
 * how a sanitizer strips the tag and keeps the words the signer agreed to.
 */

const ALLOWED = new Set(['p', 'strong', 'em', 'u', 'b', 'i', 'h2', 'h3', 'ol', 'ul', 'li', 'br', 'span', 'section']);

function renderNode(node: ChildNode, key: string): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent;
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  const element = node as Element;
  const tag = element.tagName.toLowerCase();
  const children = Array.from(element.childNodes).map((child, index) => renderNode(child, `${key}.${index}`));
  if (!ALLOWED.has(tag)) return <span key={key}>{children}</span>;
  switch (tag) {
    case 'br':
      return <br key={key} />;
    case 'p':
      return (
        <p key={key} className="mb-3 leading-relaxed last:mb-0">
          {children}
        </p>
      );
    case 'h2':
      return (
        <h2 key={key} className="mb-2 mt-4 text-base font-bold text-ih-fg-1 first:mt-0">
          {children}
        </h2>
      );
    case 'h3':
      return (
        <h3 key={key} className="mb-2 mt-3 text-sm font-bold text-ih-fg-1 first:mt-0">
          {children}
        </h3>
      );
    case 'ul':
      return (
        <ul key={key} className="mb-3 list-disc pl-5 leading-relaxed last:mb-0">
          {children}
        </ul>
      );
    case 'ol':
      return (
        <ol key={key} className="mb-3 list-decimal pl-5 leading-relaxed last:mb-0">
          {children}
        </ol>
      );
    case 'li':
      return (
        <li key={key} className="mb-1">
          {children}
        </li>
      );
    case 'strong':
    case 'b':
      return <strong key={key}>{children}</strong>;
    case 'em':
    case 'i':
      return <em key={key}>{children}</em>;
    case 'u':
      return <u key={key}>{children}</u>;
    default:
      return <span key={key}>{children}</span>;
  }
}

export function AgreementHtml({ html }: { html: string }) {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  return (
    <div className="text-base text-ih-fg-2">
      {Array.from(parsed.body.childNodes).map((node, index) => renderNode(node, String(index)))}
    </div>
  );
}
