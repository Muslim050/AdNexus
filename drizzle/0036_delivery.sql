ALTER TABLE "booking_materials" ALTER COLUMN "file" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "booking_facts" ADD COLUMN "conditions_met" boolean;--> statement-breakpoint
ALTER TABLE "booking_materials" ADD COLUMN "text" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "booking_materials" ADD CONSTRAINT "booking_materials_content_check" CHECK ("booking_materials"."file" is not null or "booking_materials"."text" <> '');