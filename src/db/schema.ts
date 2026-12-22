import { boolean, integer, jsonb, pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core';

export type TodoPriority = 'urgent' | 'high' | 'medium' | 'low';
export type TagColor = 'slate' | 'blue' | 'emerald' | 'amber' | 'rose' | 'violet';

export interface TodoTag {
  name: string;
  color: TagColor;
}

export interface TodoLink {
  url: string;
  label: string;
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
  tags: jsonb('tags').$type<TodoTag[]>().notNull().default([]),
  links: jsonb('links').$type<TodoLink[]>().notNull().default([]),
  position: integer('position').notNull().default(0),
  dueAt: timestamp('due_at'),
  reminderAt: timestamp('reminder_at'),
  authorUid: text('author_uid'),
  insertedAt: timestamp('inserted_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export type TodoRecord = typeof todos.$inferSelect;
export type NewTodoRecord = typeof todos.$inferInsert;
