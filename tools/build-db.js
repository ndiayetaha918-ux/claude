#!/usr/bin/env node
/* ============================================================
   Drafter — Reconstruction complète de la base joueurs

   Sources (publiées pour être réutilisées, aucune page scrapée) :
   - Wikipédia (API, CC BY-SA) : clubs des 8 championnats 2026-27 et
     effectifs actuels → club, championnat, numéro
   - m.dongqiudi.com/en/market-values : valeurs marchandes du jour, club par
     club (identiques aux mises à jour Transfermarkt, contrôlées ci-dessous)
   - dcaribou/transfermarkt-datasets (CC0) : date de naissance, nationalité,
     poste, pied, taille, contrat, clubs passés ; valeur de secours

   Usage :
     node tools/build-db.js --cache <dossier> --fetch   télécharge
     node tools/build-db.js --cache <dossier>           simule + rapport
     node tools/build-db.js --cache <dossier> --write   écrit players.js

   Derrière un proxy : NODE_USE_ENV_PROXY=1 node tools/build-db.js …
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const argv = process.argv.slice(2);
const opt = k => { const i = argv.indexOf('--' + k); return i < 0 ? null : argv[i + 1]; };
const has = k => argv.includes('--' + k);
const CACHE = path.resolve(opt('cache') || path.join(__dirname, '..', '.db-cache'));
const DB_PATH = path.join(__dirname, '..', 'scripts', 'players.js');
const TODAY = new Date(opt('date') || Date.now());
const MIN_VALUE = 1;          // M€ : en dessous, hors base
const MIN_SQUAD = 14;         // on complète les petits clubs jusqu'à cet effectif

const UA = 'DrafterDataRefresh/1.0 (football game data refresh)';
const DATASET = 'https://pub-e682421888d945d684bcae8890b0ec20.r2.dev/data/';
const VALUES = 'https://m.dongqiudi.com/en/market-values/';
const VALUE_LEAGUES = { 4: 'Premier League', 3: 'La Liga', 5: 'Bundesliga', 9: 'Serie A', 12: 'Ligue 1', 15: 'Süper Lig', 197: 'Saudi Pro League', 1: 'Eredivisie' };
const SEASON = '2026–27';
const LEAGUES = {
  'Premier League': [`${SEASON} Premier League`, 20],
  'La Liga': [`${SEASON} La Liga`, 20],
  'Bundesliga': [`${SEASON} Bundesliga`, 18],
  'Serie A': [`${SEASON} Serie A`, 20],
  'Ligue 1': [`${SEASON} Ligue 1`, 18],
  'Süper Lig': [`${SEASON} Süper Lig`, 18],
  'Saudi Pro League': [`${SEASON} Saudi Pro League`, 18],
  'Eredivisie': [`${SEASON} Eredivisie`, 18],
};
// Nom Wikipédia → nom affiché dans le jeu (clés de CLUB_LOGOS quand elles existent)
const CLUB_NAME = {
  'Brighton & Hove Albion': 'Brighton', 'Newcastle United': 'Newcastle', 'Tottenham Hotspur': 'Tottenham',
  'Barcelona': 'FC Barcelona', 'Inter Milan': 'Inter', 'Roma': 'AS Roma', 'Como': 'Como 1907',
  'VfB Stuttgart': 'Stuttgart', 'Paris Saint-Germain': 'Paris SG', 'PSV Eindhoven': 'PSV', 'Ajax': 'Ajax Amsterdam',
  'FC Augsburg': 'Augsburg', 'SC Freiburg': 'Freiburg', 'Hamburger SV': 'Hamburg', 'TSG Hoffenheim': 'Hoffenheim',
  'SV Elversberg': 'Elversberg', 'SC Paderborn': 'Paderborn', 'Deportivo A Coruña': 'Deportivo La Corogne',
  'NEC': 'NEC Nijmegen', 'AZ': 'AZ Alkmaar',
};
// Codes pays Wikipédia (FIFA/IOC) → libellé Transfermarkt utilisé par le jeu
const NAT = {
  ALB:'Albania',ALG:'Algeria',ANG:'Angola',ARG:'Argentina',ARM:'Armenia',AUS:'Australia',AUT:'Austria',AZE:'Azerbaijan',BEL:'Belgium',
  BEN:'Benin',BIH:'Bosnia-Herzegovina',BRA:'Brazil',BUL:'Bulgaria',BFA:'Burkina Faso',BDI:'Burundi',CMR:'Cameroon',CAN:'Canada',
  CPV:'Cape Verde',CTA:'Central African Republic',CHI:'Chile',CHN:'China',COL:'Colombia',COM:'Comoros',CGO:'Congo',CRC:'Costa Rica',
  CIV:"Cote d'Ivoire",CRO:'Croatia',CUW:'Curacao',CYP:'Cyprus',CZE:'Czech Republic',COD:'DR Congo',DEN:'Denmark',DOM:'Dominican Republic',
  ECU:'Ecuador',EGY:'Egypt',ENG:'England',EQG:'Equatorial Guinea',EST:'Estonia',FIN:'Finland',FRA:'France',GAB:'Gabon',GEO:'Georgia',
  GER:'Germany',GHA:'Ghana',GRE:'Greece',GLP:'Guadeloupe',GUI:'Guinea',GNB:'Guinea-Bissau',HAI:'Haiti',HON:'Honduras',HUN:'Hungary',
  ISL:'Iceland',IDN:'Indonesia',IRN:'Iran',IRQ:'Iraq',IRL:'Ireland',ISR:'Israel',ITA:'Italy',JAM:'Jamaica',JPN:'Japan',JOR:'Jordan',
  KAZ:'Kazakhstan',KEN:'Kenya',KOR:'Korea, South',KOS:'Kosovo',KVX:'Kosovo',KSA:'Saudi Arabia',LVA:'Latvia',LBN:'Lebanon',LBR:'Liberia',LBY:'Libya',
  LTU:'Lithuania',LUX:'Luxembourg',MAD:'Madagascar',MLI:'Mali',MLT:'Malta',MTN:'Mauritania',MEX:'Mexico',MDA:'Moldova',MNE:'Montenegro',
  MAR:'Morocco',MOZ:'Mozambique',NED:'Netherlands',NZL:'New Zealand',NIG:'Niger',NGA:'Nigeria',MKD:'North Macedonia',NIR:'Northern Ireland',
  NOR:'Norway',PLE:'Palestine',PAN:'Panama',PAR:'Paraguay',PER:'Peru',PHI:'Philippines',POL:'Poland',POR:'Portugal',QAT:'Qatar',ROU:'Romania',
  RUS:'Russia',RWA:'Rwanda',SCO:'Scotland',SEN:'Senegal',SRB:'Serbia',SLE:'Sierra Leone',SVK:'Slovakia',SVN:'Slovenia',RSA:'South Africa',
  ESP:'Spain',SUR:'Suriname',SWE:'Sweden',SUI:'Switzerland',SYR:'Syria',TAN:'Tanzania',GAM:'The Gambia',TOG:'Togo',TUN:'Tunisia',
  TUR:'Türkiye',UGA:'Uganda',UKR:'Ukraine',UAE:'United Arab Emirates',USA:'United States',URU:'Uruguay',UZB:'Uzbekistan',VEN:'Venezuela',
  WAL:'Wales',YEM:'Yemen',SPA:'Spain',SER:'Serbia',SWI:'Switzerland',NGR:'Nigeria',ROM:'Romania',GIN:'Guinea',CUR:'Curacao',
  DRC:'DR Congo',THA:'Thailand',NCL:'New Caledonia',GUF:'French Guiana',MTQ:'Martinique',ZAM:'Zambia',ZIM:'Zimbabwe',
};
const FIFA = new Set(Object.values(NAT));   // Wikipédia donne la nationalité sportive
const POS = {
  'Goalkeeper':['GK'],'Centre-Back':['CB'],'Left-Back':['LB'],'Right-Back':['RB'],'Defensive Midfield':['DM'],'Central Midfield':['CM'],
  'Attacking Midfield':['AM'],'Left Midfield':['LM'],'Right Midfield':['RM'],'Left Winger':['LW'],'Right Winger':['RW'],
  'Second Striker':['SS'],'Centre-Forward':['ST','CF'],
};
// Postes secondaires plausibles (l'ancienne base en contenait d'aberrants)
const NEAR = {
  GK: [], CB: ['LB', 'RB', 'DM'], LB: ['CB', 'LWB', 'LM', 'LW', 'RB'], RB: ['CB', 'RWB', 'RM', 'RW', 'LB'],
  DM: ['CM', 'CB', 'AM', 'RB', 'LB'], CM: ['DM', 'AM', 'LM', 'RM', 'RB', 'LB'], AM: ['CM', 'SS', 'LW', 'RW', 'LM', 'RM', 'CF', 'ST', 'DM'],
  LM: ['LW', 'LB', 'LWB', 'CM', 'AM', 'RM', 'RW'], RM: ['RW', 'RB', 'RWB', 'CM', 'AM', 'LM', 'LW'],
  LW: ['LM', 'RW', 'AM', 'SS', 'ST', 'CF', 'LWB', 'RM'], RW: ['RM', 'LW', 'AM', 'SS', 'ST', 'CF', 'RWB', 'LM'],
  SS: ['AM', 'ST', 'CF', 'LW', 'RW'], ST: ['SS', 'LW', 'RW', 'AM'],
};
const GROUP = { Goalkeeper:'GK', Defender:'DF', Midfield:'MF', Attack:'FW' };

// Noms Wikipédia qu'aucune règle ne rapproche du jeu de données
const ALIAS = { 'Eli Junior Kroupi': 'Junior Kroupi', 'Sávio': 'Savinho' };

// Joueurs absents des pages « valeurs », relevés dans la presse (mise à jour Transfermarkt du
// 10/12/2026 : 90min.de/letztes-marktwert-update-2026-fur-die-bundesliga-die-grossten-gewinner-verlierer)
const PRESS = { 'Ibrahim Maza': 65, 'Younes Ebnoutalib': 28 };

// ---------- Utilitaires ----------
const sleep = ms => new Promise(r => setTimeout(r, ms));
const norm = s => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/ł/g, 'l').replace(/[đð]/g, 'd').replace(/ı/g, 'i').replace(/ß/g, 'ss').replace(/þ/g, 'th')
  .replace(/[’'`.]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const slug = s => norm(s).replace(/ /g, '-');

function parseCSV(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c !== '\r') cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  const h = rows.shift();
  return rows.filter(r => r.length === h.length).map(r => Object.fromEntries(h.map((k, i) => [k, r[i]])));
}
const dataset = name => parseCSV(zlib.gunzipSync(fs.readFileSync(path.join(CACHE, 'ds', name + '.csv.gz'))).toString('utf8'));

// ---------- Téléchargement ----------
async function wikiPages(titles) {
  const url = 'https://en.wikipedia.org/w/api.php?' + new URLSearchParams({ action: 'query', format: 'json', formatversion: '2',
    redirects: '1', prop: 'revisions', rvprop: 'content|timestamp', rvslots: 'main', titles: titles.join('|') });
  let last;
  for (let n = 0; n < 15; n++) {
    const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Encoding': 'gzip' } });
    if (r.ok) {
      const j = await r.json();
      const alias = new Map([...(j.query.normalized || []), ...(j.query.redirects || [])].map(x => [x.from, x.to]));
      const by = new Map(j.query.pages.filter(p => p.revisions).map(p => [p.title, p]));
      return titles.map(t => { let k = t; while (alias.has(k)) k = alias.get(k); const p = by.get(k);
        return p && { title: k, ts: p.revisions[0].timestamp, text: p.revisions[0].slots.main.content }; });
    }
    last = r.status;
    await sleep(1000 * (+r.headers.get('retry-after') || 15) + Math.random() * 4000);
  }
  throw new Error('Wikipédia : HTTP ' + last);
}
const wikiFile = t => path.join(CACHE, 'squads', encodeURIComponent(t).slice(0, 150) + '.json');
async function cachedPages(titles) {
  fs.mkdirSync(path.join(CACHE, 'squads'), { recursive: true });
  const todo = titles.filter(t => !fs.existsSync(wikiFile(t)));
  for (let i = 0; i < todo.length; i += 10) {
    const batch = todo.slice(i, i + 10);
    (await wikiPages(batch)).forEach((p, k) => { if (p) fs.writeFileSync(wikiFile(batch[k]), JSON.stringify(p)); else console.log('page absente :', batch[k]); });
    console.log(`pages ${Math.min(i + 10, todo.length)}/${todo.length}`);
    await sleep(1500);
  }
}
async function fetchValues() {
  const dir = path.join(CACHE, 'values'); fs.mkdirSync(dir, { recursive: true });
  const get = async k => {
    const f = path.join(dir, k.replace('/', '_') + '.html');
    if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8');
    for (let n = 0; n < 4; n++) {
      const r = await fetch(VALUES + k, { headers: { 'User-Agent': UA } });
      if (r.ok) { const t = await r.text(); fs.writeFileSync(f, t); await sleep(1200); return t; }
      if (r.status === 403) throw new Error('valeurs : accès refusé, on s\'arrête');
      await sleep(1000 * (+r.headers.get('retry-after') || 20));
    }
    throw new Error('valeurs : ' + k);
  };
  for (const id of Object.keys(VALUE_LEAGUES))
    for (const t of new Set([...(await get(id)).matchAll(/market-values\/team\/(\d+)"/g)].map(m => m[1]))) await get('team/' + t);
}
async function fetchAll() {
  await fetchValues();
  fs.mkdirSync(path.join(CACHE, 'ds'), { recursive: true });
  for (const n of ['players', 'transfers']) {
    const f = path.join(CACHE, 'ds', n + '.csv.gz');
    if (fs.existsSync(f)) continue;
    const r = await fetch(DATASET + n + '.csv.gz');
    if (!r.ok) throw new Error(n + ' : HTTP ' + r.status);
    fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
  }
  await cachedPages(Object.values(LEAGUES).map(l => l[0]));
  await cachedPages(clubList().map(c => c.page));
  await cachedPages([...new Set(build().needInfo)]);   // fiches des joueurs absents du jeu de données
}

// ---------- Wikipédia : clubs et effectifs ----------
const page = t => JSON.parse(fs.readFileSync(wikiFile(t), 'utf8'));
function clubList() {
  const out = [];
  for (const [league, [title, expected]] of Object.entries(LEAGUES)) {
    const t = page(title).text, m = new Map();
    const add = (p, n) => m.set(p.trim(), (n || p).trim());
    for (const x of t.matchAll(/\|\s*name_[^=|]+=\s*\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g)) add(x[1], x[2]);
    if (m.size !== expected) {
      m.clear();
      const i = t.search(/!\s*(?:Team|Club)s?\s*(?:\n|!!)[\s\S]{0,120}?Stadium/);
      if (i >= 0) for (const row of t.slice(i, t.indexOf('\n|}', i)).split(/\n\|-/).slice(1)) {
        const x = row.match(/\[\[(?!File)([^\]|]+)(?:\|([^\]]+))?\]\]/); if (x) add(x[1], x[2]);
      }
    }
    if (!m.size) for (const x of t.matchAll(/\|label=\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g)) add(x[1], x[2]);
    if (league === 'Ligue 1') { add('Paris Saint-Germain FC', 'Paris Saint-Germain'); add('Paris FC', 'Paris FC'); }
    if (m.size !== expected) throw new Error(`${league} : ${m.size} clubs au lieu de ${expected}`);
    for (const [p, n] of m) out.push({ league, page: p, name: CLUB_NAME[n] || n });
  }
  return out;
}
// Découpe un modèle {{…}} sur ses « | » de premier niveau
function templateArgs(s) {
  const out = []; let d = 0, cur = '';
  for (let i = 0; i < s.length; i++) {
    const two = s.substr(i, 2);
    if (two === '{{' || two === '[[') { d++; cur += two; i++; }
    else if (two === '}}' || two === ']]') { d--; cur += two; i++; }
    else if (s[i] === '|' && d === 0) { out.push(cur); cur = ''; }
    else cur += s[i];
  }
  out.push(cur); return out;
}
const YOUNG = /academy|youth|reserve|under[- ]?\d/i;
const SKIP = /loan|reserve|academy|youth|under[- ]?\d|\bu-?\d\d|women|former|notable|retired|\bB\b|II\b|second team|other players|development|juvenil|primavera|farm/i;
function squadOf(club) {
  const t = page(club.page).text.replace(/<!--[\s\S]*?-->/g, '');
  const out = []; let head = '', i = 0;
  const re = /\n(={2,5})\s*([^\n]*?)\s*\1|\n[;']{1,3}\s*([^\n{|]{3,80})|\{\{\s*(?:fs|fs2|efs|football squad2?)[ _]player2?\s*\|/gi;
  re.lastIndex = i;
  for (let m; (m = re.exec(t));) {
    if (m[2] != null || m[3] != null) { head = m[2] != null ? m[2] : m[3]; continue; }
    let d = 2, j = re.lastIndex;
    while (j < t.length && d > 0) { const w = t.substr(j, 2); if (w === '{{') { d += 2; j += 2; } else if (w === '}}') { d -= 2; j += 2; } else j++; }
    const args = {}; templateArgs(t.slice(re.lastIndex, j - 2)).forEach(a => { const e = a.indexOf('='); if (e > 0) args[a.slice(0, e).trim().toLowerCase()] = a.slice(e + 1).trim(); });
    // rubrique jeunes/réserve : gardée à part, pour les jeunes déjà cotés (ex. Dowman)
    const young = YOUNG.test(head) && !/loan|women|former|notable/i.test(head);
    if (!args.name || (SKIP.test(head) && !young)) continue;
    if (/on loan (?:to|at)\b/i.test(args.other || '')) continue;
    let nm = args.name.replace(/<ref[\s\S]*?(?:\/>|<\/ref>)/g, '');
    const sn = nm.match(/\{\{\s*sortname\s*\|([^|}]*)\|([^|}]*)/i);
    if (sn) nm = sn[1].trim() + ' ' + sn[2].trim();
    const il = nm.match(/\{\{\s*(?:ill|interlanguage link)\s*\|([^|}]*)/i);
    if (il) nm = il[1].trim();
    const lk = nm.match(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/);
    const title = lk ? lk[1] : nm; let shown = (lk ? lk[2] || lk[1] : nm).replace(/['{}\[\]]{2,}/g, '').trim();
    shown = ALIAS[shown] || shown;
    const born = title.match(/born[^)]*?(\d{4})/);
    out.push({ shown, link: lk ? lk[1].split('#')[0].trim() : null, title: title.replace(/\s*\([^)]*\)/g, '').trim(), born: born ? +born[1] : null, no: parseInt(args.no, 10) || null,
      nat: NAT[(args.nat || '').toUpperCase()] || args.nat || null, pos: (args.pos || '').toUpperCase().slice(0, 2), loanIn: /loan from/i.test(args.other || ''), young });
  }
  return out;
}

// ---------- Rapprochement Wikipédia ↔ jeu de données ----------
function buildIndex(rows) {
  const full = new Map(), last = new Map(), bag = new Map();
  const push = (m, k, v) => { if (!k) return; const a = m.get(k); if (!a) m.set(k, [v]); else if (!a.includes(v)) a.push(v); };
  rows.forEach(r => {
    const n = norm(r.name); push(full, n, r); push(full, r.player_code.replace(/-/g, ' '), r); push(last, n.split(' ').pop(), r); push(bag, bagKey(n), r);
  });
  return { full, last, bag };
}
// mêmes mots dans un autre ordre / découpage : « Seol Young-woo » = « Young-woo Seol »
const bagKey = n => n.replace(/ (?:al|el) /g, ' ').split(' ').sort().join(' ');
function resolve(e, idx, clubIds) {
  const score = r => {
    const by = r.date_of_birth ? +r.date_of_birth.slice(0, 4) : null, g = GROUP[r.position];
    if (e.born && by && Math.abs(e.born - by) > 1) return -99;
    if ((e.pos === 'GK') !== (g === 'GK') && g) return -99;
    // surnom d'un seul mot : on exige la même nationalité ou le même club
    if (!/ /.test(norm(e.title)) && r.country_of_citizenship !== e.nat && !clubIds.has(r.current_club_id)) return -99;
    return (e.born && by === e.born ? 5 : 0) + (r.country_of_citizenship === e.nat ? 3 : 0) + (g === e.pos ? 2 : 0)
      + (clubIds.has(r.current_club_id) ? 4 : 0) + (+r.last_season >= 2025 ? 1.5 : 0) + Math.log10(1 + (+r.market_value_in_eur || 0)) / 8;
  };
  const best = (list, min) => { const s = list.map(r => [score(r), r]).filter(x => x[0] >= min).sort((a, b) => b[0] - a[0]);
    if (!s.length || (s[1] && s[0][0] - s[1][0] < 0.05 && min > 3)) return null; return s[0][1]; };
  const exact = [...new Set([norm(e.title), norm(e.shown)].flatMap(n => idx.full.get(n) || []))];
  const x = best(exact, 1.5); if (x) return x;
  const y = best([...new Set([norm(e.title), norm(e.shown)].flatMap(n => idx.bag.get(bagKey(n)) || []))], 3); if (y) return y;
  // Sinon : même nom de famille + prénom compatible, avec nationalité et poste concordants
  const cands = new Set();
  for (const n of [norm(e.title), norm(e.shown)]) {
    const tk = n.split(' ');
    for (const w of tk) for (const r of idx.last.get(w) || []) {
      const rt = norm(r.name).split(' ');
      if (tk.length === 1 || rt.length === 1 ? tk.some(a => rt.includes(a)) : rt[0][0] === tk[0][0] && (rt.includes(tk[tk.length - 1]) || tk.includes(rt[rt.length - 1]))) cands.add(r);
    }
  }
  return best([...cands], 6);
}

// Fiche Wikipédia d'un joueur : naissance, taille, poste précis
const WPOS = [[/goalkeeper/, ['GK']], [/(centre|center|central)[- ]?(back|defen)/, ['CB']], [/left[- ](wing[- ])?back/, ['LB']], [/right[- ](wing[- ])?back/, ['RB']],
  [/full[- ]?back/, ['RB']], [/defensive mid/, ['DM']], [/attacking mid/, ['AM']], [/left mid/, ['LM']], [/right mid/, ['RM']], [/left wing/, ['LW']], [/right wing/, ['RW']],
  [/winger/, ['RW']], [/second striker/, ['SS']], [/striker|(centre|center)[- ]forward/, ['ST', 'CF']], [/\bmidfielder/, ['CM']], [/\bdefender/, ['CB']], [/\bforward/, ['ST', 'CF']]];
function wikiInfo(link) {
  if (!link || !fs.existsSync(wikiFile(link))) return null;
  const t = page(link).text, g = re => (t.match(re) || [])[1] || '';
  const d = t.match(/birth[ _]date[^|}]*(?:\|\s*[md]f\s*=\s*\w+)?\s*\|\s*(\d{4})\s*\|\s*(\d+)\s*\|\s*(\d+)/i), h = t.match(/height\s*=\s*\{\{[^}]*?m\s*=\s*([12]\.\d+)/i);
  const clean = x => x.toLowerCase().replace(/<ref[\s\S]*?(?:\/>|<\/ref>)/g, ' ').replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, '$1').replace(/<[^>]*>/g, ' ');
  // « plays as a left winger » (intro) puis l'infobox ; un poste précis prime sur « midfielder », « winger »…
  const raw = clean(g(/plays?(?: primarily| mainly)? as an? ([^.\n]{0,160}?)(?: for | club |\.|\n)/i)) + ' ; ' + clean(g(/\|\s*position\s*=\s*([^\n]+)/i));
  const vague = new Set(['\\bmidfielder', '\\bdefender', '\\bforward', 'winger', 'full[- ]?back']);
  const hits = WPOS.map(([re, v]) => ({ at: raw.search(re), v, vague: vague.has(re.source) })).filter(x => x.at >= 0).sort((a, b) => a.vague - b.vague || a.at - b.at);
  const pos = hits.length ? hits[0].v : null, codes = [...new Set(hits.flatMap(x => /RW/.test(x.v[0]) && x.vague ? ['RW', 'LW'] : x.v))];
  const sec = pos ? codes.filter(x => !pos.includes(x) && NEAR[pos[0]].includes(x)) : [];
  return { dob: d ? new Date(Date.UTC(+d[1], +d[2] - 1, +d[3])) : null, height: h ? Math.round(+h[1] * 100) : null, pos, sec };
}

// ---------- Valeurs du jour ----------
const unhtml = t => t.replace(/&#(\d+);/g, (_, c) => String.fromCodePoint(+c)).replace(/&#x([0-9a-f]+);/gi, (_, c) => String.fromCodePoint(parseInt(c, 16)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const euros = t => { const m = t.match(/€([\d.,]+)(bn|m|k)?/); return m ? +m[1].replace(',', '') * ({ bn: 1000, m: 1, k: 0.001 }[m[2]] || 1e-6) : 0; };
function liveValues() {
  const dir = path.join(CACHE, 'values'), by = new Map();
  if (!fs.existsSync(dir)) return [];
  for (const f of fs.readdirSync(dir).filter(f => f.startsWith('team_'))) {
    const t = fs.readFileSync(path.join(dir, f), 'utf8'), team = f.match(/\d+/)[0], name = unhtml((t.match(/<h1[^>]*>([^<]*?) player market values/) || [])[1] || '');
    for (const m of t.matchAll(/<td class="x"><a href="\/en\/player\/(\d+)">([^<]+)<\/a><\/td><td>([^<]*)<\/td><td>(\d*)[^<]*<\/td><td><b>([^<]+)/g))
      by.set(m[1], { id: m[1], name: unhtml(m[2]), n: norm(unhtml(m[2]).replace(/\./g, '. ')), team, club: name, grp: { G: 'GK', D: 'DF', M: 'MF', F: 'FW' }[m[3][0]], age: +m[4] || null, value: euros(m[5]) });
  }
  return [...by.values()];
}
const ageOn = (dob, d) => { let a = d.getUTCFullYear() - dob.getUTCFullYear(); if ((d.getUTCMonth() - dob.getUTCMonth() || d.getUTCDate() - dob.getUTCDate()) < 0) a--; return a; };
// Attribue à chaque joueur (candidats {names, grp, age, c}) sa valeur du jour
function matchValues(list, live) {
  const idx = new Map(), add = (k, v) => { if (!idx.has(k)) idx.set(k, new Set()); idx.get(k).add(v); };
  live.forEach(v => v.n.split(' ').forEach(w => add(w, v)));
  // similarité des noms : 4 identique, 3 mêmes mots, 2 nom court contenu ou initiale + nom, 1 un mot long commun
  const sim = (a, b) => {
    if (a === b) return 4; if (bagKey(a) === bagKey(b) || a.replace(/ /g, '') === b.replace(/ /g, '')) return 3.5;
    const x = a.split(' '), y = b.split(' '), [s, l] = x.length <= y.length ? [x, y] : [y, x];
    if (s.every(w => l.includes(w))) return s.length > 1 ? 3 : 2;
    // « A. García » : initiale + nom de famille
    if (s.length === 2 && s[0].length === 1 && l[0][0] === s[0] && l.includes(s[1])) return 2;
    const c = s.filter(w => w.length > 3 && l.includes(w));
    if (c.length && x[0][0] === y[0][0]) return 2; return c.length ? 1 : 0;
  };
  const pairs = p => { const cand = new Set(p.names.flatMap(n => n.split(' ')).flatMap(w => [...(idx.get(w) || [])]));
    return [...cand].map(v => [Math.max(...p.names.map(n => sim(n, v.n))), v]).filter(x => x[0]); };
  // 1. quelle page « valeurs » correspond à quel club ? vote des noms identiques
  const votes = new Map();
  list.forEach(p => pairs(p).forEach(([k, v]) => { if (k < 3 || (p.age && v.age && Math.abs(p.age - v.age) > 1)) return;
    if (!votes.has(p.c)) votes.set(p.c, {}); const o = votes.get(p.c); o[v.team] = (o[v.team] || 0) + 1; }));
  const teamOf = new Map([...votes].map(([c, o]) => [c, Object.entries(o).sort((a, b) => b[1] - a[1])[0][0]]));
  // 2. score de chaque paire, puis attribution du meilleur score au moins bon
  const all = [];
  list.forEach(p => pairs(p).forEach(([k, v]) => {
    const same = teamOf.get(p.c) === v.team, d = p.age && v.age ? Math.abs(p.age - v.age) : null;
    if ((p.grp === 'GK') !== (v.grp === 'GK')) return;
    if (d !== null && d > 1 && !(same && k >= 3 && d <= 3)) return;
    if (same ? k + (d === 0 ? 1 : 0) < 2 : !(k >= 3 && d !== null && d <= 1) && !(k === 2 && d === 0 && p.grp === v.grp && p.names.some(n => n.split(' ').pop() === v.n.split(' ').pop()) && p.names.some(n => / /.test(n)) && / /.test(v.n))) return;
    all.push([k * 2 + (same ? 4 : 0) + (d === 0 ? 2 : d === 1 ? 1 : 0) + (p.grp === v.grp ? 1 : 0), p, v, same]);
  }));
  all.sort((a, b) => b[0] - a[0]);
  const used = new Set();
  for (const [score, p, v, same] of all) if (!p.live && !used.has(v.id)) { p.live = v; p.liveScore = score; p.liveSame = same; used.add(v.id); }
  // 3. reste d'un même club : même âge, même ligne, valeur voisine, et un seul candidat de chaque côté
  const left = list.filter(p => !p.live && p.age && p.june), rest = live.filter(v => !used.has(v.id)), guess = [];
  const ok = (p, v) => teamOf.get(p.c) === v.team && p.age === v.age && p.grp === v.grp && v.value <= p.june * 2 && v.value >= p.june / 2;
  left.forEach(p => { const vs = rest.filter(v => ok(p, v)); if (vs.length === 1 && left.filter(q => ok(q, vs[0])).length === 1) guess.push([p, vs[0]]); });
  guess.forEach(([p, v]) => { p.live = v; p.liveSame = true; p.weak = true; used.add(v.id); });
  return { used, teamOf, weak: guess.map(([p, v]) => `${p.names[0]} = ${v.name} ${p.june}→${v.value} (${v.club})`) };
}

// ---------- Construction ----------
function build() {
  const rows = dataset('players').filter(r => +r.last_season >= 2023);
  const byId = new Map(rows.map(r => [r.player_id, r])), idx = buildIndex(rows);
  const clubs = clubList();

  global.window = {};
  delete require.cache[require.resolve(DB_PATH)];
  require(DB_PATH);
  const prev = new Map(); global.window.PLAYERS.forEach(p => { if (p.tmid && !prev.has(p.tmid)) prev.set(p.tmid, p); });

  // Un club Wikipédia ↔ son identifiant dans le jeu de données : vote des joueurs reconnus
  const picks = [], unresolved = [];
  for (const c of clubs) {
    c.squad = squadOf(c); c.ts = page(c.page).ts;
    const vote = {};
    c.squad.forEach(e => { const r = resolve(e, idx, new Set()); if (r) vote[r.current_club_id] = (vote[r.current_club_id] || 0) + 1; });
    const top = Object.entries(vote).sort((a, b) => b[1] - a[1])[0];
    c.id = top && top[1] >= 4 ? top[0] : null;
  }
  const taken = new Map();
  for (const c of clubs) for (const e of c.squad) {
    const r = resolve(e, idx, new Set(c.id ? [c.id] : []));
    if (e.young && !(r && r.current_club_id === c.id && +r.market_value_in_eur >= 5e6)) { e.skip = true; continue; }
    if (!r) { unresolved.push({ e, c }); continue; }
    const other = taken.get(r.player_id);
    if (other) {               // cité par deux clubs : le prêt entrant puis la page la plus récente gagnent
      if (other.c === c || other.e.loanIn || (!e.loanIn && other.c.ts >= c.ts)) continue;
      picks.splice(picks.indexOf(other), 1);
    }
    const pick = { e, r, c }; taken.set(r.player_id, pick); picks.push(pick);
  }

  // Valeur du jour ; à défaut, celle de juin 2026 du jeu de données
  const live = liveValues();
  const cand = picks.map(p => ({ p, c: p.c, grp: GROUP[p.r.position] || p.e.pos, names: [...new Set([norm(p.e.shown), norm(p.e.title), norm(p.r.name)])],
    age: p.r.date_of_birth ? ageOn(new Date(p.r.date_of_birth.replace(' ', 'T') + 'Z'), TODAY) : null }));
  cand.forEach(x => { x.june = (+x.p.r.market_value_in_eur || 0) / 1e6; });
  // Joueurs absents du jeu de données (promus, jeunes) : effectif Wikipédia + valeur du jour
  const extra = unresolved.map(u => { const i = wikiInfo(u.e.link); return { u, i, c: u.c, grp: u.e.pos, names: [...new Set([norm(u.e.shown), norm(u.e.title)])],
    age: i && i.dob ? ageOn(i.dob, TODAY) : null }; });
  const { used, teamOf, weak } = matchValues([...cand, ...extra], live);
  cand.forEach(x => { x.p.live = x.live; x.p.liveSame = x.liveSame; x.p.press = !x.live && PRESS[x.p.r.name]; x.p.v = x.live ? x.live.value : x.p.press || (+x.p.r.market_value_in_eur || 0) / 1e6; });

  // Clubs passés (hors équipes de jeunes), nommés comme dans le jeu
  const nameById = new Map(clubs.filter(c => c.id).map(c => [c.id, c.name]));
  const past = new Map();
  dataset('transfers').sort((a, b) => b.transfer_date < a.transfer_date ? -1 : 1).forEach(t => {
    if (!taken.has(t.player_id)) return;
    const n = nameById.get(t.from_club_id) || t.from_club_name;
    if (!n || /\bU-?\d\d\b|\bYth|Youth|Jgd|\bII\b|\bB$|Without|Retired|Unknown|Acad|Reserves|Primavera|Sub-|Own|Career|Ban\b/i.test(n)) return;
    if (!past.has(t.player_id)) past.set(t.player_id, []);
    const a = past.get(t.player_id); if (!a.includes(n)) a.push(n);
  });

  const ids = new Set(), out = [];
  const make = ({ e, r, c, v: m }) => {
    const old = prev.get(r.player_id);
    const value = m >= 8 ? Math.round(m) : Math.max(0.1, Math.round(m * 10) / 10);
    const dob = r.date_of_birth && new Date(r.date_of_birth.replace(' ', 'T') + 'Z');
    let age = dob ? TODAY.getUTCFullYear() - dob.getUTCFullYear() : 25;
    if (dob && (TODAY.getUTCMonth() - dob.getUTCMonth() || TODAY.getUTCDate() - dob.getUTCDate()) < 0) age--;
    const main = POS[r.sub_position] || (old && old.posMain) || ({ GK: ['GK'], DF: ['CB'], MF: ['CM'], FW: ['ST', 'CF'] })[GROUP[r.position] || e.pos] || ['CM'];
    const sec = old ? [...(old.posMain || []), ...(old.posSec || [])].filter((x, i, a) => !main.includes(x) && a.indexOf(x) === i && NEAR[main[0]].includes(x)) : [];
    let id = old && !ids.has(old.id) ? old.id : slug(r.name); if (ids.has(id)) id += '-' + r.player_id; ids.add(id);
    const p = { id, name: old ? old.name.replace(/\s*\([^)]*\)$/, '') : r.name, age, nat: FIFA.has(e.nat) ? e.nat : r.country_of_citizenship, club: c.name, league: c.league, value,
      positions: [...main, ...sec], former: (past.get(r.player_id) || []).filter(x => x !== c.name).slice(0, 8), tmid: r.player_id };
    ['sofa', 'fot', 'sofifa'].forEach(k => { if (old && old[k]) p[k] = old[k]; });
    p.posMain = main; p.posSec = sec;
    const ph = (r.image_url || '').match(/\/(\d+)-(\d+\.\w+)/); if (ph && ph[1] === r.player_id) p.ph = ph[2];
    if (e.no) p.shirt = e.no;
    if (r.height_in_cm) p.height = +r.height_in_cm;
    if (r.foot) p.foot = r.foot;
    if (r.contract_expiration_date && r.current_club_id === c.id) p.contract = r.contract_expiration_date.slice(0, 10);
    return p;
  };
  for (const c of clubs) {
    c.squad = c.squad.filter(e => !e.skip);
    const l = picks.filter(p => p.c === c).sort((a, b) => b.v - a.v);
    c.found = l.length;
    const keepers = l.filter(p => p.r.position === 'Goalkeeper').slice(0, 2);   // tout club reste jouable
    l.forEach((p, i) => { const v = p.v; if (v >= MIN_VALUE || (v > 0 && (i < MIN_SQUAD || keepers.includes(p)))) out.push(make(p)); });
  }
  const added = [], needInfo = [];
  extra.filter(x => x.live && x.liveSame && x.live.value >= 0.5).forEach(({ u: { e, c }, i, live: v, age }) => {
    if (e.link && !i) needInfo.push(e.link);
    const main = (i && i.pos) || { GK: ['GK'], DF: ['CB'], MF: ['CM'], FW: ['ST', 'CF'] }[e.pos] || ['CM'];
    const sec = (i && i.pos && i.sec) || [];
    let id = slug(e.shown); if (ids.has(id)) id += '-' + slug(c.name); ids.add(id);
    const p = { id, name: e.shown, age: age || v.age || 24, nat: e.nat, club: c.name, league: c.league, value: v.value >= 8 ? Math.round(v.value) : Math.round(v.value * 10) / 10,
      positions: [...main, ...sec], former: [], posMain: main, posSec: sec };
    if (e.no) p.shirt = e.no; if (i && i.height) p.height = i.height;
    out.push(p); added.push(p);
  });
  out.sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  // Même nom mais nationalité différente : rapprochements à relire
  const doubt = picks.filter(p => p.e.nat && p.r.country_of_citizenship && p.e.nat !== p.r.country_of_citizenship
    && p.r.current_club_id !== p.c.id).map(p => `${p.e.shown} ${p.e.nat} ↔ ${p.r.name} ${p.r.country_of_citizenship} [${p.r.current_club_name}] (${p.c.name})`);
  return { out, clubs, unresolved, rows, taken, doubt, prev, picks, live, used, teamOf, weak, added, needInfo };
}

function report({ out, clubs, unresolved, rows, taken, doubt, picks, live, used, teamOf, weak, added, needInfo }) {
  console.log(`ajoutés hors jeu de données : ${added.length} ; fiches Wikipédia à télécharger : ${needInfo.length} ; rapprochés par déduction :`, weak.join(', '));
  const inDb = picks.filter(p => out.some(o => o.tmid === p.r.player_id));
  for (const min of [40, 20, 10, 1]) { const l = inDb.filter(p => p.v >= min); console.log(`valeur du jour, ≥ ${min} M€ : ${l.filter(p => p.live || p.press).length}/${l.length}`); }
  const old = inDb.filter(p => !p.live && !p.press).sort((a, b) => b.v - a.v);
  console.log('restés à la valeur de juin :', old.slice(0, has('verbose') ? 400 : 25).map(p => `${p.r.name} ${p.v} (${p.c.name})`).join(', '));
  const teams = new Set(teamOf.values());
  const free = live.filter(v => !used.has(v.id) && teams.has(v.team) && v.value >= 1).sort((a, b) => b.value - a.value);
  console.log(`valeurs non attribuées (${free.length}) :`, free.slice(0, has('verbose') ? 400 : 25).map(v => `${v.name} ${v.value} ${v.age} (${v.club})`).join(', '));
  console.log(`${out.length} joueurs, ${clubs.length} clubs`);
  const L = {}; out.forEach(p => { (L[p.league] = L[p.league] || []).push(p); });
  for (const l in L) console.log(`  ${l} : ${L[l].length}`);
  const entries = clubs.reduce((s, c) => s + c.squad.length, 0);
  console.log(`rapprochés : ${taken.size}/${entries} ; non trouvés : ${unresolved.length}`);
  const thin = clubs.filter(c => c.squad.length < 18 || c.found / c.squad.length < 0.8 || !out.some(p => p.club === c.name && p.positions[0] === 'GK'));
  if (thin.length) console.log("clubs à contrôler :", thin.map(c => `${c.name} ${c.found}/${c.squad.length}`).join(', '));
  const oldest = clubs.slice().sort((a, b) => a.ts < b.ts ? -1 : 1).slice(0, 5);
  console.log('pages les moins récentes :', oldest.map(c => `${c.name} ${c.ts.slice(0, 10)}`).join(', '));
  const miss = rows.filter(r => +r.market_value_in_eur >= 25e6 && +r.last_season >= 2025 && !taken.has(r.player_id)).sort((a, b) => b.market_value_in_eur - a.market_value_in_eur);
  console.log(`cotés ≥ 25 M€ absents de la base (${miss.length}) :`, miss.map(r => `${r.name} ${r.market_value_in_eur / 1e6} [${r.current_club_name}]`).join(', '));
  if (has('audit')) {
    const j = p => (+p.r.market_value_in_eur || 0) / 1e6, L = picks.filter(p => p.live && Math.max(p.v, j(p)) >= 5);
    const show = p => `${p.r.name} = ${p.live.name} ${j(p)}→${p.v} (${p.c.name} / ${p.live.club})`;
    console.log('\n-- plus gros écarts\n' + L.sort((a, b) => Math.abs(Math.log((b.v || .1) / (j(b) || .1))) - Math.abs(Math.log((a.v || .1) / (j(a) || .1)))).slice(0, 60).map(show).join('\n'));
    console.log('\n-- club différent dans la source\n' + picks.filter(p => p.live && !p.liveSame).sort((a, b) => b.v - a.v).slice(0, 60).map(show).join('\n'));
  }
  if (has('verbose')) console.log(`rapprochements à relire (${doubt.length}) :\n  ` + doubt.join('\n  '));
  if (has('verbose')) console.log('non trouvés :', unresolved.map(u => `${u.e.shown} (${u.c.name})`).join(', '));
}

function write({ out }) {
  const lines = fs.readFileSync(DB_PATH, 'utf8').split('\n');
  const i = lines.findIndex(l => l.startsWith('window.PLAYERS = '));
  const head = ['// Drafter — base joueurs, saison 2026-27 (générée par tools/build-db.js, ne pas éditer à la main)',
    `// ${out.length} joueurs, 8 championnats. Clubs : Wikipédia (CC BY-SA), relevés le ${TODAY.toISOString().slice(0, 10)}.`,
    `// Valeurs en M€ relevées le ${TODAY.toISOString().slice(0, 10)} (m.dongqiudi.com). Âge, poste, contrat : dcaribou/transfermarkt-datasets (CC0).`];
  fs.writeFileSync(DB_PATH, [...head, 'window.PLAYERS = ' + JSON.stringify(out) + ';', ...lines.slice(i + 1)].join('\n'));
  console.log('écrit :', DB_PATH);
}

(async () => {
  if (has('fetch')) await fetchAll();
  else { const res = build(); report(res); if (has('write')) write(res); }
})().catch(e => { console.error(e.message); process.exit(1); });
