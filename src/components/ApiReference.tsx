import React, { useState } from 'react';
import { Play, Copy, Check } from 'lucide-react';
import { apiFetch } from '../lib/firebase.ts';

interface EndpointDef {
  id: string;
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  summary: string;
  defaultTarget: string;
  defaultBody?: string;
}

const ENDPOINTS: EndpointDef[] = [
  {
    id: 'list',
    method: 'GET',
    path: '/api/todos',
    summary:
      'List tasks ordered by position (?status=active|completed|upcoming|overdue, ?priority=urgent|high|medium|low, ?tag=name, ?q=search)',
    defaultTarget: '/api/todos',
  },
  {
    id: 'show',
    method: 'GET',
    path: '/api/todos/:id',
    summary: 'Retrieve a single task by numeric ID',
    defaultTarget: '/api/todos/1',
  },
  {
    id: 'create',
    method: 'POST',
    path: '/api/todos',
    summary:
      'Create a task with priority, recurrence, subtasks checklist, tags, links, dueAt, and reminderAt',
    defaultTarget: '/api/todos',
    defaultBody: JSON.stringify(
      {
        title: 'Weekly API audit',
        description: 'Created from the interactive REST API runner',
        priority: 'high',
        recurrence: 'weekly',
        subtasks: [
          { id: 's1', title: 'Review slow query logs', completed: false },
          { id: 's2', title: 'Verify WebSocket broadcast metrics', completed: false },
        ],
        tags: [
          { name: 'api', color: 'blue' },
          { name: 'review', color: 'emerald' },
        ],
        links: [
          { url: 'https://developer.mozilla.org/en-US/docs/Web/API', label: 'MDN Web APIs' },
        ],
        dueAt: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString(),
        reminderAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
      },
      null,
      2,
    ),
  },
  {
    id: 'update',
    method: 'PATCH',
    path: '/api/todos/:id',
    summary:
      'Update fields (completing a recurring task automatically spawns nextOccurrence)',
    defaultTarget: '/api/todos/1',
    defaultBody: JSON.stringify(
      {
        priority: 'urgent',
        completed: true,
      },
      null,
      2,
    ),
  },
  {
    id: 'batch',
    method: 'POST',
    path: '/api/todos/batch',
    summary: 'Batch complete, reopen, set priority, add/remove tag, or delete multiple task IDs',
    defaultTarget: '/api/todos/batch',
    defaultBody: JSON.stringify(
      {
        ids: [1, 2],
        action: 'priority',
        priority: 'high',
      },
      null,
      2,
    ),
  },
  {
    id: 'reorder',
    method: 'POST',
    path: '/api/todos/reorder',
    summary: 'Persist manual task ordering across devices',
    defaultTarget: '/api/todos/reorder',
    defaultBody: JSON.stringify(
      {
        orderedIds: [1, 2, 3],
      },
      null,
      2,
    ),
  },
  {
    id: 'timeline',
    method: 'GET',
    path: '/api/todos/:id/timeline',
    summary: 'Fetch task comments and automatic audit activity log',
    defaultTarget: '/api/todos/1/timeline',
  },
  {
    id: 'comment',
    method: 'POST',
    path: '/api/todos/:id/comments',
    summary: 'Post a discussion comment and append an audit log entry',
    defaultTarget: '/api/todos/1/comments',
    defaultBody: JSON.stringify(
      {
        body: 'Verified schema migration and real-time sync across tabs.',
        authorName: 'Workspace member',
      },
      null,
      2,
    ),
  },
  {
    id: 'activity',
    method: 'POST',
    path: '/api/todos/:id/activity',
    summary: 'Log a completed Pomodoro focus session to task activity history',
    defaultTarget: '/api/todos/1/activity',
    defaultBody: JSON.stringify(
      {
        action: 'focus_logged',
        summary: 'Completed 25m Pomodoro focus session',
      },
      null,
      2,
    ),
  },
  {
    id: 'delete',
    method: 'DELETE',
    path: '/api/todos/:id',
    summary: 'Delete a task by numeric ID',
    defaultTarget: '/api/todos/1',
  },
];

interface ApiReferenceProps {
  onDataMutated: () => void;
}

