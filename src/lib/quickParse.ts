import type { TagColor, TodoPriority, TodoRecurrence, TodoTag } from '../types/todo.ts';

const TAG_PALETTE: readonly TagColor[] = [
  'blue',
  'emerald',
  'amber',
  'rose',
  'violet',
  'slate',
];

function pickTagColor(name: string, existingTags: TodoTag[]): TagColor {
  const existing = existingTags.find(
    (t) => t.name.toLowerCase() === name.toLowerCase(),
  );
  if (existing) return existing.color;
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return TAG_PALETTE[hash % TAG_PALETTE.length];
}

export interface ParsedQuickTask {
  cleanTitle: string;
  priority: TodoPriority | null;
  recurrence: TodoRecurrence | null;
  tags: TodoTag[];
  dueAt: Date | null;
  tokensFound: boolean;
  matchedLabels: string[];
}

const WEEKDAY_MAP: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};

function formatShortDatePreview(date: Date, hasExplicitTime: boolean): string {
  const datePart = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
  }).format(date);
  if (!hasExplicitTime) return datePart;
  const timePart = new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
  return `${datePart}, ${timePart}`;
}

function getNextWeekdayDate(base: Date, targetDay: number): Date {
  const result = new Date(base.getTime());
  const currentDay = result.getDay();
  let diff = targetDay - currentDay;
  if (diff <= 0) {
    diff += 7;
  }
  result.setDate(result.getDate() + diff);
  return result;
}

function stripRange(source: string, start: number, end: number): string {
  return `${source.slice(0, start)} ${source.slice(end)}`;
}

