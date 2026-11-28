// Живые координаты круизных лайнеров для карты letimdo.ru/lab/puteshestvie/kruizy/.
// Берём ВСЕ круизные лайнеры мира, которые видны бесплатным сетям AIS:
//   • aisstream.io (секрет AISSTREAM_KEY; наземные станции по всему миру — побережья и порты);
//   • Kystverket, Норвегия (открытый поток NMEA 153.44.253.27:5631, NLOD, без регистрации);
//   • Digitraffic, Финляндия/Балтика (CC BY 4.0, без ключа).
// Круизный лайнер = имя из списка флотов (fleet.json, ~400 судов) или из наших каталогов,
// либо пассажирское судно (тип AIS 60–69) длиной от 200 м, если это не паром.
// Короткие/общие имена (VISTA, AURORA…) принимаем только при подтверждении типом/длиной или по MMSI из прошлых запусков.
// Снимки копятся: позиции из прошлого снимка держим до 24 ч (на карте показывается возраст).
// Итог: out/cruise-ais.json → push.py ais → lab/assets/data/cruise-ais.json. Ключи нигде не печатаются.
import fs from 'node:fs';
import net from 'node:net';
import WebSocket from 'ws';
const SITE = process.env.LD_SITE || 'https://letimdo.ru';
const LISTEN_S = +(process.env.AIS_LISTEN_S || 320);
const KEEP_H = 24;
const norm = s => String(s || '').toUpperCase().replace(/@+$/, '').replace(/^(M\/?[SVY]|MS|MV|MY)\s+/, '').replace(/[^A-Z0-9]+/g, ' ').trim();
const now = () => Date.now() / 1000 | 0;
async function j(u, ms = 30000) { const r = await fetch(u, { headers: { 'User-Agent': 'letimdo-refresh/1.0' }, signal: AbortSignal.timeout(ms) }); if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); }

// 1) Имена: флоты + наши каталоги (для каталожных — ближайший рейс, чтобы на карте была цена)
const FLEET = JSON.parse(fs.readFileSync(new URL('./fleet.json', import.meta.url), 'utf8'));
const lineOf = new Map();
for (const [line, ships] of Object.entries(FLEET)) for (const s of ships) { const k = norm(s); if (k && !lineOf.has(k)) lineOf.set(k, line.replace(/\s*\(.*\)$/, '')); }
const catVoy = new Map(); // имя → ближайший рейс [src,id,start,nights,city,title,pp,photo,kind]
const today = new Date().toISOString().slice(0, 10);
const takeVoy = (k, v) => { if (!k || v[2] < today) return; const o = catVoy.get(k); if (!o || v[2] < o[2]) catVoy.set(k, v); };
const cat0 = new Set(), prev = {}, okMMSI = new Map(); let catNames = new Set();
// каталоги и прошлый снимок грузим параллельно с прослушиванием эфира
const catP = (async () => {
const SHARD = (process.env.LD_CAT_SHARD || '').trim();   // шаблон адреса файлов каталога на сайте, {n} = 1..6 (переменная репозитория)
if (SHARD) for (let n = 1; n <= 6; n++) { try { const s = await j(SITE + SHARD.replace('{n}', n)); (s.voyages || []).forEach(v => cat0.add(norm(v[1]))); } catch (e) {} }
try { const e = await j(`${SITE}/api/cruises-ext.php?x=1&xv=2`, 60000); (e.items || []).forEach(i => { const m = /^wc(\d+)-(\d{4}-\d{2}-\d{2})$/.exec(String(i.id)); if (m && i.price_pp) takeVoy(norm(i.ship), ['wc', m[1], m[2], +i.nights || 0, String(i.city || ''), String(i.title || ''), Math.round(i.price_pp), String(i.photo || ''), 'sea']); else if (i.ship) catVoy.has(norm(i.ship)) || cat0.add(norm(i.ship)); }); } catch (e) {}
for (const kind of ['sea', 'river']) for (let p = 1; p <= (kind === 'sea' ? 30 : 8); p++) {
  try { const s = await j(`${SITE}/lab/api/v1/cruises/search?kind=${kind}&sort=date&page=${p}`); (s.items || []).forEach(i => { const pp = Math.round(i.price_pp || i.list_price_from || 0); if (i.ship && pp) takeVoy(norm(i.ship), ['if', String(i.id), String(i.start).slice(0, 10), +i.nights || 0, String(i.city || ''), String(i.title || ''), pp, String(i.photo || ''), kind]); }); } catch (e) {}
}
catNames = new Set([...cat0, ...catVoy.keys()]); catNames.delete('');
console.log('имён: флоты', lineOf.size, '· каталоги', catNames.size, '· рейсов для подсказки', catVoy.size);

// 2) Прошлый снимок: подтверждённые MMSI и позиции не старше суток
try { const p = await j(`${SITE}/lab/assets/data/cruise-ais.json?t=${Date.now()}`); for (const [k, r] of Object.entries(p.ships || {})) { if (r[5]) okMMSI.set(r[5], k); if (now() - r[2] < KEEP_H * 3600) prev[k] = r; } } catch (e) {}
console.log('из прошлого снимка: позиций', Object.keys(prev).length, '· MMSI', okMMSI.size);

})();
// 3) Сбор: позиции по MMSI + статические данные (имя, тип, длина)
const pos = new Map(), stat = new Map();
const setPos = (mmsi, lat, lon, ts, cog, sog, src, name) => {
  if (!mmsi || !(Math.abs(lat) <= 90 && Math.abs(lon) <= 180) || (lat === 0 && lon === 0) || lat === 91 || lon === 181) return;
  const o = pos.get(mmsi); if (o && o[2] >= ts) return;
  pos.set(mmsi, [+lat.toFixed(4), +lon.toFixed(4), ts, Math.round(cog >= 360 ? 0 : cog || 0) % 360, +((sog >= 102.3 ? 0 : sog) || 0).toFixed(1), mmsi, src, name ? norm(name) : (o && o[7]) || '']);
};
const setStat = (mmsi, name, type, len) => { if (!mmsi) return; const o = stat.get(mmsi) || {}; stat.set(mmsi, { name: norm(name) || o.name || '', type: type || o.type || 0, len: len || o.len || 0 }); };

