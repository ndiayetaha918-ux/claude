#!/usr/bin/env node
/* ============================================================
   Drafter — Pipeline scraping LOGOS / écussons de clubs
   Récupère les vrais écussons depuis Wikipedia (MediaWiki API)
   et les stocke localement dans assets/logos/.

   Pourquoi local et pas hotlink ?
   - Pas de dépendance réseau au runtime (le jeu marche hors-ligne)
   - Wikimedia n'aime pas le hotlink massif (rate-limit)
   - Le lien de visualisation reste stable : tout est commité.

   Utilisation :
     node tools/scrape-logos.js            # télécharge la liste curée
     node tools/scrape-logos.js --check    # dry-run : résout les URLs, n'écrit rien
     node tools/scrape-logos.js --force    # re-télécharge même si déjà présent

   Sortie :
   - assets/logos/<slug>.(svg|png)   les écussons
   - scripts/club-logos.js            window.CLUB_LOGOS = { "Club": "assets/logos/.." }

   Source : https://en.wikipedia.org/w/api.php (prop=pageimages, piprop=original)
   L'image principale d'un article de club = son écusson dans 99% des cas.
   ============================================================ */

const fs = require('fs');
const path = require('path');
const https = require('https');

const ROOT = path.join(__dirname, '..');
const LOGOS_DIR = path.join(ROOT, 'assets', 'logos');
const MAP_PATH = path.join(ROOT, 'scripts', 'club-logos.js');

const ARGS = process.argv.slice(2);
const DRY = ARGS.includes('--check');
const FORCE = ARGS.includes('--force');

const UA = 'DrafterDataRefresh/1.0 (football game data refresh)';
const DELAY_MS = 800;

