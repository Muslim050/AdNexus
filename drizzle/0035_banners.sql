CREATE TABLE "banner_capacity" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pool_id" uuid NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"impressions" bigint NOT NULL,
	"measured_on" date NOT NULL,
	"source" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"voided_by" text DEFAULT '' NOT NULL,
	"voided_at" timestamp with time zone,
	CONSTRAINT "banner_capacity_period_check" CHECK ("banner_capacity"."end_date" >= "banner_capacity"."start_date"),
	CONSTRAINT "banner_capacity_impressions_check" CHECK ("banner_capacity"."impressions" >= 0)
);
--> statement-breakpoint
CREATE TABLE "banner_facts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"service_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"impressions" bigint NOT NULL,
	"measured_on" date NOT NULL,
	"source" text NOT NULL,
	"request_key" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "banner_facts_impressions_check" CHECK ("banner_facts"."impressions" >= 0)
);
--> statement-breakpoint
CREATE TABLE "banner_pool_formats" (
	"pool_id" uuid NOT NULL,
	"format_id" uuid NOT NULL,
	CONSTRAINT "banner_pool_formats_pool_id_format_id_pk" PRIMARY KEY("pool_id","format_id")
);
--> statement-breakpoint
CREATE TABLE "banner_pools" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"place" text NOT NULL,
	"device" text NOT NULL,
	"viewability" integer DEFAULT 100 NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "banner_pools_device_check" CHECK ("banner_pools"."device" in ('mobile', 'desktop')),
	CONSTRAINT "banner_pools_viewability_check" CHECK ("banner_pools"."viewability" between 1 and 100)
);
--> statement-breakpoint
ALTER TABLE "order_services" ADD COLUMN "start_date" date;--> statement-breakpoint
ALTER TABLE "order_services" ADD COLUMN "pool_id" uuid;--> statement-breakpoint
ALTER TABLE "order_services" ADD COLUMN "pool_load" bigint;--> statement-breakpoint
ALTER TABLE "placement_formats" ADD COLUMN "banner" text;--> statement-breakpoint
ALTER TABLE "banner_capacity" ADD CONSTRAINT "banner_capacity_pool_id_banner_pools_id_fk" FOREIGN KEY ("pool_id") REFERENCES "public"."banner_pools"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "banner_facts" ADD CONSTRAINT "banner_facts_service_id_order_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."order_services"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "banner_pool_formats" ADD CONSTRAINT "banner_pool_formats_pool_id_banner_pools_id_fk" FOREIGN KEY ("pool_id") REFERENCES "public"."banner_pools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "banner_pool_formats" ADD CONSTRAINT "banner_pool_formats_format_id_placement_formats_id_fk" FOREIGN KEY ("format_id") REFERENCES "public"."placement_formats"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "banner_capacity_period_unique" ON "banner_capacity" USING btree ("pool_id","start_date","end_date") WHERE "banner_capacity"."voided_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "banner_facts_request_unique" ON "banner_facts" USING btree ("request_key");--> statement-breakpoint
CREATE UNIQUE INDEX "banner_facts_version_unique" ON "banner_facts" USING btree ("service_id","version");--> statement-breakpoint
CREATE INDEX "banner_pool_formats_format_idx" ON "banner_pool_formats" USING btree ("format_id");--> statement-breakpoint
CREATE UNIQUE INDEX "banner_pools_place_unique" ON "banner_pools" USING btree ("place","device");--> statement-breakpoint
ALTER TABLE "order_services" ADD CONSTRAINT "order_services_pool_id_banner_pools_id_fk" FOREIGN KEY ("pool_id") REFERENCES "public"."banner_pools"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "order_services_pool_idx" ON "order_services" USING btree ("pool_id","start_date");--> statement-breakpoint
ALTER TABLE "order_services" ADD CONSTRAINT "order_services_banner_check" CHECK (num_nonnulls("order_services"."pool_id", "order_services"."start_date", "order_services"."pool_load") in (0, 3));--> statement-breakpoint
ALTER TABLE "order_services" ADD CONSTRAINT "order_services_period_check" CHECK ("order_services"."due_date" >= "order_services"."start_date" and "order_services"."pool_load" > 0);--> statement-breakpoint
ALTER TABLE "placement_formats" ADD CONSTRAINT "placement_formats_banner_check" CHECK ("placement_formats"."banner" is null or ("placement_formats"."banner" in ('cpm', 'vcpm') and "placement_formats"."kind" = 'service'));--> statement-breakpoint
-- Баннеры прайса узнаём по единице: другой пометки у них до сих пор не было.
UPDATE "placement_formats" SET "banner" = CASE "unit" WHEN '1000 vCPM' THEN 'vcpm' ELSE 'cpm' END
WHERE "kind" = 'service' AND "unit" IN ('1000 vCPM', '1000 CPM');--> statement-breakpoint
-- Место и занятую ёмкость в журнал не пишем: название места стоит в пометке.
DROP TRIGGER "audit_order_services" ON "order_services";--> statement-breakpoint
CREATE TRIGGER "audit_order_services" AFTER INSERT OR UPDATE OR DELETE ON "order_services" FOR EACH ROW EXECUTE FUNCTION "audit_row"('position,pool_id,pool_load', '', 'order_item_id,name');
