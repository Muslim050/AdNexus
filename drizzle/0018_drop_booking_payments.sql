-- Копия выплат до 0016. Строка без поступления — это выплата, которую внесла старая
-- версия сайта уже после переноса, или поступление, которое потом удалили. Молча
-- её терять нельзя: миграция остановится, разобрать такие строки надо руками.
-- Всё одним запросом: между проверкой и удалением в таблицу никто не напишет.
DO $$
DECLARE lost integer;
BEGIN
  LOCK TABLE "booking_payments" IN ACCESS EXCLUSIVE MODE;
  SELECT count(*) INTO lost FROM "booking_payments" old
  WHERE NOT EXISTS (SELECT 1 FROM "payments" p WHERE p."id" = old."id");
  IF lost > 0 THEN
    RAISE EXCEPTION 'booking_payments: % выплат нет в payments', lost
      USING HINT = 'Что с ними делать — README, раздел «Поступления»';
  END IF;
  DROP TABLE "booking_payments";
END $$;
