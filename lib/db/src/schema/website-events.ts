// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { pgTable, serial, text, timestamp, jsonb, primaryKey, index } from 'drizzle-orm/pg-core';
export const websiteEvents = pgTable('lukas_website_events', {
  site: text('site').notNull(), id: text('id').notNull(), session: text('session').notNull(),
  page: text('page').notNull(), path: text('path').notNull(), event: text('event').notNull(),
  occurredAt: timestamp('occurred_at',{withTimezone:true}).notNull(),
  receivedAt: timestamp('received_at',{withTimezone:true}).defaultNow().notNull(),
  data: jsonb('data').notNull(),
}, t => [primaryKey({columns:[t.site,t.id]}),index('website_received_idx').on(t.site,t.receivedAt),index('website_session_idx').on(t.site,t.session,t.receivedAt)]);

/** Websites connected in the dashboard. The key is visible in the page code and only names the website. */
export const connectedWebsites = pgTable('lukas_websites', {
  id: serial('id').primaryKey(),
  domain: text('domain').notNull().unique(),
  key: text('key').notNull().unique(),
  createdAt: timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
});