// -------- Liste curée : nom utilisé dans players.js -> titre Wikipédia + alias éventuels --------
// (couvre les clubs des compos de "Guess The Team" + clubs des stars Ronaldo/Messi/etc.)
const CLUBS = [
  { name: 'Real Madrid',       title: 'Real Madrid CF' },
  { name: 'FC Barcelona',      title: 'FC Barcelona' },
  { name: 'Atlético Madrid',   title: 'Atlético Madrid' },
  { name: 'Athletic Bilbao',   title: 'Athletic Bilbao' },
  { name: 'Real Sociedad',     title: 'Real Sociedad' },
  { name: 'Manchester City',   title: 'Manchester City F.C.' },
  { name: 'Manchester United', title: 'Manchester United F.C.' },
  { name: 'Arsenal',           title: 'Arsenal F.C.' },
  { name: 'Liverpool',         title: 'Liverpool F.C.' },
  { name: 'Chelsea',           title: 'Chelsea F.C.' },
  { name: 'Tottenham',         title: 'Tottenham Hotspur F.C.' },
  { name: 'Newcastle',         title: 'Newcastle United F.C.' },
  { name: 'Aston Villa',       title: 'Aston Villa F.C.' },
  { name: 'West Ham',          title: 'West Ham United F.C.' },
  { name: 'Crystal Palace',    title: 'Crystal Palace F.C.' },
  { name: 'Burnley FC',        title: 'Burnley F.C.', aliases: ['Burnley'] },
  { name: 'Paris SG',          title: 'Paris Saint-Germain F.C.', aliases: ['PSG', 'Paris Saint-Germain'] },
  { name: 'Marseille',         title: 'Olympique de Marseille', aliases: ['Olympique Marseille'] },
  { name: 'Lyon',              title: 'Olympique Lyonnais' },
  { name: 'Bayern Munich',     title: 'FC Bayern Munich', aliases: ['Bayern München'] },
  { name: 'Bayer Leverkusen',  title: 'Bayer 04 Leverkusen' },
  { name: 'RB Leipzig',        title: 'RB Leipzig' },
  { name: 'Borussia Dortmund', title: 'Borussia Dortmund' },
  { name: 'Inter',             title: 'Inter Milan', aliases: ['Inter Milan', 'Internazionale'] },
  { name: 'AC Milan',          title: 'AC Milan' },
  { name: 'Juventus',          title: 'Juventus FC' },
  { name: 'Atalanta',          title: 'Atalanta BC' },
  { name: 'Lazio',             title: 'S.S. Lazio' },
  { name: 'Napoli',            title: 'S.S.C. Napoli' },
  { name: 'AS Roma',           title: 'A.S. Roma', aliases: ['Roma'] },
  { name: 'Como 1907',         title: 'Como 1907' },
  { name: 'FC Porto',          title: 'FC Porto', aliases: ['Porto'] },
  { name: 'Sporting CP',       title: 'Sporting CP' },
  { name: 'Benfica',           title: 'S.L. Benfica' },
  { name: 'Al-Nassr',          title: 'Al-Nassr FC', aliases: ['Al Nassr', 'Al-Nassr FC'] },
  { name: 'Al-Hilal',          title: 'Al-Hilal SFC', aliases: ['Al Hilal'] },
  { name: 'Inter Miami',       title: 'Inter Miami CF', aliases: ['Inter Miami CF'] },
  // — couverture étendue (variante Sélection : club de chaque international) —
  { name: 'Tottenham',         title: 'Tottenham Hotspur F.C.', file: 'File:Tottenham Hotspur.svg', aliases: ['Tottenham Hotspur'] },
  { name: 'Everton',           title: 'Everton F.C.' },
  { name: 'Brighton',          title: 'Brighton & Hove Albion F.C.', aliases: ['Brighton & Hove Albion'] },
  { name: 'Brentford',         title: 'Brentford F.C.' },
  { name: 'Fulham',            title: 'Fulham F.C.' },
  { name: 'Nottingham Forest', title: 'Nottingham Forest F.C.' },
  { name: 'Wolverhampton',     title: 'Wolverhampton Wanderers F.C.', aliases: ['Wolves'] },
  { name: 'Bournemouth',       title: 'A.F.C. Bournemouth', aliases: ['AFC Bournemouth'] },
  { name: 'Leeds United',      title: 'Leeds United F.C.', aliases: ['Leeds'] },
  { name: 'Sunderland',        title: 'Sunderland A.F.C.', aliases: ['Sunderland AFC'] },
  { name: 'Villarreal',        title: 'Villarreal CF' },
  { name: 'Real Betis',        title: 'Real Betis' },
  { name: 'Sevilla',           title: 'Sevilla FC' },
  { name: 'Valencia',          title: 'Valencia CF' },
  { name: 'Girona',            title: 'Girona FC' },
  { name: 'UD Almería',        title: 'UD Almería', aliases: ['Almería'] },
  { name: 'Stuttgart',         title: 'VfB Stuttgart' },
  { name: 'Eintracht Frankfurt', title: 'Eintracht Frankfurt' },
  { name: 'Fiorentina',        title: 'ACF Fiorentina' },
  { name: 'Bologna',           title: 'Bologna FC 1909' },
  { name: 'Torino',            title: 'Torino F.C.' },
  { name: 'Lille',             title: 'Lille OSC' },
  { name: 'Nice',              title: 'OGC Nice' },
  { name: 'Lens',              title: 'RC Lens' },
  { name: 'Rennes',            title: 'Stade Rennais F.C.' },
  { name: 'Monaco',            title: 'AS Monaco FC', aliases: ['AS Monaco'] },
  { name: 'Ajax Amsterdam',    title: 'AFC Ajax', aliases: ['Ajax'] },
  { name: 'PSV',               title: 'PSV Eindhoven', aliases: ['PSV Eindhoven'] },
  { name: 'Feyenoord',         title: 'Feyenoord' },
  { name: 'Fenerbahçe',        title: 'Fenerbahçe S.K. (football)', aliases: ['Fenerbahce'] },
  { name: 'Galatasaray',       title: 'Galatasaray S.K. (football)' },
  { name: 'Al-Ittihad',        title: 'Al-Ittihad Club (Jeddah)', aliases: ['Al Ittihad'] },
  { name: 'Al-Ahli',           title: 'Al-Ahli Saudi FC', aliases: ['Al Ahli'] },
  { name: 'Flamengo',          title: 'CR Flamengo' },
  { name: 'São Paulo',         title: 'São Paulo FC', aliases: ['Sao Paulo'] },
  { name: 'Corinthians',       title: 'Sport Club Corinthians Paulista' },
  { name: 'River Plate',       title: 'Club Atlético River Plate' },
  { name: 'Boca Juniors',      title: 'Boca Juniors' },
  { name: 'Celtic',            title: 'Celtic F.C.' },
  { name: 'Rangers',           title: 'Rangers F.C.' },
  // — clubs 2026-27 (fichier relevé dans l'infobox Wikipédia) —
  { name: '1. FC Köln', title: '1. FC Köln', file: 'File:Wappen 1 FC Koeln.svg' },
  { name: 'ADO Den Haag', title: 'ADO Den Haag', file: 'File:ADO Den Haag logo.svg' },
  { name: 'AZ Alkmaar', title: 'AZ Alkmaar', file: 'File:AZ Alkmaar.svg' },
  { name: 'Abha', title: 'Abha Club', file: 'File:Abha Club Logo.svg' },
  { name: 'Al-Ettifaq', title: 'Al-Ettifaq Club', file: 'File:Al-Ettifaq FC logo.svg' },
  { name: 'Al-Faisaly', title: 'Al Faisaly FC', file: 'File:Al Faisaly FC logo.svg' },
  { name: 'Al-Fateh', title: 'Al Fateh SC', file: 'File:Al Fateh SC Logo.svg' },
  { name: 'Al-Fayha', title: 'Al-Fayha Club', file: 'File:Al-Fayha FC.svg' },
  { name: 'Al-Hazem', title: 'Al-Hazem FC', file: 'File:Al-Hazem FC Logo.svg' },
  { name: 'Al-Khaleej', title: 'Al-Khaleej FC', file: 'File:Al-Khaleej FC Logo.svg' },
  { name: 'Al-Kholood', title: 'Al-Kholood Club', file: 'File:Al Kholood Club Logo.svg' },
  { name: 'Al-Qadsiah', title: 'Al Qadsiah FC', file: 'File:QAD LOGO.png' },
  { name: 'Al-Riyadh', title: 'Al-Riyadh SC', file: 'File:Al-Riyadh SC.svg' },
  { name: 'Al-Shabab', title: 'Al Shabab Club', file: 'File:Al Shabab FC (Riyadh).svg' },
  { name: 'Al-Taawoun', title: 'Al Taawoun FC', file: 'File:Al Taawoun FC Logo.svg' },
  { name: 'Alanyaspor', title: 'Alanyaspor', file: 'File:Alanyaspor logo.svg' },
  { name: 'Alavés', title: 'Deportivo Alavés', file: 'File:Deportivo Alaves logo (2020).svg' },
  { name: 'Amed', title: 'Amed S.F.K.', file: 'File:Amed S.F.K. logo.svg' },
  { name: 'Angers', title: 'Angers SCO', file: 'File:Angers Sporting Club de l\'Ouest logo.svg' },
  { name: 'Augsburg', title: 'FC Augsburg', file: 'File:FC Augsburg logo.svg' },
  { name: 'Auxerre', title: 'AJ Auxerre', file: 'File:AJAuxerreLogo.svg' },
  { name: 'Başakşehir', title: 'İstanbul Başakşehir F.K.', file: 'File:İstanbul Başakşehir logo.svg' },
  { name: 'Beşiktaş', title: 'Beşiktaş J.K.', file: 'File:BesiktasJK-Logo.svg' },
  { name: 'Borussia Mönchengladbach', title: 'Borussia Mönchengladbach', file: 'File:Borussia Mönchengladbach logo.svg' },
  { name: 'Brest', title: 'Stade Brestois 29', file: 'File:Stade Brestois 29 logo.svg' },
  { name: 'Cagliari', title: 'Cagliari Calcio', file: 'File:Cagliari Calcio 1920.svg' },
  { name: 'Cambuur', title: 'SC Cambuur', file: 'File:SC Cambuur logo.svg' },
  { name: 'Celta Vigo', title: 'RC Celta de Vigo', file: 'File:RC Celta de Vigo logo.svg' },
  { name: 'Coventry City', title: 'Coventry City F.C.', file: 'File:Coventry City FC crest.svg' },
  { name: 'Deportivo La Corogne', title: 'Deportivo de A Coruña', file: 'File:RC Deportivo A Coruña logo 2026.svg' },
  { name: 'Diriyah', title: 'Diriyah Club', file: 'File:Diriyah Club Logo.svg' },
  { name: 'Elche', title: 'Elche CF', file: 'File:Elche CF logo.svg' },
  { name: 'Elversberg', title: 'SV Elversberg', file: 'File:SV Elversberg Logo 2021.svg' },
  { name: 'Erzurumspor', title: 'Erzurumspor F.K.', file: 'File:Erzurumspor F.K. logo.svg' },
  { name: 'Espanyol', title: 'RCD Espanyol', file: 'File:RCD Espanyol crest.svg' },
  { name: 'Excelsior', title: 'Excelsior Rotterdam', file: 'File:Excelsior Rotterdam logo 2021.svg' },
  { name: 'Eyüpspor', title: 'Eyüpspor', file: 'File:Eyüpspor Logosu.png' },
  { name: 'Fortuna Sittard', title: 'Fortuna Sittard', file: 'File:Fortuna Sittard Logo.svg' },
  { name: 'Freiburg', title: 'SC Freiburg', file: 'File:SC Freiburg logo.svg' },
  { name: 'Frosinone', title: 'Frosinone Calcio', file: 'File:Frosinone Calcio logo.svg' },
  { name: 'Gaziantep', title: 'Gaziantep F.K.', file: 'File:Gazişehir Gaziantep logo.svg' },
  { name: 'Genoa', title: 'Genoa CFC', file: 'File:Genoa CFC crest.svg' },
  { name: 'Gençlerbirliği', title: 'Gençlerbirliği S.K.', file: 'File:Gençlerbirliği S.K. crest.svg' },
  { name: 'Getafe', title: 'Getafe CF', file: 'File:Getafe logo.svg' },
  { name: 'Go Ahead Eagles', title: 'Go Ahead Eagles', file: 'File:Go Ahead Eagles logo.svg' },
  { name: 'Groningen', title: 'FC Groningen', file: 'File:FC Groningen logo.svg' },
  { name: 'Göztepe', title: 'Göztepe S.K.', file: 'File:Göztepe S.K. logo.svg' },
  { name: 'Hamburg', title: 'Hamburger SV', file: 'File:HSV-Logo.svg' },
  { name: 'Heerenveen', title: 'SC Heerenveen', file: 'File:SC Heerenveen logo.svg' },
  { name: 'Hoffenheim', title: 'TSG 1899 Hoffenheim', file: 'File:Logo TSG Hoffenheim.svg' },
  { name: 'Hull City', title: 'Hull City A.F.C.', file: 'File:Hull City A.F.C. logo.svg' },
  { name: 'Ipswich Town', title: 'Ipswich Town F.C.', file: 'File:Ipswich Town.svg' },
  { name: 'Kasımpaşa', title: 'Kasımpaşa S.K.', file: 'File:Kasimpasa logo.svg' },
  { name: 'Kocaelispor', title: 'Kocaelispor', file: 'File:Kocaelispor logo.svg' },
  { name: 'Konyaspor', title: 'Konyaspor', file: 'File:Konyaspor logo.svg' },
  { name: 'Le Havre', title: 'Le Havre AC', file: 'File:Le Havre AC logo.svg' },
  { name: 'Le Mans', title: 'Le Mans FC', file: 'File:Le Mans FC logo.svg' },
  { name: 'Lecce', title: 'US Lecce', file: 'File:US Lecce crest.svg' },
  { name: 'Levante', title: 'Levante UD', file: 'File:Levante Unión Deportiva, S.A.D. logo.svg' },
  { name: 'Lorient', title: 'FC Lorient', file: 'File:FC Lorient logo.svg' },
  { name: 'Mainz 05', title: '1. FSV Mainz 05', file: 'File:1. FSV Mainz 05 logo.svg' },
  { name: 'Monza', title: 'AC Monza', file: 'File:AC Monza logo (2021).svg' },
  { name: 'Málaga', title: 'Málaga CF', file: 'File:Málaga CF.svg' },
  { name: 'NEC Nijmegen', title: 'NEC Nijmegen', file: 'File:NEC Nijmegen logo.svg' },
  { name: 'Neom', title: 'Neom SC', file: 'File:Neom SC logo.svg' },
  { name: 'Osasuna', title: 'CA Osasuna', file: 'File:CA Osasuna 2024 crest.svg' },
  { name: 'PEC Zwolle', title: 'PEC Zwolle', file: 'File:PEC Zwolle logo.svg' },
  { name: 'Paderborn', title: 'SC Paderborn 07', file: 'File:SC Paderborn 07 Logo new.svg' },
  { name: 'Paris FC', title: 'Paris FC', file: 'File:Paris Football Club logo (2024).svg' },
  { name: 'Parma', title: 'Parma Calcio 1913', file: 'File:Logo Parma Calcio 1913 (adozione 2016).svg' },
  { name: 'Racing Santander', title: 'Racing de Santander', file: 'File:Racing de Santander logo.svg' },
  { name: 'Rayo Vallecano', title: 'Rayo Vallecano', file: 'File:Rayo Vallecano logo.svg' },
  { name: 'Rizespor', title: 'Çaykur Rizespor', file: 'File:Çaykur Rizespor logo.svg' },
  { name: 'Samsunspor', title: 'Samsunspor', file: 'File:Samsunspor crest.svg' },
  { name: 'Sassuolo', title: 'US Sassuolo Calcio', file: 'File:US Sassuolo Calcio logo.svg' },
  { name: 'Schalke 04', title: 'FC Schalke 04', file: 'File:FC Schalke 04 Logo.svg' },
  { name: 'Sparta Rotterdam', title: 'Sparta Rotterdam', file: 'File:Sparta Rotterdam logo.svg' },
  { name: 'Strasbourg', title: 'RC Strasbourg Alsace', file: 'File:Racing Club de Strasbourg logo.svg' },
  { name: 'Telstar', title: 'SC Telstar', file: 'File:SC Telstar logo.svg' },
  { name: 'Toulouse', title: 'Toulouse FC', file: 'File:Toulouse FC 2018 logo.svg' },
  { name: 'Trabzonspor', title: 'Trabzonspor', file: 'File:Trabzonspor Amblem.svg' },
  { name: 'Troyes', title: 'ES Troyes AC', file: 'File:ESTAC Troyes Logo.svg' },
  { name: 'Twente', title: 'FC Twente', file: 'File:FC Twente.svg' },
  { name: 'Udinese', title: 'Udinese Calcio', file: 'File:Udinese Calcio logo.svg' },
  { name: 'Union Berlin', title: '1. FC Union Berlin', file: 'File:1. FC Union Berlin Logo.svg' },
  { name: 'Utrecht', title: 'FC Utrecht', file: 'File:Logo FC Utrecht.svg' },
  { name: 'Venezia', title: 'Venezia FC', file: 'File:Venezia FC crest.svg' },
  { name: 'Werder Bremen', title: 'SV Werder Bremen', file: 'File:SV-Werder-Bremen-Logo.svg' },
  { name: 'Willem II', title: 'Willem II Tilburg', file: 'File:Willem II logo.svg' },
  { name: 'Çorum', title: 'Çorum F.K.', file: 'File:Çorum F.K. crest.svg' },
];

