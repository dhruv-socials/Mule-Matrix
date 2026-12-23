import React, { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronsLeftRight, Copy } from 'lucide-react';
import { cn } from './cn';
import { truncateMiddle } from './format';
import { useToast } from './Toast';

/** Copies text to the clipboard; falls back to a hidden textarea when the async API is unavailable. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export interface HashProps {
  /** Full value, for example a 64-hex SHA-256 or a UUID */
  value: string | null | undefined;
  /**
   * What the hash belongs to, used in accessible names: "block L-0012" gives
   * "Copy hash of block L-0012". Default "this value".
   */
  label?: string;
  /** Characters kept at the start and end (default 8 and 8) */
  head?: number;
  tail?: number;
  /** Show the copy button (default true) */
  copyable?: boolean;
  /** Show an expand toggle that reveals the full value inline (default false) */
  expandable?: boolean;
  /** Kind word for messages: "hash", "Merkle root", "ID" (default "hash") */
  kind?: string;
  /** Text when value is empty */
  empty?: string;
  /** Visual state: flame text for the selected trail, danger for a broken link */
  tone?: 'default' | 'muted' | 'danger';
  className?: string;
}

/**
 * Hash: JetBrains Mono 12px, middle-truncated 8…8. The full value is always reachable: title
 * tooltip, screen-reader text, the copy button and the optional expand toggle.
 */
export const Hash: React.FC<HashProps> = ({
  value,
  label = 'this value',
  head = 8,
  tail = 8,
  copyable = true,
  expandable = false,
  kind = 'hash',
  empty = 'Not recorded',
  tone = 'default',
  className,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const toast = useToast();
  const id = useId();
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);

  if (!value) {
    return <span className={cn('text-meta text-ink-muted', className)}>{empty}</span>;
  }

  const shown = expanded ? value : truncateMiddle(value, head, tail);
  const toneClass = tone === 'danger' ? 'text-danger' : tone === 'muted' ? 'text-ink-secondary' : 'text-ink';

  const onCopy = async () => {
    const ok = await copyText(value);
    if (ok) {
      setCopied(true);
      toast.announce(`${capitalise(kind)} copied`);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1500);
    } else {
      toast.error(`Could not copy the ${kind}`, 'Select the value and copy it manually.');
      setExpanded(true);
    }
  };

  return (
    <span className={cn('inline-flex min-w-0 max-w-full items-center gap-0.5 align-middle', className)}>
      <code
        id={id}
        title={value}
        className={cn('font-mono text-meta', expanded ? 'break-all whitespace-normal' : 'whitespace-nowrap', toneClass)}
      >
        <span className="sr-only">{`${capitalise(kind)} of ${label}: ${value}`}</span>
        <span aria-hidden="true">{shown}</span>
      </code>
      {expandable && value.length > head + tail + 1 && (
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          aria-expanded={expanded}
          aria-controls={id}
          aria-label={`${expanded ? 'Shorten' : 'Show full'} ${kind} of ${label}`}
          title={expanded ? 'Shorten' : 'Show full value'}
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-tag text-ink-secondary transition-colors duration-120 hover:bg-raised hover:text-ink"
        >
          <ChevronsLeftRight className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
        </button>
      )}
      {copyable && (
        <button
          type="button"
          onClick={onCopy}
          aria-label={`Copy ${kind} of ${label}`}
          title={copied ? 'Copied' : `Copy ${kind}`}
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-tag text-ink-secondary transition-colors duration-120 hover:bg-raised hover:text-ink"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-ink" strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <Copy className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
          )}
        </button>
      )}
    </span>
  );
};

const capitalise = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