export function parseQuickTaskInput(
  raw: string,
  existingTags: TodoTag[],
  now: Date = new Date(),
): ParsedQuickTask {
  let working = raw;
  const matchedLabels: string[] = [];

  // 1. Extract #tags (up to 8)
  const tags: TodoTag[] = [];
  const seenTags = new Set<string>();
  working = working.replace(
    /(^|\s)#([a-zA-Z0-9][a-zA-Z0-9_-]{0,23})\b/g,
    (match, prefix: string, rawTag: string) => {
      const key = rawTag.toLowerCase();
      if (!seenTags.has(key) && tags.length < 8) {
        seenTags.add(key);
        const existing = existingTags.find((t) => t.name.toLowerCase() === key);
        const finalName = existing ? existing.name : rawTag;
        tags.push({
          name: finalName,
          color: pickTagColor(finalName, existingTags),
        });
        matchedLabels.push(`#${finalName}`);
      }
      return prefix;
    },
  );

  // 2. Extract priority tokens (!urgent, !high, !medium, !low, p1..p4)
  let priority: TodoPriority | null = null;
  const priorityMatch = working.match(
    /(?:^|\s)(!(urgent|high|medium|low)|p([1-4]))(?=\s|$)/i,
  );
  if (priorityMatch && priorityMatch.index !== undefined) {
    const token = (priorityMatch[2] || priorityMatch[3] || '').toLowerCase();
    if (token === 'urgent' || token === '1') priority = 'urgent';
    else if (token === 'high' || token === '2') priority = 'high';
    else if (token === 'medium' || token === '3') priority = 'medium';
    else if (token === 'low' || token === '4') priority = 'low';

    if (priority) {
      const start = priorityMatch.index;
      const end = start + priorityMatch[0].length;
      working = stripRange(working, start, end);
      matchedLabels.push(`Priority: ${priority[0].toUpperCase()}${priority.slice(1)}`);
    }
  }

  // 3. Extract recurrence tokens
  let recurrence: TodoRecurrence | null = null;
  const recurrencePatterns: { regex: RegExp; value: TodoRecurrence; label: string }[] = [
    {
      regex: /(?:^|\s)\b(every\s+weekday|weekdays|every\s+weekdays)\b(?=\s|$)/i,
      value: 'weekdays',
      label: 'Repeat: Weekdays',
    },
    {
      regex: /(?:^|\s)\b(every\s+day|daily)\b(?=\s|$)/i,
      value: 'daily',
      label: 'Repeat: Daily',
    },
    {
      regex: /(?:^|\s)\b(every\s+week|weekly)\b(?=\s|$)/i,
      value: 'weekly',
      label: 'Repeat: Weekly',
    },
    {
      regex: /(?:^|\s)\b(every\s+month|monthly)\b(?=\s|$)/i,
      value: 'monthly',
      label: 'Repeat: Monthly',
    },
  ];
  for (const pat of recurrencePatterns) {
    const m = working.match(pat.regex);
    if (m && m.index !== undefined) {
      recurrence = pat.value;
      working = stripRange(working, m.index, m.index + m[0].length);
      matchedLabels.push(pat.label);
      break;
    }
  }

  // 4. Extract relative offset ("in 2 hours", "in 30 mins", "in 3 days")
  let dueAt: Date | null = null;
  let hasExplicitTime = false;

  const relMatch = working.match(
    /(?:^|\s)\bin\s+(\d{1,3})\s+(min|mins|minute|minutes|hr|hrs|hour|hours|day|days)\b(?=\s|$)/i,
  );
  if (relMatch && relMatch.index !== undefined) {
    const amount = Number(relMatch[1]);
    const unit = relMatch[2].toLowerCase();
    if (Number.isFinite(amount) && amount > 0) {
      const target = new Date(now.getTime());
      if (unit.startsWith('min')) {
        target.setMinutes(target.getMinutes() + amount);
        hasExplicitTime = true;
      } else if (unit.startsWith('h')) {
        target.setHours(target.getHours() + amount);
        hasExplicitTime = true;
      } else if (unit.startsWith('d')) {
        target.setDate(target.getDate() + amount);
        target.setHours(17, 0, 0, 0);
      }
      dueAt = target;
      working = stripRange(working, relMatch.index, relMatch.index + relMatch[0].length);
    }
  }

  // 5. Extract calendar keyword ("today", "tonight", "tomorrow", "tmrw", "next week", weekdays)
  if (!dueAt) {
    let baseDate: Date | null = null;

    const todayMatch = working.match(/(?:^|\s)\b(today|tonight)\b(?=\s|$)/i);
    if (todayMatch && todayMatch.index !== undefined) {
      baseDate = new Date(now.getTime());
      if (todayMatch[1].toLowerCase() === 'tonight') {
        baseDate.setHours(20, 0, 0, 0);
        hasExplicitTime = true;
      } else {
        baseDate.setHours(17, 0, 0, 0);
      }
      working = stripRange(working, todayMatch.index, todayMatch.index + todayMatch[0].length);
    }

    if (!baseDate) {
      const tmrwMatch = working.match(/(?:^|\s)\b(tomorrow|tmrw|tmw)\b(?=\s|$)/i);
      if (tmrwMatch && tmrwMatch.index !== undefined) {
        baseDate = new Date(now.getTime());
        baseDate.setDate(baseDate.getDate() + 1);
        baseDate.setHours(17, 0, 0, 0);
        working = stripRange(working, tmrwMatch.index, tmrwMatch.index + tmrwMatch[0].length);
      }
    }

    if (!baseDate) {
      const nextWeekMatch = working.match(/(?:^|\s)\bnext\s+week\b(?=\s|$)/i);
      if (nextWeekMatch && nextWeekMatch.index !== undefined) {
        baseDate = new Date(now.getTime());
        baseDate.setDate(baseDate.getDate() + 7);
        baseDate.setHours(17, 0, 0, 0);
        working = stripRange(
          working,
          nextWeekMatch.index,
          nextWeekMatch.index + nextWeekMatch[0].length,
        );
      }
    }

    if (!baseDate) {
      const weekdayRegex =
        /(?:^|\s)(?:(?:on|next)\s+)?\b(mon|monday|tue|tues|tuesday|wed|wednesday|thu|thur|thurs|thursday|fri|friday|sat|saturday|sun|sunday)\b(?=\s|$)/i;
      const wdMatch = working.match(weekdayRegex);
      if (wdMatch && wdMatch.index !== undefined) {
        const dayIndex = WEEKDAY_MAP[wdMatch[1].toLowerCase()];
        if (dayIndex !== undefined) {
          baseDate = getNextWeekdayDate(now, dayIndex);
          baseDate.setHours(17, 0, 0, 0);
          working = stripRange(working, wdMatch.index, wdMatch.index + wdMatch[0].length);
        }
      }
    }

    // Extract explicit time ("at 5pm", "at 14:30", "at 9:15 am")
    const timeMatch = working.match(
      /(?:^|\s)(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|(?:^|\s)at\s+(\d{1,2}):(\d{2})\b(?=\s|$)/i,
    );
    if (timeMatch && timeMatch.index !== undefined) {
      let hours = Number(timeMatch[1] ?? timeMatch[4]);
      const minutes = Number(timeMatch[2] ?? timeMatch[5] ?? '0');
      const meridiem = timeMatch[3]?.toLowerCase();

      if (
        Number.isFinite(hours) &&
        Number.isFinite(minutes) &&
        minutes >= 0 &&
        minutes <= 59 &&
        ((meridiem && hours >= 1 && hours <= 12) || (!meridiem && hours >= 0 && hours <= 23))
      ) {
        if (meridiem === 'pm' && hours < 12) hours += 12;
        if (meridiem === 'am' && hours === 12) hours = 0;

        const target = baseDate ? new Date(baseDate.getTime()) : new Date(now.getTime());
        target.setHours(hours, minutes, 0, 0);
        // If no calendar date token was provided and time already passed today, schedule tomorrow
        if (!baseDate && target.getTime() <= now.getTime()) {
          target.setDate(target.getDate() + 1);
        }
        baseDate = target;
        hasExplicitTime = true;
        working = stripRange(
          working,
          timeMatch.index,
          timeMatch.index + timeMatch[0].length,
        );
      }
    }

    if (baseDate) {
      dueAt = baseDate;
    }
  }

  if (dueAt) {
    matchedLabels.push(`Due: ${formatShortDatePreview(dueAt, hasExplicitTime)}`);
  }

  const collapsed = working.replace(/\s{2,}/g, ' ').trim();
  const cleanTitle = collapsed.length > 0 ? collapsed : raw.trim();
  const tokensFound =
    tags.length > 0 || priority !== null || recurrence !== null || dueAt !== null;

  return {
    cleanTitle,
    priority,
    recurrence,
    tags,
    dueAt,
    tokensFound,
    matchedLabels,
  };
}
