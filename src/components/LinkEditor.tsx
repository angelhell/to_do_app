import React, { useState } from 'react';
import { Code2, FileText, Globe, Link2, Palette, Plus, X } from 'lucide-react';
import { getLinkPreview, normalizeClientLinkUrl } from '../lib/taskMeta.ts';
import type { TodoLink } from '../types/todo.ts';

interface LinkEditorProps {
  links: TodoLink[];
  onChange: (nextLinks: TodoLink[]) => void;
  inputId?: string;
}

export function LinkKindIcon({ kind }: { kind: 'code' | 'doc' | 'design' | 'web' }) {
  if (kind === 'code') return <Code2 className="w-3 h-3 shrink-0 text-slate-500 dark:text-slate-400" />;
  if (kind === 'doc') return <FileText className="w-3 h-3 shrink-0 text-blue-600 dark:text-blue-400" />;
  if (kind === 'design') return <Palette className="w-3 h-3 shrink-0 text-violet-600 dark:text-violet-400" />;
  return <Globe className="w-3 h-3 shrink-0 text-slate-500 dark:text-slate-400" />;
}

export function LinkEditor({ links, onChange, inputId }: LinkEditorProps) {
  const [urlInput, setUrlInput] = useState('');
  const [labelInput, setLabelInput] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);

  const handleAddLink = () => {
    if (links.length >= 8) {
      setUrlError('Maximum 8 links per task.');
      return;
    }

    const normalized = normalizeClientLinkUrl(urlInput);
    if (!normalized.url) {
      setUrlError(normalized.error || 'Enter a valid web URL.');
      return;
    }

    if (links.some((item) => item.url === normalized.url)) {
      setUrlError('This link is already attached.');
      return;
    }

    const cleanLabel = labelInput.trim().slice(0, 60);
    onChange([...links, { url: normalized.url, label: cleanLabel }]);
    setUrlInput('');
    setLabelInput('');
    setUrlError(null);
  };

  const handleRemoveLink = (url: string) => {
    onChange(links.filter((item) => item.url !== url));
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Link2 className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            id={inputId}
            type="text"
            value={urlInput}
            maxLength={2048}
            onChange={(e) => {
              setUrlInput(e.target.value);
              if (urlError) setUrlError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddLink();
              }
            }}
            placeholder="https://docs.example.com/guide"
            className="w-full pl-8 pr-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600"
          />
        </div>

        <input
          type="text"
          value={labelInput}
          maxLength={60}
          onChange={(e) => setLabelInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleAddLink();
            }
          }}
          placeholder="Label (optional)"
          aria-label="Reference link label"
          className="w-40 sm:w-44 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600"
        />

        <button
          type="button"
          disabled={!urlInput.trim() || links.length >= 8}
          onClick={handleAddLink}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          Add link
        </button>
      </div>

      {urlError && (
        <p className="text-[11px] text-red-600 dark:text-red-400">{urlError}</p>
      )}

      {links.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {links.map((link) => {
            const preview = getLinkPreview(link);
            if (!preview) return null;
            return (
              <span
                key={link.url}
                title={preview.href}
                className="inline-flex items-center gap-1.5 pl-2 pr-1 py-0.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-md max-w-full"
              >
                <LinkKindIcon kind={preview.kind} />
                <span className="truncate max-w-[180px]">{preview.primaryText}</span>
                {preview.secondaryText && (
                  <span className="text-slate-400 dark:text-slate-500 truncate max-w-[140px]">
                    · {preview.secondaryText}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => handleRemoveLink(link.url)}
                  aria-label={`Remove link ${preview.primaryText}`}
                  className="p-0.5 rounded text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
