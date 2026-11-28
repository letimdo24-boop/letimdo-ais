# letimdo-ais — живые координаты круизных лайнеров

Сборщик для карты круизов [letimdo.ru/lab/puteshestvie/kruizy/](https://letimdo.ru/lab/puteshestvie/kruizy/).

- Каждый час (`.github/workflows/ais.yml`, в :15) `scripts/snap-ais.mjs` 9 минут (`AIS_LISTEN_S=540`) слушает бесплатные сети AIS:
  - [aisstream.io](https://aisstream.io) — секрет `AISSTREAM_KEY`;
  - [BarentsWatch](https://www.barentswatch.no) AIS (Kystverket, Норвегия) — последние позиции пассажирских судов за 24 ч, секреты `BW_CLIENT_ID`/`BW_CLIENT_SECRET`, лицензия NLOD, данные © Kystverket;
  - Kystverket, Норвегия — открытый поток NMEA (с серверов GitHub часто недоступен);
  - [Digitraffic](https://www.digitraffic.fi), Финляндия — CC BY 4.0.
- Круизный лайнер = имя из списка флотов `scripts/fleet.json` (~400 судов), из каталога сайта, либо пассажирское судно (тип AIS 60–69) длиной от 200 м, кроме паромов. MMSI уже найденных лайнеров берутся из прошлого снимка.
- Позиции копятся между запусками до 24 ч (на карте показывается возраст, старше 6 ч — бледнее).
- `scripts/push.py` отправляет снимок на сайт с подписью HMAC (секрет `LD_INGEST_KEY`); без ключа сайт снимок не примет.

## Безопасность
Ключи хранятся только в секретах репозитория и в коде не встречаются. Workflow запускается только по расписанию и вручную владельцем, события `pull_request`/`pull_request_target` не используются — запросы на слияние из форков ничего не запускают и секретов не видят. Права токена workflow — только чтение.