// -------- helpers --------
function slugify(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function get(url, binary = false) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: { 'User-Agent': UA, 'Accept': binary ? '*/*' : 'application/json' },
      timeout: 20000,
    }, (res) => {
      // suivre les redirections (upload.wikimedia renvoie parfois 301/302)
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve(get(res.headers.location, binary));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error('HTTP ' + res.statusCode + ' for ' + url));
      }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve(binary ? Buffer.concat(chunks) : Buffer.concat(chunks).toString('utf8')));
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout ' + url)));
  });
}

const API = 'https://en.wikipedia.org/w/api.php?format=json&redirects=1&';
const norm = s => (s || '').toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/^file:/, '').replace(/[^a-z0-9]+/g, ' ').trim();
// mots qui DISQUALIFIENT un fichier (pas un écusson)
const BAD = ['stadium', 'kit', 'map', 'flag', 'locator', 'uefa', 'premier league', 'la liga',
  'bundesliga', 'serie a', 'ligue 1', 'champions league', 'commons', 'wikimedia', 'wikipedia',
  'edit icon', 'pog', 'pictogram', 'football pitch', 'soccer', 'question', 'padlock', 'ambox',
  'wiki letter', 'red x', 'green check', 'sound', 'speaker', 'star full', 'folder', 'nuvola',
  'magnify', 'increase', 'decrease', 'arrow', 'symbol', 'disambig', 'p football', 'p vip'];
