CREATE TABLE "client_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contract_id" uuid NOT NULL,
	"order_id" uuid,
	"scope" text NOT NULL,
	"version" integer NOT NULL,
	"data" jsonb NOT NULL,
	"request_key" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" text DEFAULT '' NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "client_reports" ADD CONSTRAINT "client_reports_contract_id_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."contracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_reports" ADD CONSTRAINT "client_reports_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "client_reports_request_unique" ON "client_reports" USING btree ("request_key");--> statement-breakpoint
CREATE UNIQUE INDEX "client_reports_version_unique" ON "client_reports" USING btree ("scope","version");--> statement-breakpoint
CREATE INDEX "client_reports_contract_idx" ON "client_reports" USING btree ("contract_id","created_at");--> statement-breakpoint
CREATE INDEX "client_reports_order_idx" ON "client_reports" USING btree ("order_id");