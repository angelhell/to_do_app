import React, { useState } from 'react';
import { Check, Plus, X } from 'lucide-react';
import type { TodoSubtask } from '../types/todo.ts';

interface SubtaskEditorProps {
  inputId: string;
  subtasks: TodoSubtask[];
  onChange: (next: TodoSubtask[], toggledOnly?: boolean) => void;
  maxSubtasks?: number;
}

function makeSubtaskId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().slice(0, 12);
  }
  return `sub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export const SubtaskEditor: React.FC<SubtaskEditorProps> = ({
  inputId,
  subtasks,
  onChange,
  maxSubtasks = 25,
}) => {
  const [draftTitle, setDraftTitle] = useState('');

  const completedCount = subtasks.filter((s) => s.completed).length;
  const percent =
    subtasks.length > 0 ? Math.round((completedCount / subtasks.length) * 100) : 0;

  const handleAdd = () => {
    const trimmed = draftTitle.trim().slice(0, 160);
    if (!trimmed || subtasks.length >= maxSubtasks) return;
    onChange([
      ...subtasks,
      {
        id: makeSubtaskId(),
        title: trimmed,
        completed: false,
      },
    ]);
    setDraftTitle('');
  };

  const handleToggle = (id: string) => {
    const next = subtasks.map((item) =>
      item.id === id ? { ...item, completed: !item.completed } : item,
    );
    onChange(next, true);
  };

  const handleRemove = (id: string) => {
    onChange(subtasks.filter((item) => item.id !== id));
  };

  const handleClearCompleted = () => {
    onChange(subtasks.filter((item) => !item.completed));
  };

  return (
    <div className="space-y-2.5">
      {subtasks.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            <span>
              {completedCount} of {subtasks.length} completed ({percent}%)
            </span>
            {completedCount > 0 && (
              <button
                type="button"
                onClick={handleClearCompleted}
                className="font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white underline underline-offset-2"
              >
                Clear done
              </button>
            )}
          </div>
          <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-emerald-600 transition-all duration-200"
              style={{ width: `${percent}%` }}
            />
          </div>
        </div>
      )}

      {subtasks.length > 0 && (
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800/80 bg-slate-50/60 dark:bg-slate-950/60">
          {subtasks.map((sub) => (
            <div
              key={sub.id}
              className="flex items-center justify-between gap-2 px-2.5 py-1.5 group"
            >
              <button
                type="button"
                onClick={() => handleToggle(sub.id)}
                aria-pressed={sub.completed}
                className="flex items-center gap-2.5 flex-1 min-w-0 text-left py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
              >
                <span
                  className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                    sub.completed
                      ? 'bg-emerald-600 border-emerald-600 text-white'
                      : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-transparent'
                  }`}
                >
                  <Check className="w-3 h-3 stroke-[2.5]" />
                </span>
                <span
                  className={`text-xs break-words ${
                    sub.completed
                      ? 'line-through text-slate-400 dark:text-slate-500'
                      : 'text-slate-800 dark:text-slate-200'
                  }`}
                >
                  {sub.title}
                </span>
              </button>

              <button
                type="button"
                onClick={() => handleRemove(sub.id)}
                aria-label={`Remove subtask "${sub.title}"`}
                className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded transition-colors shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {subtasks.length < maxSubtasks ? (
        <div className="flex items-center gap-2">
          <input
            id={inputId}
            type="text"
            value={draftTitle}
            onChange={(e) => setDraftTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                handleAdd();
              }
            }}
            placeholder="Add a subtask step and press Enter..."
            maxLength={160}
            className="flex-1 min-w-0 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-blue-600"
          />
          <button
            type="button"
            onClick={handleAdd}
            disabled={!draftTitle.trim()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Add step
          </button>
        </div>
      ) : (
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          Maximum of {maxSubtasks} subtasks reached for this task.
        </p>
      )}
    </div>
  );
};
