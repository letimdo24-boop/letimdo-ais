#!/usr/bin/env python3
"""Отправить снимок координат лайнеров на сайт с подписью HMAC: python3 scripts/push.py out/cruise-ais.json
Переменные: LD_INGEST_URL (адрес приёмника), LD_INGEST_KEY (секрет репозитория). Ключ нигде не печатается."""
import hashlib, hmac, json, os, sys, time, urllib.request, urllib.error
URL = os.environ.get('LD_INGEST_URL', 'https://letimdo.ru/api/cruises-ingest.php')
KEY = os.environ.get('LD_INGEST_KEY', '').strip()
if not KEY: sys.exit('нет LD_INGEST_KEY')
payload = {'kind': 'cruise-ais', 'data': json.load(open(sys.argv[1], encoding='utf-8'))}
def legacy(pl):
    # Приёмник старой версии понимает только 7 полей, источники as/dt и до 600 судов.
    sh = sorted(pl['data']['ships'].items(), key=lambda kv: -kv[1][2])[:600]
    pl['data']['ships'] = {k: r[:6] + ['dt' if r[6] == 'kv' else r[6]] for k, r in sh}
    return pl
body = json.dumps(payload, ensure_ascii=False, separators=(',', ':')).encode('utf-8'); short = False
for attempt in range(1, 5):
    ts = str(int(time.time()))
    sig = hmac.new(KEY.encode(), ts.encode() + b'\n' + body, hashlib.sha256).hexdigest()
    req = urllib.request.Request(URL, data=body, method='POST', headers={'Content-Type': 'application/json', 'X-LD-Ts': ts, 'X-LD-Sig': sig, 'User-Agent': 'letimdo-ais/1.0'})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            print(r.status, r.read().decode()[:300]); sys.exit(0)
    except urllib.error.HTTPError as e:
        msg = e.read().decode()[:300]; print('HTTP', e.code, msg)
        if e.code == 422 and 'ais: ' in msg and 'время' not in msg and not short:
            payload = legacy(payload); short = True
            body = json.dumps(payload, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
            print('приёмник старой версии — отправляю краткий формат'); time.sleep(2); continue
        if e.code in (401, 413, 422, 503): sys.exit(1)
    except Exception as e:
        print('ERR', e)
    time.sleep(20 * attempt)
sys.exit(1)
