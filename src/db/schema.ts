import { boolean, integer, jsonb, pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core';

export type TodoPriority = 'urgent' | 'high' | 'medium' | 'low';
export type TodoRecurrence = 'daily' | 'weekdays' | 'weekly' | 'monthly';
export type TagColor = 'slate' | 'blue' | 'emerald' | 'amber' | 'rose' | 'violet';

export interface TodoTag {
  name: string;
  color: TagColor;
}

export interface TodoLink {
  url: string;
  label: string;
}

export interface TodoSubtask {
  id: string;
  title: string;
  completed: boolean;
}

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const todos = pgTable('todos', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  completed: boolean('completed').notNull().default(false),
  priority: text('priority').notNull().default('medium'),
  recurrence: text('recurrence'),
  tags: jsonb('tags').$type<TodoTag[]>().notNull().default([]),
  links: jsonb('links').$type<TodoLink[]>().notNull().default([]),
  subtasks: jsonb('subtasks').$type<TodoSubtask[]>().notNull().default([]),
  estimatedMinutes: integer('estimated_minutes').notNull().default(0),
  actualMinutes: integer('actual_minutes').notNull().default(0),
  blockedByIds: jsonb('blocked_by_ids').$type<number[]>().notNull().default([]),
  position: integer('position').notNull().default(0),
  dueAt: timestamp('due_at'),
  reminderAt: timestamp('reminder_at'),
  authorUid: text('author_uid'),
  insertedAt: timestamp('inserted_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const todoComments = pgTable('todo_comments', {
  id: serial('id').primaryKey(),
  todoId: integer('todo_id')
    .notNull()
    .references(() => todos.id, { onDelete: 'cascade' }),
  authorName: text('author_name').notNull().default('Workspace member'),
  authorUid: text('author_uid'),
  body: text('body').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const todoActivities = pgTable('todo_activities', {
  id: serial('id').primaryKey(),
  todoId: integer('todo_id')
    .notNull()
    .references(() => todos.id, { onDelete: 'cascade' }),
  actorName: text('actor_name').notNull().default('Workspace member'),
  actorUid: text('actor_uid'),
  action: text('action').notNull(),
  summary: text('summary').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const webhookSubscriptions = pgTable('webhook_subscriptions', {
  id: serial('id').primaryKey(),
  url: text('url').notNull(),
  secret: text('secret').notNull().default(''),
  eventType: text('event_type').notNull().default('all'),
  insertedAt: timestamp('inserted_at').defaultNow().notNull(),
});

export type TodoRecord = typeof todos.$inferSelect;
export type NewTodoRecord = typeof todos.$inferInsert;
export type TodoCommentRecord = typeof todoComments.$inferSelect;
export type TodoActivityRecord = typeof todoActivities.$inferSelect;
export type WebhookSubscriptionRecord = typeof webhookSubscriptions.$inferSelect;