const GOOD = ['crest', 'logo', 'badge', 'escudo', 'wappen', 'stemma', 'emblem'];

// Liste les fichiers d'une page, choisit le meilleur candidat "écusson", renvoie son URL.
// `forcedFile` (champ `file:` de CLUBS) court-circuite la détection.
async function resolveImage(title, clubName, forcedFile) {
  if (forcedFile) {
    const fj = JSON.parse(await get(API + 'action=query&prop=imageinfo&iiprop=url&titles=' + encodeURIComponent(forcedFile)));
    const fp = fj.query && fj.query.pages && Object.values(fj.query.pages)[0];
    const fi = fp && fp.imageinfo && fp.imageinfo[0];
    if (fi) return fi.url;
  }
  // mots distinctifs du club (>=4 lettres, hors génériques)
  const generic = new Set(['club', 'football', 'futbol', 'calcio', 'fussball', 'sport', 'sporting', 'real', 'olympique']);
  const words = norm(clubName).split(' ').filter(w => w.length >= 4 && !generic.has(w));

  const listJson = JSON.parse(await get(API + 'action=query&prop=images&imlimit=80&titles=' + encodeURIComponent(title)));
  const pages = listJson.query && listJson.query.pages;
  const page = pages && Object.values(pages)[0];
  const images = (page && page.images) || [];

  let best = null, bestScore = 0;
  for (const im of images) {
    const t = im.title; // "File:Arsenal FC.svg"
    if (!/\.(svg|png)$/i.test(t)) continue;     // écussons = svg/png
    const n = norm(t);
    if (BAD.some(b => n.includes(b))) continue;
    let score = /\.svg$/i.test(t) ? 2 : 1;
    if (GOOD.some(g => n.includes(g))) score += 4;
    if (words.some(w => n.includes(w))) score += 3;
    if (score > bestScore) { bestScore = score; best = t; }
  }

  let fileTitle = best;
  // fallback : image principale de la page (logos libres)
  if (!fileTitle) {
    const pj = JSON.parse(await get(API + 'action=query&prop=pageimages&piprop=name&titles=' + encodeURIComponent(title)));
    const p = pj.query && pj.query.pages && Object.values(pj.query.pages)[0];
    if (p && p.pageimage) fileTitle = 'File:' + p.pageimage;
  }
  if (!fileTitle) return null;

  // URL directe du fichier
  const infoJson = JSON.parse(await get(API + 'action=query&prop=imageinfo&iiprop=url&titles=' + encodeURIComponent(fileTitle)));
  const ip = infoJson.query && infoJson.query.pages && Object.values(infoJson.query.pages)[0];
  const info = ip && ip.imageinfo && ip.imageinfo[0];
  return info ? info.url : null;
}

