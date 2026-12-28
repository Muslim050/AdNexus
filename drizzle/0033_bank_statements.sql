CREATE TABLE "statement_imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"file_name" text NOT NULL,
	"checksum" text NOT NULL,
	"account" text NOT NULL,
	"columns" jsonb NOT NULL,
	"request_key" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "statement_rows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"import_id" uuid NOT NULL,
	"line" integer NOT NULL,
	"account" text NOT NULL,
	"ref" text DEFAULT '' NOT NULL,
	"day" date,
	"amount" numeric(16, 2),
	"payer" text DEFAULT '' NOT NULL,
	"purpose" text DEFAULT '' NOT NULL,
	"result" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"contract_id" uuid,
	"payment_id" uuid
);
--> statement-breakpoint
ALTER TABLE "statement_rows" ADD CONSTRAINT "statement_rows_import_id_statement_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."statement_imports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_rows" ADD CONSTRAINT "statement_rows_contract_id_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."contracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_rows" ADD CONSTRAINT "statement_rows_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "statement_imports_request_key_unique" ON "statement_imports" USING btree ("request_key");--> statement-breakpoint
CREATE INDEX "statement_imports_account_idx" ON "statement_imports" USING btree ("account","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "statement_rows_line_unique" ON "statement_rows" USING btree ("import_id","line");--> statement-breakpoint
CREATE UNIQUE INDEX "statement_rows_operation_unique" ON "statement_rows" USING btree ("account","ref","day","amount") WHERE "statement_rows"."payment_id" is not null and "statement_rows"."ref" <> '';--> statement-breakpoint
CREATE INDEX "statement_rows_payment_idx" ON "statement_rows" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX "statement_rows_day_idx" ON "statement_rows" USING btree ("account","day");