CREATE TABLE "package_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"package_id" uuid NOT NULL,
	"format_id" uuid NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "package_items_quantity_check" CHECK ("package_items"."quantity" >= 1)
);
--> statement-breakpoint
CREATE TABLE "packages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sku" text,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "packages_sku_unique" UNIQUE("sku"),
	CONSTRAINT "packages_name_unique" UNIQUE("name")
);
--> statement-breakpoint
ALTER TABLE "prices" ALTER COLUMN "format_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "placement_formats" ADD COLUMN "package_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "prices" ADD COLUMN "package_id" uuid;--> statement-breakpoint
ALTER TABLE "package_items" ADD CONSTRAINT "package_items_package_id_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "public"."packages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_items" ADD CONSTRAINT "package_items_format_id_placement_formats_id_fk" FOREIGN KEY ("format_id") REFERENCES "public"."placement_formats"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "package_items_package_idx" ON "package_items" USING btree ("package_id","position");--> statement-breakpoint
ALTER TABLE "prices" ADD CONSTRAINT "prices_package_id_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "public"."packages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "prices_package_idx" ON "prices" USING btree ("package_id","valid_from");--> statement-breakpoint
ALTER TABLE "prices" ADD CONSTRAINT "prices_target_check" CHECK (num_nonnulls("prices"."format_id", "prices"."package_id") = 1);