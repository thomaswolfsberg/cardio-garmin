// Garmin-forbindelse til cardio-appen (https://thomaswolfsberg.github.io/cardio/).
// Tager imod appens nøgle og en handling, henter fra Garmins personlige API og sender
// Garmins svar uændret tilbage. Intet gemmes eller logges af koden.
// Handlinger (fast liste):
//   liste     – aktivitetslisten for en periode (fra–til, højst 14 dage)
//   aktivitet – Garmins opsummering af én aktivitet
//   fil       – originalfilen for én aktivitet, sendt videre byte for byte
const ORIGIN = 'https://thomaswolfsberg.github.io';
const GARMIN = 'https://personal.connectapi.garmin.com';
const TOKEN_PATH = '/personalapitoken-service/personal-api/personal-api-key/token';

const isDate = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(new Date(d + 'T12:00:00Z'));
const isId = v => typeof v === 'string' && /^[1-9]\d{0,19}$/.test(v);
const asBody = txt => { try { return JSON.parse(txt); } catch (e) { return txt; } };

// Aktivitetslisten hentes side for side (højst 5 sider à 50), som i gym-garmin.
const SIDE = 50, MAX_SIDER = 5;

module.exports = async function handler(req, res) {
  const origin = req.headers.origin;
  if (origin === ORIGIN) {
    res.setHeader('Access-Control-Allow-Origin', ORIGIN);
    res.setHeader('Vary', 'Origin');
  }
  if (req.method === 'OPTIONS') {
    if (origin !== ORIGIN) return res.status(403).end();
    res.setHeader('Access-Control-Allow-Methods', 'POST');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
    return res.status(204).end();
  }
  if (origin !== ORIGIN) return res.status(403).json({ fejl: 'origin' });
  if (req.method !== 'POST') return res.status(405).json({ fejl: 'metode' });

  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = null; } }
  const key = b && typeof b.key === 'string' ? b.key.trim() : '';
  if (!key || key.length > 2000) return res.status(400).json({ fejl: 'nøgle mangler' });
  const handling = b && b.handling;
  if (handling === 'liste') {
    const fra = b.fra, til = b.til;
    if (!isDate(fra) || !isDate(til) || til < fra) return res.status(400).json({ fejl: 'periode' });
    if ((new Date(til + 'T12:00:00Z') - new Date(fra + 'T12:00:00Z')) / 864e5 > 13) return res.status(400).json({ fejl: 'periode for lang' });
  } else if (handling === 'aktivitet' || handling === 'fil') {
    if (!isId(b.id)) return res.status(400).json({ fejl: 'id' });
  } else return res.status(400).json({ fejl: 'handling' });

  // Nøglen byttes til et adgangstoken (gemmes ikke). Samme fremgangsmåde som gym-garmin.
  let token;
  try {
    const t = await fetch(GARMIN + TOKEN_PATH, { method: 'POST', headers: { Authorization: 'ApiKey ' + key }, signal: AbortSignal.timeout(20000) });
    const txt = await t.text();
    if (t.status === 401 || t.status === 403) return res.status(401).json({ fejl: 'nøgle afvist', garminStatus: t.status });
    if (!t.ok) return res.status(502).json({ fejl: 'fejl hos Garmin', garminStatus: t.status });
    // Svarets format er ikke dokumenteret her: ren tekst eller JSON med tokenet i et af de kendte felter (gæt, som i gym-garmin).
    const j = asBody(txt);
    token = typeof j === 'string' ? j.trim() : (j && (j.access_token || j.accessToken || j.token)) || '';
    if (!token) return res.status(502).json({ fejl: 'intet token fra Garmin', garminStatus: t.status });
  } catch (e) {
    return res.status(502).json({ fejl: 'ingen forbindelse til Garmin' });
  }

  res.setHeader('Cache-Control', 'no-store');
  const hent = async (path, accept) => {
    try {
      const r = await fetch(GARMIN + path, { headers: { Authorization: 'Bearer ' + token, Accept: accept || 'application/json' }, signal: AbortSignal.timeout(30000) });
      return { r };
    } catch (e) {
      return { r: null };
    }
  };

  if (handling === 'liste') {
    const out = { hentet: null, fra: b.fra, til: b.til, sider: [], ufaerdig: false };
    for (let s = 0; s < MAX_SIDER; s++) {
      const path = `/activitylist-service/activities/search/activities?start=${s * SIDE}&limit=${SIDE}&startDate=${b.fra}&endDate=${b.til}`;
      const { r } = await hent(path);
      const side = r ? { adresse: path, status: r.status, svar: await r.text() } : { adresse: path, status: 0, svar: null, fejl: 'ingen forbindelse' };
      out.sider.push(side);
      let n = -1;
      try { const a = JSON.parse(side.svar); if (Array.isArray(a)) n = a.length; } catch (e) {}
      if (side.status !== 200 || n < SIDE) break;
      if (s === MAX_SIDER - 1) out.ufaerdig = true;
    }
    out.hentet = new Date().toISOString();
    return res.status(200).json(out);
  }

  if (handling === 'aktivitet') {
    const path = `/activity-service/activity/${b.id}`;
    const { r } = await hent(path);
    if (!r) return res.status(200).json({ hentet: new Date().toISOString(), adresse: path, status: 0, svar: null, fejl: 'ingen forbindelse' });
    return res.status(200).json({ hentet: new Date().toISOString(), adresse: path, status: r.status, svar: await r.text() });
  }

  // handling === 'fil': originalfilen sendes videre nøjagtigt, som Garmin sender den.
  // Accept-listen er den, Garmins eget Python-bibliotek bruger.
  const { r } = await hent(`/download-service/files/activity/${b.id}`, 'application/zip, application/x-zip-compressed, application/octet-stream');
  if (!r) return res.status(502).json({ fejl: 'ingen forbindelse til Garmin' });
  if (!r.ok) {
    const txt = await r.text().catch(() => '');
    return res.status(502).json({ fejl: 'fejl hos Garmin', garminStatus: r.status, svar: txt.slice(0, 2000) });
  }
  const buf = Buffer.from(await r.arrayBuffer());
  if (!buf.length) return res.status(502).json({ fejl: 'tom fil fra Garmin', garminStatus: r.status });
  res.setHeader('Content-Type', r.headers.get('content-type') || 'application/octet-stream');
  res.setHeader('X-Garmin-Status', String(r.status));
  res.setHeader('Access-Control-Expose-Headers', 'X-Garmin-Status');
  return res.status(200).end(buf);
};
