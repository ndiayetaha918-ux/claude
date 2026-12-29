#!/usr/bin/env node
/* Drafter — contrôle de cohérence de la base joueurs et de tout ce qui en dépend.
   Usage : node tools/test-guess.js   (sort en erreur au premier problème) */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
global.window = {};
require('../scripts/players.js');
require('../scripts/club-logos.js');
const { PLAYERS, CLUB_LOGOS, FORMATIONS } = global.window;
const main = fs.readFileSync(path.join(ROOT, 'scripts', 'main.js'), 'utf8');
const between = (a, b) => { const i = main.indexOf(a); if (i < 0) throw new Error('introuvable : ' + a); return main.slice(i, main.indexOf(b, i)); };

let fail = 0;
const check = (label, bad) => { if (bad.length) { fail++; console.log(`✗ ${label} (${bad.length}) : ${bad.slice(0, 12).join(' · ')}`); } else console.log('✓ ' + label); };
const count = (k) => PLAYERS.reduce((m, p) => (m[p[k]] = (m[p[k]] || 0) + 1, m), {});

// --- base ---
const EXPECTED = { 'Premier League': 20, 'La Liga': 20, 'Bundesliga': 18, 'Serie A': 20, 'Ligue 1': 18, 'Süper Lig': 18, 'Saudi Pro League': 18, 'Eredivisie': 18 };
check('nombre de clubs par championnat', Object.entries(EXPECTED).filter(([l, n]) => new Set(PLAYERS.filter(p => p.league === l).map(p => p.club)).size !== n).map(x => x[0]));
check('un club = un seul championnat', Object.keys(count('club')).filter(c => new Set(PLAYERS.filter(p => p.club === c).map(p => p.league)).size > 1));
for (const k of ['id', 'tmid']) check(k + ' uniques', Object.entries(count(k)).filter(x => x[1] > 1 && x[0] !== 'undefined').map(x => x[0]));
check('champs valides', PLAYERS.filter(p => !(p.value > 0) || !(p.age > 14 && p.age < 46) || !p.nat || !p.posMain.length).map(p => p.name));
const noGK = Object.keys(count('club')).filter(c => !PLAYERS.some(p => p.club === c && p.posMain[0] === 'GK'));
if (noGK.length) console.log('⚠ sans gardien coté dans la source : ' + noGK.join(', '));   // promus, pas une erreur du code
check('chaque club a un écusson présent sur le disque', Object.keys(count('club')).filter(c => !CLUB_LOGOS[c] || !fs.existsSync(path.join(ROOT, CLUB_LOGOS[c]))));

// L'image doit venir du logo de l'infobox (champ `file`), pas de la première image de l'article
const SCRAPER = fs.readFileSync(path.join(__dirname, 'scrape-logos.js'), 'utf8');
const official = new Set([...SCRAPER.matchAll(/\{ name: '((?:[^'\\]|\\.)*)'[^}]*?file: '/g)].map(m => m[1].replace(/\\'/g, "'")));
check('écussons issus de l\'infobox', [...new Set(PLAYERS.map(p => p.club))].filter(c => !official.has(c)));
check('écussons légers (< 130 Ko)', [...new Set(Object.values(window.CLUB_LOGOS))].filter(f => fs.statSync(path.join(__dirname, '..', f)).size > 130000));

// Valeurs publiées par la presse après la mise à jour Transfermarkt de décembre 2026
const REF = { 'Lamine Yamal': 250, 'Erling Haaland': 220, 'Michael Olise': 200, 'Jude Bellingham': 200, 'Khvicha Kvaratskhelia': 130, 'Antonio Nusa': 70, 'Jamal Musiala': 50, 'Rodrygo': 40, 'Joshua Kimmich': 30, 'Jonathan Tah': 22 };
check('valeurs de référence', Object.entries(REF).filter(([n, v]) => (PLAYERS.find(p => p.name === n) || {}).value !== v).map(x => x[0]));

// --- Guess The Team : on exécute le vrai code de main.js ---
const TOP5_LEAGUES = eval(between('const TOP5_LEAGUES = ', ';').slice('const TOP5_LEAGUES = '.length));
const guessPool = new Function('window', 'TOP5_LEAGUES', between('  const GUESS_NATIONS = {', '  let guessState') + '\nreturn guessPool;')(global.window, TOP5_LEAGUES);
const NATION_ISO = eval('({' + between('const NATION_ISO = {', '};').slice('const NATION_ISO = {'.length) + '})');
for (const v of ['club', 'nation']) {
  const pool = guessPool(v);
  console.log(`  ${v} : ${pool.length} équipes — ${pool.map(t => t.team).join(', ')}`);
  check(v + ' : assez d\'équipes', pool.length < 20 ? ['' + pool.length] : []);
  check(v + ' : 11 joueurs différents par équipe', pool.filter(t => new Set(t.slots.map(s => s.player.id)).size !== FORMATIONS[t.formation].slots.length).map(t => t.team));
  if (v === 'club') check('club : un drapeau par joueur', [...new Set(pool.flatMap(t => t.slots).map(s => s.player.nat).filter(n => !NATION_ISO[n]))]);
}
// --- Coupe du Monde ---
const WC = eval('[' + between('WC_NATIONS = new Set([', ']);').slice('WC_NATIONS = new Set(['.length) + ']');
check('48 sélections', new Set(WC).size === 48 ? [] : ['' + WC.length]);

console.log(fail ? `\n${fail} problème(s)` : '\n✓ base cohérente');
process.exit(fail ? 1 : 0);
