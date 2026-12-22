import type { TagColor, TodoPriority } from '../types/todo.ts';

export const PRIORITY_ORDER: Record<TodoPriority, number> = {
  urgent: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export const PRIORITY_META: Record<
  TodoPriority,
  {
    label: string;
    badgeClass: string;
    dotClass: string;
  }
> = {
  urgent: {
    label: 'Urgent',
    badgeClass:
      'text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border-red-200 dark:border-red-900/80',
    dotClass: 'bg-red-600 dark:bg-red-400',
  },
  high: {
    label: 'High',
    badgeClass:
      'text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-900/80',
    dotClass: 'bg-amber-600 dark:bg-amber-400',
  },
  medium: {
    label: 'Medium',
    badgeClass:
      'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-900/70',
    dotClass: 'bg-blue-600 dark:bg-blue-400',
  },
  low: {
    label: 'Low',
    badgeClass:
      'text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700',
    dotClass: 'bg-slate-400 dark:bg-slate-500',
  },
};

export const TAG_COLORS: readonly {
  key: TagColor;
  label: string;
  swatchClass: string;
  chipClass: string;
}[] = [
  {
    key: 'blue',
    label: 'Blue',
    swatchClass: 'bg-blue-600',
    chipClass:
      'text-blue-800 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/50 border-blue-200 dark:border-blue-900/80 hover:bg-blue-100 dark:hover:bg-blue-900/60',
  },
  {
    key: 'emerald',
    label: 'Green',
    swatchClass: 'bg-emerald-600',
    chipClass:
      'text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-900/80 hover:bg-emerald-100 dark:hover:bg-emerald-900/60',
  },
  {
    key: 'amber',
    label: 'Amber',
    swatchClass: 'bg-amber-500',
    chipClass:
      'text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-900/80 hover:bg-amber-100 dark:hover:bg-amber-900/60',
  },
  {
    key: 'rose',
    label: 'Rose',
    swatchClass: 'bg-rose-600',
    chipClass:
      'text-rose-800 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-900/80 hover:bg-rose-100 dark:hover:bg-rose-900/60',
  },
  {
    key: 'violet',
    label: 'Violet',
    swatchClass: 'bg-violet-600',
    chipClass:
      'text-violet-800 dark:text-violet-300 bg-violet-50 dark:bg-violet-950/50 border-violet-200 dark:border-violet-900/80 hover:bg-violet-100 dark:hover:bg-violet-900/60',
  },
  {
    key: 'slate',
    label: 'Slate',
    swatchClass: 'bg-slate-500',
    chipClass:
      'text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700',
  },
];

export function getTagStyle(color: TagColor) {
  return TAG_COLORS.find((c) => c.key === color) ?? TAG_COLORS[0];
}
