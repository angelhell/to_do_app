import React, { useEffect, useState } from 'react';
import { BookOpen, Copy, Download, Trash2, Check } from 'lucide-react';

export const NoteEditor: React.FC = () => {
  const [noteContent, setNoteContent] = useState<string>(() => {
    return (
      localStorage.getItem('todos_scratchpad_note') ||
      '# Project Scratchpad & Notes\n\n- Brainstorming session\n- Meeting minutes\n- Architecture decisions\n'
    );
  });
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    localStorage.setItem('todos_scratchpad_note', noteContent);
  }, [noteContent]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(noteContent);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore
    }
  };

  const handleDownload = () => {
    const blob = new Blob([noteContent], { type: 'text/markdown;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `workspace-notes-${new Date().toISOString().slice(0, 10)}.md`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleClear = () => {
    if (window.confirm('Clear all scratchpad notes?')) {
      setNoteContent('');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-violet-50 dark:bg-violet-950/60 rounded-xl text-violet-600 dark:text-violet-400">
            <BookOpen className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Scratchpad & Notes
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Contextual side-by-side markdown note editor for meeting minutes and task planning
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 rounded-lg transition-colors flex items-center gap-1.5"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 rounded-lg transition-colors flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            Export .md
          </button>
          <button
            type="button"
            onClick={handleClear}
            className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
            title="Clear notes"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs">
        <textarea
          rows={16}
          value={noteContent}
          onChange={(e) => setNoteContent(e.target.value)}
          placeholder="Type or paste meeting notes, markdown ideas, or architecture specs here..."
          className="w-full font-mono text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-4 focus:outline-none focus:border-violet-600 leading-relaxed resize-y"
        />
        <p className="mt-2 text-[11px] text-slate-400 dark:text-slate-500">
          Notes autosave instantly to browser local storage for persistent access across sessions.
        </p>
      </div>
    </div>
  );
};
