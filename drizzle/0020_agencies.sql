CREATE TABLE "agency_brands" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agency_id" uuid NOT NULL,
	"brand_id" uuid NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agency_brands_period_check" CHECK ("agency_brands"."end_date" >= "agency_brands"."start_date"),
	CONSTRAINT "agency_brands_pair_check" CHECK ("agency_brands"."agency_id" <> "agency_brands"."brand_id")
);
--> statement-breakpoint
ALTER TABLE "advertisers" ADD COLUMN "kind" text DEFAULT 'brand' NOT NULL;--> statement-breakpoint
ALTER TABLE "agency_brands" ADD CONSTRAINT "agency_brands_agency_id_advertisers_id_fk" FOREIGN KEY ("agency_id") REFERENCES "public"."advertisers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agency_brands" ADD CONSTRAINT "agency_brands_brand_id_advertisers_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."advertisers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agency_brands_open_unique" ON "agency_brands" USING btree ("agency_id","brand_id") WHERE "agency_brands"."end_date" is null;--> statement-breakpoint
CREATE INDEX "agency_brands_brand_idx" ON "agency_brands" USING btree ("brand_id");--> statement-breakpoint
ALTER TABLE "advertisers" ADD CONSTRAINT "advertisers_kind_check" CHECK ("advertisers"."kind" in ('brand', 'agency'));