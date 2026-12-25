CREATE TABLE "payment_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"payment_id" uuid NOT NULL,
	"booking_id" uuid,
	"order_item_id" uuid,
	"amount" numeric(16, 2) NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_allocations_amount_check" CHECK ("payment_allocations"."amount" > 0),
	CONSTRAINT "payment_allocations_target_check" CHECK (num_nonnulls("payment_allocations"."booking_id", "payment_allocations"."order_item_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contract_id" uuid NOT NULL,
	"amount" numeric(16, 2) NOT NULL,
	"paid_at" timestamp with time zone NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "payments_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"comment" text DEFAULT '' NOT NULL,
	"request_key" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_amount_check" CHECK ("payments"."amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_order_item_id_order_items_id_fk" FOREIGN KEY ("order_item_id") REFERENCES "public"."order_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_contract_id_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."contracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_allocations_payment_idx" ON "payment_allocations" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX "payment_allocations_booking_idx" ON "payment_allocations" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "payment_allocations_item_idx" ON "payment_allocations" USING btree ("order_item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_request_key_unique" ON "payments" USING btree ("request_key");--> statement-breakpoint
CREATE INDEX "payments_contract_idx" ON "payments" USING btree ("contract_id","paid_at");--> statement-breakpoint
-- Прежние выплаты: каждая — поступление по договору своей брони и один зачёт на
-- неё же. Выплата по брони без договора остановит миграцию: деньги не теряем.
INSERT INTO "payments" ("id", "contract_id", "amount", "paid_at", "comment", "request_key", "created_by", "created_at")
SELECT p."id", b."contract_id", p."amount", p."paid_at", p."comment", p."id", p."created_by", p."created_at"
FROM "booking_payments" p
JOIN "bookings" b ON b."id" = p."booking_id"
ORDER BY p."seq";--> statement-breakpoint
INSERT INTO "payment_allocations" ("payment_id", "booking_id", "amount", "created_by", "created_at")
SELECT "id", "booking_id", "amount", "created_by", "created_at"
FROM "booking_payments";
