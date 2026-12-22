import React, { useState } from 'react';
import { Check, RotateCcw, Tag, Trash2, X } from 'lucide-react';
import { PRIORITY_META, TAG_COLORS, getTagStyle } from '../lib/taskMeta.ts';
import type { TagColor, TodoPriority, TodoTag } from '../types/todo.ts';

interface BatchActionBarProps {
  selectedCount: number;
  allVisibleSelected: boolean;
  busy: boolean;
  availableTags: TodoTag[];
  onToggleSelectAllVisible: () => void;
  onClearSelection: () => void;
  onBatchComplete: () => void;
  onBatchReopen: () => void;
  onBatchPriority: (priority: TodoPriority) => void;
  onBatchAddTag: (tag: TodoTag) => void;
  onBatchDelete: () => void;
}

export function BatchActionBar({
  selectedCount,
  allVisibleSelected,
  busy,
  availableTags,
  onToggleSelectAllVisible,
  onClearSelection,
  onBatchComplete,
  onBatchReopen,
  onBatchPriority,
  onBatchAddTag,
  onBatchDelete,
}: BatchActionBarProps) {
  const [showTagPicker, setShowTagPicker] = useState(false);
  const [tagName, setTagName] = useState('');
  const [tagColor, setTagColor] = useState<TagColor>('blue');
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (selectedCount === 0) return null;

  const handleApplyTag = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = tagName.trim().slice(0, 24);
    if (!trimmed) return;
    onBatchAddTag({ name: trimmed, color: tagColor });
    setTagName('');
    setShowTagPicker(false);
  };

  return (
    <div
      role="region"
      aria-label="Batch task actions"
      className="bg-slate-900 dark:bg-slate-800 text-white rounded-xl px-4 py-2.5 space-y-2.5 border border-slate-800 dark:border-slate-700"
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-3">
          <span className="text-xs font-semibold tabular-nums whitespace-nowrap">
            {selectedCount} {selectedCount === 1 ? 'task' : 'tasks'} selected
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={onToggleSelectAllVisible}
            className="text-xs text-slate-300 hover:text-white underline underline-offset-2 whitespace-nowrap"
          >
            {allVisibleSelected ? 'Deselect visible' : 'Select all visible'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setConfirmDelete(false);
              onBatchComplete();
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white rounded-md transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            <Check className="w-3.5 h-3.5" />
            Complete
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setConfirmDelete(false);
              onBatchReopen();
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-slate-800 dark:bg-slate-700 hover:bg-slate-700 dark:hover:bg-slate-600 text-slate-100 rounded-md transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reopen
          </button>

          <label className="sr-only" htmlFor="batch-priority-select">
            Set priority for selected tasks
          </label>
          <select
            id="batch-priority-select"
            disabled={busy}
            value=""
            onChange={(e) => {
              const val = e.target.value as TodoPriority | '';
              if (!val) return;
              setConfirmDelete(false);
              onBatchPriority(val);
            }}
            className="px-2.5 py-1 text-xs font-medium bg-slate-800 dark:bg-slate-700 hover:bg-slate-700 dark:hover:bg-slate-600 text-slate-100 rounded-md border border-slate-700 dark:border-slate-600 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="">Set priority...</option>
            {(['urgent', 'high', 'medium', 'low'] as const).map((p) => (
              <option key={p} value={p}>
                {PRIORITY_META[p].label}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setConfirmDelete(false);
              setShowTagPicker((prev) => !prev);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-slate-800 dark:bg-slate-700 hover:bg-slate-700 dark:hover:bg-slate-600 text-slate-100 rounded-md transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            <Tag className="w-3.5 h-3.5" />
            Add tag
          </button>

          {confirmDelete ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setConfirmDelete(false);
                  onBatchDelete();
                }}
                className="px-2.5 py-1 text-xs font-medium bg-red-600 hover:bg-red-500 text-white rounded-md transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                Confirm delete ({selectedCount})
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmDelete(false)}
                className="px-2 py-1 text-xs text-slate-300 hover:text-white"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setShowTagPicker(false);
                setConfirmDelete(true);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-200 bg-red-950/70 hover:bg-red-900 text-red-100 rounded-md transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete
            </button>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setConfirmDelete(false);
              setShowTagPicker(false);
              onClearSelection();
            }}
            aria-label="Clear selection"
            className="p-1 text-slate-400 hover:text-white rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {showTagPicker && (
        <form
          onSubmit={handleApplyTag}
          className="pt-2 border-t border-slate-800 dark:border-slate-700 flex flex-wrap items-center gap-2"
        >
          <input
            type="text"
            value={tagName}
            maxLength={24}
            onChange={(e) => setTagName(e.target.value)}
            placeholder="Tag name to apply..."
            className="px-2.5 py-1 text-xs bg-slate-950 text-white placeholder:text-slate-400 border border-slate-700 rounded-md focus:outline-none focus:border-blue-500 min-w-[160px]"
          />

          <div className="flex items-center gap-1">
            {TAG_COLORS.map((c) => (
              <button
                key={c.key}
                type="button"
                aria-label={`${c.label} color`}
                onClick={() => setTagColor(c.key)}
                className={`w-5 h-5 rounded-full flex items-center justify-center ${
                  tagColor === c.key ? 'ring-2 ring-white ring-offset-1 ring-offset-slate-900' : 'opacity-75 hover:opacity-100'
                }`}
              >
                <span className={`w-3.5 h-3.5 rounded-full ${c.swatchClass}`} />
              </button>
            ))}
          </div>

          <button
            type="submit"
            disabled={!tagName.trim() || busy}
            className="px-2.5 py-1 text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white rounded-md disabled:opacity-45"
          >
            Apply to {selectedCount}
          </button>

          {availableTags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 ml-1">
              <span className="text-[11px] text-slate-400">Existing:</span>
              {availableTags.slice(0, 5).map((t) => {
                const style = getTagStyle(t.color);
                return (
                  <button
                    key={t.name}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      onBatchAddTag(t);
                      setShowTagPicker(false);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-md"
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${style.swatchClass}`} />
                    {t.name}
                  </button>
                );
              })}
            </div>
          )}
        </form>
      )}
    </div>
  );
}
