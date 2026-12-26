CREATE TABLE "order_costs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"order_item_id" uuid,
	"category" text NOT NULL,
	"amount" numeric(16, 2) NOT NULL,
	"spent_on" date NOT NULL,
	"supplier" text DEFAULT '' NOT NULL,
	"basis" text NOT NULL,
	"file" jsonb,
	"request_key" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_by" text,
	"approved_at" timestamp with time zone,
	CONSTRAINT "order_costs_amount_check" CHECK ("order_costs"."amount" > 0),
	CONSTRAINT "order_costs_approved_check" CHECK (num_nonnulls("order_costs"."approved_by", "order_costs"."approved_at") <> 1)
);
--> statement-breakpoint
ALTER TABLE "order_costs" ADD CONSTRAINT "order_costs_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_costs" ADD CONSTRAINT "order_costs_order_item_id_order_items_id_fk" FOREIGN KEY ("order_item_id") REFERENCES "public"."order_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "order_costs_request_key" ON "order_costs" USING btree ("request_key");--> statement-breakpoint
CREATE INDEX "order_costs_order_idx" ON "order_costs" USING btree ("order_id","spent_on");--> statement-breakpoint
CREATE INDEX "order_costs_item_idx" ON "order_costs" USING btree ("order_item_id");