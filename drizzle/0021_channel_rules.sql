CREATE TABLE "channel_blocks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"channel" text NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"reason" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_blocks_period_check" CHECK ("channel_blocks"."end_date" >= "channel_blocks"."start_date")
);
--> statement-breakpoint
CREATE TABLE "channel_rules" (
	"channel" text PRIMARY KEY NOT NULL,
	"daily_limit" integer,
	"min_interval" integer,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_rules_limit_check" CHECK ("channel_rules"."daily_limit" >= 1),
	CONSTRAINT "channel_rules_interval_check" CHECK ("channel_rules"."min_interval" between 1 and 1440)
);
--> statement-breakpoint
ALTER TABLE "booking_events" ADD COLUMN "note" text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "channel_blocks_period_unique" ON "channel_blocks" USING btree ("channel","start_date","end_date");