-- Переносы до появления списка дел — не новость: отмечаем прочитанными, иначе
-- после выкладки они придут все разом.
INSERT INTO "booking_event_reads" ("event_id", "user_id")
SELECT e."id", u."id" FROM "booking_events" e CROSS JOIN "users" u
WHERE e."kind" = 'moved' AND u."role" IN ('admin', 'director', 'manager')
ON CONFLICT DO NOTHING;
