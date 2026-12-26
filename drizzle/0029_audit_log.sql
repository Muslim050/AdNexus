CREATE TABLE "audit_log" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "audit_log_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"tx" bigint NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_id" uuid,
	"actor" text DEFAULT '' NOT NULL,
	"entity" text NOT NULL,
	"row_id" uuid NOT NULL,
	"action" text NOT NULL,
	"context" jsonb NOT NULL,
	"before" jsonb NOT NULL,
	"after" jsonb NOT NULL,
	CONSTRAINT "audit_log_action_check" CHECK ("audit_log"."action" in ('insert', 'update', 'delete'))
);
--> statement-breakpoint
CREATE INDEX "audit_log_at_idx" ON "audit_log" USING btree ("at","tx");--> statement-breakpoint
CREATE INDEX "audit_log_row_idx" ON "audit_log" USING btree ("entity","row_id");--> statement-breakpoint
-- Одна строка журнала на изменённую строку. Доводы триггера — списки колонок
-- через запятую:
--   1. не писать вовсе;
--   2. писать только сам факт изменения (true), без значения;
--   3. по каким полям строку узнают — пишутся при любой правке;
--   4. если задан — следить только за этими.
CREATE FUNCTION "audit_row"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  hidden text[] := string_to_array(TG_ARGV[0], ',') || ARRAY['id', 'created_at', 'updated_at'];
  masked text[] := string_to_array(TG_ARGV[1], ',');
  known text[] := string_to_array(TG_ARGV[2], ',');
  watched text[] := string_to_array(TG_ARGV[3], ',');
  was jsonb := CASE WHEN TG_OP = 'INSERT' THEN '{}'::jsonb ELSE to_jsonb(OLD) END;
  now_is jsonb := CASE WHEN TG_OP = 'DELETE' THEN '{}'::jsonb ELSE to_jsonb(NEW) END;
  this_row jsonb := CASE WHEN TG_OP = 'DELETE' THEN was ELSE now_is END;
  before_values jsonb;
  after_values jsonb;
  marks jsonb := '{}'::jsonb;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    SELECT coalesce(jsonb_object_agg(n.key, true), '{}'::jsonb) INTO marks
    FROM jsonb_each(now_is) n
    WHERE n.key = ANY (masked) AND n.value IS DISTINCT FROM was -> n.key;
  END IF;

  SELECT coalesce(jsonb_object_agg(o.key, o.value), '{}'::jsonb) INTO before_values
  FROM jsonb_each(was) o
  WHERE NOT o.key = ANY (hidden || masked)
    AND (watched IS NULL OR o.key = ANY (watched))
    AND CASE WHEN TG_OP = 'UPDATE' THEN o.value IS DISTINCT FROM now_is -> o.key ELSE o.value <> 'null'::jsonb END;

  SELECT coalesce(jsonb_object_agg(n.key, n.value), '{}'::jsonb) INTO after_values
  FROM jsonb_each(now_is) n
  WHERE NOT n.key = ANY (hidden || masked)
    AND (watched IS NULL OR n.key = ANY (watched))
    AND CASE WHEN TG_OP = 'UPDATE' THEN n.value IS DISTINCT FROM was -> n.key ELSE n.value <> 'null'::jsonb END;

  -- Сохранили без изменений или сменили то, за чем журнал не следит.
  IF TG_OP = 'UPDATE' AND before_values = '{}'::jsonb AND after_values = '{}'::jsonb AND marks = '{}'::jsonb THEN
    RETURN NULL;
  END IF;

  INSERT INTO "audit_log" ("tx", "actor_id", "actor", "entity", "row_id", "action", "context", "before", "after")
  VALUES (
    pg_current_xact_id()::text::bigint,
    -- После чужой транзакции в том же соединении настройка пустая, а не NULL.
    nullif(current_setting('app.actor_id', true), '')::uuid,
    coalesce(current_setting('app.actor', true), ''),
    TG_TABLE_NAME,
    (this_row ->> 'id')::uuid,
    lower(TG_OP),
    (SELECT coalesce(jsonb_object_agg(r.key, r.value), '{}'::jsonb) FROM jsonb_each(this_row) r WHERE r.key = ANY (known)),
    before_values,
    after_values || marks
  );
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER "audit_prices" AFTER INSERT OR UPDATE OR DELETE ON "prices" FOR EACH ROW EXECUTE FUNCTION "audit_row"('seq', '', 'format_id,package_id,valid_from');
--> statement-breakpoint
-- Показы × цена показа — тоже цена: по ней считают, пока в prices нет строки
-- на дату. Без цены показа число показов — просто описание формата.
CREATE TRIGGER "audit_formats_new" AFTER INSERT ON "placement_formats" FOR EACH ROW WHEN (NEW."price_per_impression" > 0) EXECUTE FUNCTION "audit_row"('', '', 'name', 'price_per_impression,impressions');
--> statement-breakpoint
CREATE TRIGGER "audit_formats" AFTER UPDATE ON "placement_formats" FOR EACH ROW WHEN (OLD."price_per_impression" > 0 OR NEW."price_per_impression" > 0) EXECUTE FUNCTION "audit_row"('', '', 'name', 'price_per_impression,impressions');
--> statement-breakpoint
CREATE TRIGGER "audit_contracts" AFTER INSERT OR UPDATE OR DELETE ON "contracts" FOR EACH ROW EXECUTE FUNCTION "audit_row"('', 'file', 'number,advertiser_id');
--> statement-breakpoint
CREATE TRIGGER "audit_orders" AFTER INSERT OR UPDATE OR DELETE ON "orders" FOR EACH ROW EXECUTE FUNCTION "audit_row"('request_key', '', 'number,advertiser_id,contract_id');
--> statement-breakpoint
CREATE TRIGGER "audit_order_items" AFTER INSERT OR UPDATE OR DELETE ON "order_items" FOR EACH ROW EXECUTE FUNCTION "audit_row"('position', '', 'order_id,name');
--> statement-breakpoint
CREATE TRIGGER "audit_order_services" AFTER INSERT OR UPDATE OR DELETE ON "order_services" FOR EACH ROW EXECUTE FUNCTION "audit_row"('position', '', 'order_item_id,name');
--> statement-breakpoint
-- Материал брони живёт в своей истории версий: file здесь не нужен.
CREATE TRIGGER "audit_bookings" AFTER INSERT OR UPDATE OR DELETE ON "bookings" FOR EACH ROW EXECUTE FUNCTION "audit_row"('file', '', 'date,time,format_id,advertiser_id,contract_id,order_item_id');
--> statement-breakpoint
CREATE TRIGGER "audit_booking_events" AFTER INSERT OR UPDATE OR DELETE ON "booking_events" FOR EACH ROW EXECUTE FUNCTION "audit_row"('', '', 'booking_id,kind');
--> statement-breakpoint
CREATE TRIGGER "audit_payments" AFTER INSERT OR UPDATE OR DELETE ON "payments" FOR EACH ROW EXECUTE FUNCTION "audit_row"('request_key,seq', '', 'contract_id,amount');
--> statement-breakpoint
CREATE TRIGGER "audit_payment_allocations" AFTER INSERT OR UPDATE OR DELETE ON "payment_allocations" FOR EACH ROW EXECUTE FUNCTION "audit_row"('', '', 'payment_id,booking_id,order_item_id,amount');
--> statement-breakpoint
-- hash помечает смену пароля; ни его, ни соли, ни контактов в журнале нет.
CREATE TRIGGER "audit_users" AFTER INSERT OR UPDATE OR DELETE ON "users" FOR EACH ROW EXECUTE FUNCTION "audit_row"('salt,first_name,last_name', 'hash,email,phone', 'login,name,role,advertiser_id');
--> statement-breakpoint
-- У клиента — только то, от чего зависит доступ.
CREATE TRIGGER "audit_advertisers" AFTER INSERT OR UPDATE OR DELETE ON "advertisers" FOR EACH ROW EXECUTE FUNCTION "audit_row"('', '', 'name,kind', 'manager_id,status');
--> statement-breakpoint
CREATE TRIGGER "audit_agency_brands" AFTER INSERT OR UPDATE OR DELETE ON "agency_brands" FOR EACH ROW EXECUTE FUNCTION "audit_row"('', '', 'agency_id,brand_id');
--> statement-breakpoint
CREATE FUNCTION "audit_log_keep"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Журнал изменений не правят и не стирают';
END
$$;
--> statement-breakpoint
CREATE TRIGGER "audit_log_keep" BEFORE UPDATE OR DELETE OR TRUNCATE ON "audit_log" FOR EACH STATEMENT EXECUTE FUNCTION "audit_log_keep"();
