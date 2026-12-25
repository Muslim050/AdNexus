CREATE TABLE "prices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"format_id" uuid NOT NULL,
	"price" numeric(16, 2) NOT NULL,
	"valid_from" date NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "prices_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prices_price_check" CHECK ("prices"."price" > 0)
);
--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "channel" text;--> statement-breakpoint
ALTER TABLE "placement_formats" ADD COLUMN "sku" text;--> statement-breakpoint
ALTER TABLE "placement_formats" ADD COLUMN "category" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "placement_formats" ADD COLUMN "channel" text;--> statement-breakpoint
ALTER TABLE "placement_formats" ADD COLUMN "kind" text DEFAULT 'slot' NOT NULL;--> statement-breakpoint
ALTER TABLE "placement_formats" ADD COLUMN "unit" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "placement_formats" ADD COLUMN "slots_per_unit" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "placement_formats" ADD COLUMN "min_quantity" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "prices" ADD CONSTRAINT "prices_format_id_placement_formats_id_fk" FOREIGN KEY ("format_id") REFERENCES "public"."placement_formats"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "prices_format_idx" ON "prices" USING btree ("format_id","valid_from");--> statement-breakpoint
CREATE UNIQUE INDEX "bookings_channel_unique" ON "bookings" USING btree ("channel","date","time") WHERE "bookings"."channel" is not null;--> statement-breakpoint
ALTER TABLE "placement_formats" ADD CONSTRAINT "placement_formats_sku_unique" UNIQUE("sku");--> statement-breakpoint
ALTER TABLE "placement_formats" ADD CONSTRAINT "placement_formats_kind_check" CHECK ("placement_formats"."kind" in ('slot', 'service'));--> statement-breakpoint
ALTER TABLE "placement_formats" ADD CONSTRAINT "placement_formats_quantity_check" CHECK ("placement_formats"."slots_per_unit" >= 1 and "placement_formats"."min_quantity" >= 1);