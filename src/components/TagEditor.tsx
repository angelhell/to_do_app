import React, { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { TAG_COLORS, getTagStyle } from '../lib/taskMeta.ts';
import type { TagColor, TodoTag } from '../types/todo.ts';

interface TagEditorProps {
  tags: TodoTag[];
  onChange: (nextTags: TodoTag[]) => void;
  availableTags?: TodoTag[];
  inputId?: string;
}

export function TagEditor({ tags, onChange, availableTags = [], inputId }: TagEditorProps) {
  const [nameInput, setNameInput] = useState('');
  const [color, setColor] = useState<TagColor>('blue');

  const addTag = (tagToAdd: TodoTag) => {
    const trimmed = tagToAdd.name.trim().slice(0, 24);
    if (!trimmed) return;
    if (tags.length >= 8) return;
    const key = trimmed.toLowerCase();
    if (tags.some((t) => t.name.toLowerCase() === key)) return;
    onChange([...tags, { name: trimmed, color: tagToAdd.color }]);
  };

  const handleAddFromInput = () => {
    if (!nameInput.trim()) return;
    addTag({ name: nameInput, color });
    setNameInput('');
  };

  const removeTag = (name: string) => {
    const key = name.toLowerCase();
    onChange(tags.filter((t) => t.name.toLowerCase() !== key));
  };

  const suggestions = availableTags.filter(
    (avail) => !tags.some((curr) => curr.name.toLowerCase() === avail.name.toLowerCase()),
  );

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <input
          id={inputId}
          type="text"
          value={nameInput}
          maxLength={24}
          onChange={(e) => setNameInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleAddFromInput();
            }
          }}
          placeholder="Add tag (e.g. backend, design)..."
          className="flex-1 min-w-[160px] px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-600"
        />

        <div className="flex items-center gap-1" role="radiogroup" aria-label="Tag color">
          {TAG_COLORS.map((c) => {
            const selected = color === c.key;
            return (
              <button
                key={c.key}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={`${c.label} tag color`}
                onClick={() => setColor(c.key)}
                className={`w-5 h-5 rounded-full flex items-center justify-center transition-transform ${
                  selected
                    ? 'ring-2 ring-offset-1 ring-slate-900 dark:ring-white dark:ring-offset-slate-900 scale-110'
                    : 'opacity-75 hover:opacity-100'
                }`}
              >
                <span className={`w-3.5 h-3.5 rounded-full ${c.swatchClass}`} />
              </button>
            );
          })}
        </div>

        <button
          type="button"
          disabled={!nameInput.trim() || tags.length >= 8}
          onClick={handleAddFromInput}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          Add tag
        </button>
      </div>

      {tags.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {tags.map((tag) => {
            const style = getTagStyle(tag.color);
            return (
              <span
                key={tag.name}
                className={`inline-flex items-center gap-1.5 pl-2 pr-1 py-0.5 text-[11px] font-medium rounded-md border ${style.chipClass}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${style.swatchClass}`} />
                <span>{tag.name}</span>
                <button
                  type="button"
                  onClick={() => removeTag(tag.name)}
                  aria-label={`Remove tag ${tag.name}`}
                  className="p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            );
          })}
        </div>
      )}

      {suggestions.length > 0 && tags.length < 8 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">Reuse:</span>
          {suggestions.slice(0, 6).map((avail) => {
            const style = getTagStyle(avail.color);
            return (
              <button
                key={avail.name}
                type="button"
                onClick={() => addTag(avail)}
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-500 rounded-md transition-colors"
              >
                <span className={`w-1.5 h-1.5 rounded-full ${style.swatchClass}`} />
                {avail.name}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
