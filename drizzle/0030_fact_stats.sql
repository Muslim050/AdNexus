CREATE TABLE "fact_stats" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"value" bigint NOT NULL,
	"measured_on" date,
	"source" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"review_comment" text DEFAULT '' NOT NULL,
	"reviewed_by" text DEFAULT '' NOT NULL,
	"reviewed_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fact_stats_value_check" CHECK ("fact_stats"."value" >= 0)
);
--> statement-breakpoint
ALTER TABLE "fact_stats" ADD CONSTRAINT "fact_stats_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fact_stats" ADD CONSTRAINT "fact_stats_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fact_stats_version_unique" ON "fact_stats" USING btree ("booking_id","version");--> statement-breakpoint
INSERT INTO "fact_stats" ("booking_id", "version", "value", "created_by", "created_at")
SELECT "booking_id", 1, "impressions", "created_by", "updated_at" FROM "booking_facts"
WHERE "outcome" = 'published' AND "impressions" >= 0;