async function main() {
  if (!DRY && !fs.existsSync(LOGOS_DIR)) fs.mkdirSync(LOGOS_DIR, { recursive: true });

  const map = {};
  let ok = 0, fail = 0;

  // Écussons déjà présents : on garde l'entrée sans repasser par le réseau
  global.window = {};
  if (fs.existsSync(MAP_PATH)) require(MAP_PATH);
  const known = global.window.CLUB_LOGOS || {};

  for (const club of CLUBS) {
    const had = known[club.name];
    if (had && !FORCE && fs.existsSync(path.join(ROOT, had))) {
      map[club.name] = had;
      for (const a of (club.aliases || [])) map[a] = had;
      ok++;
      continue;
    }
    try {
      const src = await resolveImage(club.title, club.name, club.file);
      if (!src) { console.log('✗ pas d\'image  ', club.name, '(' + club.title + ')'); fail++; await sleep(DELAY_MS); continue; }

      const ext = (src.split('.').pop().split('?')[0] || 'png').toLowerCase();
      const safeExt = ['svg', 'png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext) ? ext : 'png';
      const rel = 'assets/logos/' + slugify(club.name) + '.' + safeExt;

      if (DRY) {
        console.log('→', club.name.padEnd(20), src);
      } else {
        const existing = path.join(ROOT, rel);
        if (FORCE || !fs.existsSync(existing)) {
          const buf = await get(src, true);
          fs.writeFileSync(existing, buf);
        }
        console.log('✓', club.name.padEnd(20), rel);
      }

      map[club.name] = rel;
      for (const a of (club.aliases || [])) map[a] = rel;
      ok++;
    } catch (e) {
      console.log('✗ erreur     ', club.name, '—', e.message);
      fail++;
    }
    await sleep(DELAY_MS);
  }

  console.log(`\n${ok} OK · ${fail} échecs`);

  if (!DRY) {
    const lines = Object.keys(map).sort().map(k => '  ' + JSON.stringify(k) + ': ' + JSON.stringify(map[k]) + ',');
    const out = '// Drafter — écussons de clubs (généré par tools/scrape-logos.js)\n'
      + '// Ne pas éditer à la main : relance `node tools/scrape-logos.js`.\n'
      + 'window.CLUB_LOGOS = {\n' + lines.join('\n') + '\n};\n';
    fs.writeFileSync(MAP_PATH, out);
    console.log('Écrit', path.relative(ROOT, MAP_PATH), '(' + Object.keys(map).length + ' entrées)');
  }
}

main().catch(e => { console.error(e); process.exit(1); });