// 3a) aisstream.io
const KEY = (process.env.AISSTREAM_KEY || '').trim();
const asP = !KEY ? Promise.resolve(console.log('aisstream: ключ не задан')) : new Promise(res => {
  let n = 0; const ws = new WebSocket('wss://stream.aisstream.io/v0/stream', { perMessageDeflate: true });
  const stop = setTimeout(() => { try { ws.close(); } catch (e) {} }, LISTEN_S * 1000);
  ws.on('open', () => ws.send(JSON.stringify({ APIKey: KEY, BoundingBoxes: [[[-90, -180], [90, 180]]], FilterMessageTypes: ['PositionReport', 'ShipStaticData'] })));
  ws.on('message', buf => {
    let m; try { m = JSON.parse(buf.toString()); } catch (e) { return; } n++;
    const md = m.MetaData; if (!md) return;
    if (m.MessageType === 'ShipStaticData') { const sd = (m.Message || {}).ShipStaticData || {}; const d = sd.Dimension || {}; setStat(md.MMSI, sd.Name || md.ShipName, +sd.Type || 0, (+d.A || 0) + (+d.B || 0)); return; }
    const pr = (m.Message || {}).PositionReport || {};
    const ts = Date.parse(String(md.time_utc || '').replace(/\.\d+/, '').replace(' +0000 UTC', 'Z').replace(' ', 'T')) / 1000 | 0 || now();
    setPos(md.MMSI, md.latitude, md.longitude, ts, pr.Cog, pr.Sog, 'as', md.ShipName);
  });
  ws.on('error', e => { console.log('aisstream: ошибка соединения', e.message); });
  ws.on('close', () => { clearTimeout(stop); console.log('aisstream: сообщений', n); res(); });
});

