CREATE TABLE "booking_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"from_date" date,
	"from_time" text,
	"to_date" date NOT NULL,
	"to_time" text NOT NULL,
	"late" boolean DEFAULT false NOT NULL,
	"lead_minutes" integer NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "booking_materials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"file" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"review_comment" text DEFAULT '' NOT NULL,
	"reviewed_by" text DEFAULT '' NOT NULL,
	"reviewed_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "booking_facts" ADD COLUMN "material_approved" boolean;--> statement-breakpoint
ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_materials" ADD CONSTRAINT "booking_materials_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "booking_events_booking_idx" ON "booking_events" USING btree ("booking_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "booking_materials_version_unique" ON "booking_materials" USING btree ("booking_id","version");--> statement-breakpoint
-- Файлы существующих броней — версия 1. У принятых и вышедших считаем её
-- согласованной, остальные ждут решения. Запрос можно повторять.
INSERT INTO "booking_materials" ("booking_id", "version", "file", "status", "reviewed_by", "reviewed_at", "created_by", "created_at")
SELECT
	b."id",
	1,
	b."file",
	CASE WHEN done.ok THEN 'approved' ELSE 'pending' END,
	CASE WHEN done.ok THEN 'Перенос данных' ELSE '' END,
	CASE WHEN done.ok THEN now() END,
	b."created_by",
	b."created_at"
FROM "bookings" b
CROSS JOIN LATERAL (
	SELECT b."status" IN ('active', 'completed')
		OR EXISTS (SELECT 1 FROM "booking_facts" f WHERE f."booking_id" = b."id") AS ok
) done
WHERE b."file" IS NOT NULL AND b."file" <> 'null'::jsonb
	AND NOT EXISTS (SELECT 1 FROM "booking_materials" m WHERE m."booking_id" = b."id")
ON CONFLICT DO NOTHING;
