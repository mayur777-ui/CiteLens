"use client";

import { Fragment, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import { CitationBadge } from "./CitationBadge";
import type { Citation } from "@/lib/types";

/** Matches the `[1]` markers the system prompt asks the model to emit. */
const CITATION_PATTERN = /\[(\d{1,2})\]/g;

/**
 * Replace `[n]` markers inside rendered text with interactive badges.
 *
 * react-markdown hands leaf text through as plain strings, so we walk the
 * children ourselves rather than adding a rehype plugin — this keeps the
 * mapping from marker to source object explicit, and lets an unmatched number
 * fall back to plain text instead of rendering a dead link.
 */
function injectCitations(children: ReactNode, citations: Citation[]): ReactNode {
  if (!citations.length) return children;

  const walk = (node: ReactNode, keyPrefix: string): ReactNode => {
    if (typeof node === "string") {
      const parts: ReactNode[] = [];
      let lastIndex = 0;
      let match: RegExpExecArray | null;

      CITATION_PATTERN.lastIndex = 0;
      while ((match = CITATION_PATTERN.exec(node)) !== null) {
        const number = Number(match[1]);
        const citation = citations.find((item) => item.number === number);
        if (!citation) continue; // hallucinated index — leave the text as-is

        if (match.index > lastIndex) {
          parts.push(node.slice(lastIndex, match.index));
        }
        parts.push(
          <CitationBadge
            key={`${keyPrefix}-${match.index}`}
            citation={citation}
          />,
        );
        lastIndex = match.index + match[0].length;
      }

      if (!parts.length) return node;
      if (lastIndex < node.length) parts.push(node.slice(lastIndex));
      return <Fragment key={keyPrefix}>{parts}</Fragment>;
    }

    if (Array.isArray(node)) {
      return node.map((child, index) => (
        <Fragment key={`${keyPrefix}-${index}`}>
          {walk(child, `${keyPrefix}-${index}`)}
        </Fragment>
      ));
    }

    // Elements are returned untouched; their own renderer handles their text.
    return node;
  };

  return walk(children, "c");
}

export function MarkdownAnswer({
  content,
  citations,
}: {
  content: string;
  citations: Citation[];
}) {
  // Every block-level renderer that can contain prose runs children through the
  // citation injector.
  const withCitations =
    (Tag: keyof React.JSX.IntrinsicElements) =>
    ({ children, node, ...props }: { children?: ReactNode; node?: unknown }) => {
      const Component = Tag as React.ElementType;
      return (
        <Component {...props}>{injectCitations(children, citations)}</Component>
      );
    };

  const components: Components = {
    p: withCitations("p"),
    li: withCitations("li"),
    td: withCitations("td"),
    th: withCitations("th"),
    h1: withCitations("h1"),
    h2: withCitations("h2"),
    h3: withCitations("h3"),
    h4: withCitations("h4"),
    strong: withCitations("strong"),
    em: withCitations("em"),
    blockquote: withCitations("blockquote"),
    a: ({ children, href, ...props }) => (
      <a href={href} target="_blank" rel="noopener noreferrer" {...props}>
        {children}
      </a>
    ),
    // Deliberately *not* wrapped: a `[1]` inside code is literal text, not a
    // citation marker.
    code: ({ children, node, ...props }) => <code {...props}>{children}</code>,
  };

  return (
    <div className="answer-prose">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {content}
      </ReactMarkdown>
    </div>
  );
}
