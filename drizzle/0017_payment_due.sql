ALTER TABLE "orders" ADD COLUMN "payment_due" date;--> statement-breakpoint
-- У прежних заказов срок — из договора, если его дата не прошла до оформления.
UPDATE "orders" o SET "payment_due" = c."payment_date"
FROM "contracts" c
WHERE c."id" = o."contract_id"
  AND c."payment_date" >= (o."created_at" AT TIME ZONE 'Asia/Tashkent')::date;
