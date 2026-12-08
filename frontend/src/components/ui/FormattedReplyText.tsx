"use client";

import { Fragment } from "react";
import { parseReplyBlocks, type InlineToken } from "@/lib/atlasFormatting";

interface FormattedReplyTextProps {
  text: string;
  className?: string;
}

function renderInlineTokens(tokens: InlineToken[], keyPrefix: string) {
  return tokens.map((tok, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (tok.type === "bold") {
      return (
        <strong key={key} className="font-semibold text-ink-primary">
          {tok.value}
        </strong>
      );
    }
    if (tok.type === "code") {
      return (
        <code
          key={key}
          className="rounded-[4px] border border-border bg-surface px-1.5 py-0.5 font-mono text-[0.86em] text-ink-primary"
        >
          {tok.value}
        </code>
      );
    }
    return <Fragment key={key}>{tok.value}</Fragment>;
  });
}

export default function FormattedReplyText({
  text,
  className = "",
}: FormattedReplyTextProps) {
  const blocks = parseReplyBlocks(text);

  if (blocks.length === 0) {
    return null;
  }

  return (
    <div className={`flex min-w-0 flex-col gap-2 text-sm leading-6 break-words ${className}`}>
      {blocks.map((block, blockIdx) => {
        if (block.type === "ul") {
          return (
            <ul
              key={blockIdx}
              className="list-disc space-y-1 pl-5 text-sm leading-6 break-words"
            >
              {block.items.map((itemTokens, itemIdx) => (
                <li key={itemIdx}>{renderInlineTokens(itemTokens, `${blockIdx}-${itemIdx}`)}</li>
              ))}
            </ul>
          );
        }
        if (block.type === "ol") {
          return (
            <ol
              key={blockIdx}
              className="list-decimal space-y-1 pl-5 text-sm leading-6 break-words"
            >
              {block.items.map((itemTokens, itemIdx) => (
                <li key={itemIdx}>{renderInlineTokens(itemTokens, `${blockIdx}-${itemIdx}`)}</li>
              ))}
            </ol>
          );
        }
        return (
          <p key={blockIdx} className="min-w-0 break-words">
            {renderInlineTokens(block.tokens, `${blockIdx}`)}
          </p>
        );
      })}
    </div>
  );
}
