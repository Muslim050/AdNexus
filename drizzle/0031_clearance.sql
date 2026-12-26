CREATE TABLE "publication_permits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contract_id" uuid NOT NULL,
	"until_date" date NOT NULL,
	"reason" text NOT NULL,
	"request_key" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_by" text DEFAULT '' NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "booking_facts" ADD COLUMN "payment_cleared" boolean;--> statement-breakpoint
ALTER TABLE "contracts" ADD COLUMN "prepay_percent" numeric(5, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "publication_permits" ADD CONSTRAINT "publication_permits_contract_id_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."contracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "publication_permits_request_unique" ON "publication_permits" USING btree ("request_key");--> statement-breakpoint
CREATE INDEX "publication_permits_contract_idx" ON "publication_permits" USING btree ("contract_id","created_at");--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_prepay_percent_check" CHECK ("contracts"."prepay_percent" between 0 and 100);