// 3b) Kystverket — сырые NMEA !AIVDM (типы 1–3 позиция, 5 статика)
function bits(payload) { let b = ''; for (const ch of payload) { let v = ch.charCodeAt(0) - 48; if (v > 40) v -= 8; b += v.toString(2).padStart(6, '0'); } return b; }
const U = (b, s, l) => parseInt(b.substr(s, l), 2) || 0;
const I = (b, s, l) => { let v = U(b, s, l); if (b[s] === '1') v -= 2 ** l; return v; };
const T = (b, s, l) => { let o = ''; for (let i = 0; i + 6 <= l; i += 6) { let c = U(b, s + i, 6); o += String.fromCharCode(c < 32 ? c + 64 : c); } return o.replace(/@.*$/, '').trim(); };
const kvP = new Promise(res => {
  let n = 0, buf = '', parts = {};
  const sock = net.connect({ host: '153.44.253.27', port: 5631 });
  const stop = setTimeout(() => sock.destroy(), LISTEN_S * 1000);
  sock.setEncoding('latin1');
  sock.on('data', d => {
    buf += d; let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      const k = line.indexOf('!'); if (k < 0) continue;
      const tagTs = (/[,\\]c:(\d{9,10})/.exec(line.slice(0, k)) || [])[1];
      const f = line.slice(k).split(','); if (!/^!(AI|BS)VD[MO]$/.test(f[0]) || f.length < 7) continue;
      let pl = f[5]; const tot = +f[1], num = +f[2], seq = f[3];
      if (tot > 1) { const key = seq + f[4]; parts[key] = (parts[key] || '') + pl; if (num < tot) continue; pl = parts[key]; delete parts[key]; }
      const b = bits(pl), type = U(b, 0, 6), mmsi = U(b, 8, 30); n++;
      if (type >= 1 && type <= 3) { const lon = I(b, 61, 28) / 600000, lat = I(b, 89, 27) / 600000; setPos(mmsi, lat, lon, +tagTs || now(), U(b, 116, 12) / 10, U(b, 50, 10) / 10, 'kv', ''); }
      else if (type === 5 && b.length >= 420) setStat(mmsi, T(b, 112, 120), U(b, 232, 8), U(b, 240, 9) + U(b, 249, 9));
    }
  });
  sock.on('error', e => console.log('kystverket: ошибка соединения', e.message));
  sock.on('close', () => { clearTimeout(stop); console.log('kystverket: сообщений', n); res(); });
});