export function ApiReference({ onDataMutated }: ApiReferenceProps) {
  const [selectedId, setSelectedId] = useState<string>('list');
  const selected = ENDPOINTS.find((ep) => ep.id === selectedId) ?? ENDPOINTS[0];

  const [targetUrl, setTargetUrl] = useState<string>(selected.defaultTarget);
  const [requestBody, setRequestBody] = useState<string>(selected.defaultBody ?? '');
  const [loading, setLoading] = useState(false);
  const [statusLine, setStatusLine] = useState<string | null>(null);
  const [responseText, setResponseText] = useState<string>('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleSelectEndpoint = (ep: EndpointDef) => {
    setSelectedId(ep.id);
    setTargetUrl(ep.defaultTarget);
    setRequestBody(ep.defaultBody ?? '');
    setStatusLine(null);
    setResponseText('');
  };

  const handleCopyPath = async (ep: EndpointDef) => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${ep.defaultTarget}`);
      setCopiedId(ep.id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  const handleRunRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setStatusLine(null);

    try {
      const init: RequestInit = {
        method: selected.method,
      };

      if (selected.method === 'POST' || selected.method === 'PATCH') {
        init.body = requestBody;
      }

      const res = await apiFetch(targetUrl, init);
      const raw = await res.text();
      setStatusLine(`${res.status} ${res.statusText}`);

      try {
        const parsed = JSON.parse(raw);
        setResponseText(JSON.stringify(parsed, null, 2));
      } catch {
        setResponseText(raw);
      }

      if (res.ok && selected.method !== 'GET') {
        onDataMutated();
      }
    } catch (err: unknown) {
      setStatusLine('Request failed');
      setResponseText(err instanceof Error ? err.message : 'Network error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          REST API Reference
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Every mutation persists in Cloud SQL PostgreSQL and broadcasts live updates over WebSockets.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_1.15fr] gap-6 items-start">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
          {ENDPOINTS.map((ep) => {
            const isSelected = ep.id === selected.id;
            return (
              <div
                key={ep.id}
                className={`p-4 transition-colors ${
                  isSelected
                    ? 'bg-slate-50 dark:bg-slate-800/70'
                    : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => handleSelectEndpoint(ep)}
                    className="flex items-center gap-3 text-left min-w-0 flex-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
                  >
                    <span className="font-mono text-xs font-medium text-blue-700 dark:text-blue-400 w-14 shrink-0">
                      {ep.method}
                    </span>
                    <span className="font-mono text-sm text-slate-900 dark:text-slate-100 truncate">
                      {ep.path}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopyPath(ep)}
                    aria-label={`Copy ${ep.path} URL`}
                    className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
                  >
                    {copiedId === ep.id ? (
                      <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                  </button>
                </div>
                <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400 pl-[68px]">
                  {ep.summary}
                </p>
              </div>
            );
          })}
        </div>

        <form
          onSubmit={handleRunRequest}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Live Request Runner
            </h2>
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {selected.method}
            </span>
          </div>

          <div>
            <label
              htmlFor="api-target-url"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Endpoint Path
            </label>
            <input
              id="api-target-url"
              type="text"
              value={targetUrl}
              onChange={(e) => setTargetUrl(e.target.value)}
              className="w-full px-3 py-2 font-mono text-sm text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-blue-600"
            />
          </div>

          {(selected.method === 'POST' || selected.method === 'PATCH') && (
            <div>
              <label
                htmlFor="api-request-body"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                JSON Body
              </label>
              <textarea
                id="api-request-body"
                rows={7}
                value={requestBody}
                onChange={(e) => setRequestBody(e.target.value)}
                className="w-full px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-blue-600"
              />
            </div>
          )}

          <div className="flex items-center justify-between gap-3">
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 dark:bg-blue-600 rounded-lg hover:bg-slate-800 dark:hover:bg-blue-500 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              {loading ? 'Sending...' : 'Send Request'}
            </button>

            {statusLine && (
              <span className="font-mono text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                Status: {statusLine}
              </span>
            )}
          </div>

          {responseText && (
            <div>
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Response
              </div>
              <pre className="p-3.5 bg-slate-950 text-slate-100 border border-slate-800 rounded-lg font-mono text-xs overflow-x-auto max-h-72">
                {responseText}
              </pre>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