// 3c) Digitraffic (снимок, без ключа)
const dtP = (async () => {
  try {
    const h = { 'Digitraffic-User': 'letimdo/cruise-map', 'Accept-Encoding': 'gzip' };
    const meta = await (await fetch('https://meri.digitraffic.fi/api/ais/v1/vessels', { headers: h })).json();
    meta.forEach(v => setStat(v.mmsi, v.name, v.shipType, 0));
    const loc = await (await fetch('https://meri.digitraffic.fi/api/ais/v1/locations', { headers: h })).json();
    for (const f of loc.features || []) setPos(f.mmsi, f.geometry.coordinates[1], f.geometry.coordinates[0], f.properties.timestampExternal / 1000 | 0, f.properties.cog, f.properties.sog, 'dt', '');
    console.log('digitraffic: судов', meta.length);
  } catch (e) { console.log('digitraffic недоступен', e.message); }
})();
// 3d) BarentsWatch (Kystverket, Норвегия) — последние позиции за 24 ч, только пассажирские (тип 60–69).
// Доступ: client_credentials, секреты BW_CLIENT_ID / BW_CLIENT_SECRET. Токен и секреты в лог не попадают.
let bwN = 0;
const bwP = (async () => {
  const id = (process.env.BW_CLIENT_ID || '').trim(), sec = (process.env.BW_CLIENT_SECRET || '').trim();
  if (!id || !sec) { console.log('barentswatch: доступ не задан'); return; }
  try {
    const tr = await fetch('https://id.barentswatch.no/connect/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: id, client_secret: sec, scope: 'ais', grant_type: 'client_credentials' }), signal: AbortSignal.timeout(30000) });
    if (!tr.ok) { console.log('barentswatch: токен не выдан, HTTP', tr.status); return; }
    const tok = (await tr.json()).access_token; if (!tok) { console.log('barentswatch: токен не выдан'); return; }
    const r = await fetch('https://live.ais.barentswatch.no/v1/latest/combined', { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' },
      body: JSON.stringify({ modelType: 'Full', modelFormat: 'Json', shipTypes: [60, 61, 62, 63, 64, 65, 66, 67, 68, 69] }), signal: AbortSignal.timeout(90000) });
    if (!r.ok) { console.log('barentswatch: данные не получены, HTTP', r.status); return; }
    const a = await r.json();
    for (const v of Array.isArray(a) ? a : []) {
      const len = +v.shipLength || ((+v.dimensionA || 0) + (+v.dimensionB || 0));
      setStat(v.mmsi, v.name || '', +v.shipType || 0, len);
      const ts = Date.parse(v.msgtime) / 1000 | 0;
      if (v.latitude != null && v.longitude != null && ts) { setPos(v.mmsi, +v.latitude, +v.longitude, ts, +v.courseOverGround || 0, +v.speedOverGround || 0, 'kv', v.name || ''); bwN++; }
    }
    console.log('barentswatch: пассажирских судов', bwN);
  } catch (e) { console.log('barentswatch недоступен', e.name); }
})();
await Promise.all([asP, kvP, dtP, bwP, catP]);

// 4) Отбор круизных лайнеров
const FERRY = /\b(STENA|TALLINK|SILJA|VIKING (GRACE|GLORY|CINDERELLA|XPRS|AMORELLA|MARIELLA)|COLOR (MAGIC|FANTASY)|MOBY|GNV|CRUISE (ROMA|BARCELONA|SARDEGNA|OLBIA|BONARIA|SMERALDA|EUROPA)|FINN|DFDS|BRITTANY|PONT AVEN|IRISH|ULYSSES|W B YEATS|SPIRIT OF (BRITAIN|FRANCE)|PRIDE OF (KENT|CANTERBURY|ROTTERDAM|HULL|BRUGES)|TIRRENIA|CORSICA|MINOAN|ANEK|SUPERFAST|BLUE STAR|HELLENIC|LA SUPERBA|LA SUPREMA|EXCELLENT|MEGA (SMERALDA|EXPRESS)|PEARL SEAS|AURELIA|HURRICANE)\b/;
const ambiguous = k => k.length < 10 || !/\s/.test(k);
const confirmed = s => !!s && s.len >= 120 && (!s.type || (s.type >= 60 && s.type <= 69));
const ships = {}; let fromFleet = 0, fromCat = 0, fromType = 0, fromCache = 0;
for (const [mmsi, r] of pos) {
  const s = stat.get(mmsi), k = r[7] || (s && s.name) || okMMSI.get(mmsi) || '';
  if (!k) continue;
  const inList = lineOf.has(k) || catNames.has(k), cached = okMMSI.get(mmsi) === k;
  let ok = false;
  if (cached) { ok = true; fromCache++; }
  else if (inList) { ok = ambiguous(k) ? confirmed(s) : !(s && s.type && !(s.type >= 60 && s.type <= 69) && s.len && s.len < 100); if (ok) lineOf.has(k) ? fromFleet++ : fromCat++; }
  else if (s && s.type >= 60 && s.type <= 69 && s.len >= 200 && s.len < 500 && !FERRY.test(k)) { ok = true; fromType++; }
  if (!ok) continue;
  const o = ships[k]; if (o && o[2] >= r[2]) continue;
  ships[k] = [r[0], r[1], r[2], r[3], r[4], mmsi, r[6], lineOf.get(k) || '', catVoy.get(k) || null];
}
let kept = 0;
for (const [k, r] of Object.entries(prev)) if (!ships[k]) { ships[k] = [r[0], r[1], r[2], r[3], r[4], r[5], r[6] === 'kv' || r[6] === 'dt' ? r[6] : 'as', lineOf.get(k) || r[7] || '', catVoy.get(k) || null]; kept++; }
const n = Object.keys(ships).length;
fs.mkdirSync('out', { recursive: true });
fs.writeFileSync('out/cruise-ais.json', JSON.stringify({ at: new Date().toISOString(), src: 'aisstream.io + barentswatch.no/kystverket.no + digitraffic.fi', ships }));
const bwShips = Object.values(ships).filter(r => r[6] === 'kv').length;
console.log(`из Норвегии (BarentsWatch/Kystverket): ${bwShips}`);
console.log(`лайнеров: ${n} (свежих ${n - kept}: флоты ${fromFleet}, каталоги ${fromCat}, по типу/длине ${fromType}, по MMSI из прошлых ${fromCache}; из прошлого снимка ${kept}) · с рейсом из каталога: ${Object.values(ships).filter(r => r[8]).length}`);
