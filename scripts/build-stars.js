import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'data');
const MAX_STARS_BYTES = 35 * 1024;
const MAG_LIMIT = 4.5;

const GREEK_TOKENS = {
  Alp: '\u03b1', Bet: '\u03b2', Gam: '\u03b3', Del: '\u03b4', Eps: '\u03b5',
  Zet: '\u03b6', Eta: '\u03b7', The: '\u03b8', Iot: '\u03b9', Kap: '\u03ba',
  Lam: '\u03bb', Mu: '\u03bc', Nu: '\u03bd', Xi: '\u03be', Omi: '\u03bf',
  Pi: '\u03c0', Rho: '\u03c1', Sig: '\u03c3', Tau: '\u03c4', Ups: '\u03c5',
  Phi: '\u03c6', Chi: '\u03c7', Psi: '\u03c8', Ome: '\u03c9',
};
const SUPERSCRIPT = { 1: '\u00b9', 2: '\u00b2', 3: '\u00b3' };

const CONSTELLATION_NAMES = {
  And: 'Andromeda', Ant: 'Antlia', Aps: 'Apus', Aqr: 'Aquarius', Aql: 'Aquila',
  Ara: 'Ara', Ari: 'Aries', Aur: 'Auriga', Boo: 'Bootes', Cae: 'Caelum',
  Cam: 'Camelopardalis', Cnc: 'Cancer', CVn: 'Canes Venatici', CMa: 'Canis Major',
  CMi: 'Canis Minor', Cap: 'Capricornus', Car: 'Carina', Cas: 'Cassiopeia',
  Cen: 'Centaurus', Cep: 'Cepheus', Cet: 'Cetus', Cha: 'Chamaeleon',
  Cir: 'Circinus', Col: 'Columba', Com: 'Coma Berenices', CrA: 'Corona Australis',
  CrB: 'Corona Borealis', Crv: 'Corvus', Crt: 'Crater', Cru: 'Crux',
  Cyg: 'Cygnus', Del: 'Delphinus', Dor: 'Dorado', Dra: 'Draco',
  Equ: 'Equuleus', Eri: 'Eridanus', For: 'Fornax', Gem: 'Gemini', Gru: 'Grus',
  Her: 'Hercules', Hor: 'Horologium', Hya: 'Hydra', Hyi: 'Hydrus', Ind: 'Indus',
  Lac: 'Lacerta', Leo: 'Leo', LMi: 'Leo Minor', Lep: 'Lepus', Lib: 'Libra',
  Lup: 'Lupus', Lyn: 'Lynx', Lyr: 'Lyra', Men: 'Mensa', Mic: 'Microscopium',
  Mon: 'Monoceros', Mus: 'Musca', Nor: 'Norma', Oct: 'Octans',
  Oph: 'Ophiuchus', Ori: 'Orion', Pav: 'Pavo', Peg: 'Pegasus', Per: 'Perseus',
  Phe: 'Phoenix', Pic: 'Pictor', Psc: 'Pisces', PsA: 'Piscis Austrinus',
  Pup: 'Puppis', Pyx: 'Pyxis', Ret: 'Reticulum', Sge: 'Sagitta',
  Sgr: 'Sagittarius', Sco: 'Scorpius', Scl: 'Sculptor', Sct: 'Scutum',
  Ser: 'Serpens', Sex: 'Sextans', Tau: 'Taurus', Tel: 'Telescopium',
  Tri: 'Triangulum', TrA: 'Triangulum Australe', Tuc: 'Tucana',
  UMa: 'Ursa Major', UMi: 'Ursa Minor', Vel: 'Vela', Vir: 'Virgo',
  Vol: 'Volans', Vul: 'Vulpecula',
};

const PROPER_NAMES = {
  'cma/alp': 'Sirius', 'cma/bet': 'Mirzam', 'cma/del': 'Wezen', 'cma/eps': 'Adhara', 'cma/eta': 'Aludra',
  'ori/alp': 'Betelgeuse', 'ori/bet': 'Rigel', 'ori/gam': 'Bellatrix', 'ori/del': 'Mintaka',
  'ori/eps': 'Alnilam', 'ori/zet': 'Alnitak', 'ori/kap': 'Saiph', 'ori/lam': 'Meissa',
  'tau/alp': 'Aldebaran', 'tau/bet': 'Elnath', 'tau/eta': 'Alcyone', 'tau/eps': 'Ain',
  'gem/alp': 'Castor', 'gem/bet': 'Pollux', 'gem/gam': 'Alhena', 'gem/mu': 'Tejat', 'gem/eps': 'Mebsuta',
  'cmi/alp': 'Procyon', 'cmi/bet': 'Gomeisa',
  'leo/alp': 'Regulus', 'leo/bet': 'Denebola', 'leo/gam': 'Algieba', 'leo/del': 'Zosma', 'leo/the': 'Chertan',
  'uma/alp': 'Dubhe', 'uma/bet': 'Merak', 'uma/gam': 'Phecda', 'uma/del': 'Megrez',
  'uma/eps': 'Alioth', 'uma/zet': 'Mizar', 'uma/eta': 'Alkaid',
  'umi/alp': 'Polaris', 'umi/bet': 'Kochab', 'umi/gam': 'Pherkad', 'umi/del': 'Yildun',
  'cas/alp': 'Schedar', 'cas/bet': 'Caph', 'cas/gam': 'Navi', 'cas/del': 'Ruchbah', 'cas/eps': 'Segin',
  'cep/alp': 'Alderamin', 'cep/bet': 'Alfirk', 'cep/gam': 'Errai',
  'dra/alp': 'Thuban', 'dra/bet': 'Rastaban', 'dra/gam': 'Eltanin', 'dra/del': 'Altais',
  'dra/eps': 'Tyl', 'dra/xi': 'Grumium',
  'cyg/alp': 'Deneb', 'cyg/bet': 'Albireo', 'cyg/gam': 'Sadr', 'cyg/eps': 'Aljanah',
  'lyr/alp': 'Vega', 'lyr/bet': 'Sheliak', 'lyr/gam': 'Sulafat',
  'aql/alp': 'Altair', 'aql/bet': 'Alshain', 'aql/gam': 'Tarazed', 'aql/zet': 'Okab',
  'aur/alp': 'Capella', 'aur/bet': 'Menkalinan', 'aur/the': 'Mahasim', 'aur/eps': 'Almaaz', 'aur/iot': 'Hassaleh',
  'per/alp': 'Mirfak', 'per/bet': 'Algol',
  'and/alp': 'Alpheratz', 'and/bet': 'Mirach', 'and/gam': 'Almach',
  'peg/alp': 'Markab', 'peg/bet': 'Scheat', 'peg/gam': 'Algenib', 'peg/eps': 'Enif',
  'peg/eta': 'Matar', 'peg/zet': 'Homam',
  'ari/alp': 'Hamal', 'ari/bet': 'Sheratan',
  'psc/alp': 'Alrescha', 'psc/eta': 'Alpherg',
  'cet/alp': 'Menkar', 'cet/bet': 'Diphda', 'cet/omi': 'Mira',
  'boo/alp': 'Arcturus', 'boo/eps': 'Izar', 'boo/gam': 'Seginus', 'boo/eta': 'Muphrid',
  'vir/alp': 'Spica', 'vir/bet': 'Zavijava', 'vir/gam': 'Porrima', 'vir/del': 'Auva', 'vir/eps': 'Vindemiatrix',
  'lib/alp': 'Zubenelgenubi', 'lib/bet': 'Zubeneschamali', 'lib/gam': 'Zubenelhakrabi',
  'sco/alp': 'Antares', 'sco/bet': 'Acrab', 'sco/del': 'Dschubba', 'sco/pi': 'Fang',
  'sco/sig': 'Alniyat', 'sco/the': 'Sargas', 'sco/lam': 'Shaula', 'sco/ups': 'Lesath',
  'sgr/gam': 'Alnasl', 'sgr/del': 'Kaus Media', 'sgr/eps': 'Kaus Australis',
  'sgr/lam': 'Kaus Borealis', 'sgr/sig': 'Nunki', 'sgr/zet': 'Ascella',
  'cap/alp': 'Algedi', 'cap/bet': 'Dabih', 'cap/del': 'Deneb Algedi', 'cap/gam': 'Nashira',
  'aqr/alp': 'Sadalmelik', 'aqr/bet': 'Sadalsuud', 'aqr/gam': 'Sadachbia', 'aqr/del': 'Skat',
  'oph/alp': 'Rasalhague', 'oph/bet': 'Cebalrai', 'oph/del': 'Yed Prior',
  'oph/eps': 'Yed Posterior', 'oph/eta': 'Sabik',
  'her/alp': 'Rasalgethi', 'her/bet': 'Kornephoros', 'her/del': 'Sarin',
  'crb/alp': 'Alphecca', 'crb/bet': 'Nusakan',
  'crv/alp': 'Alchiba', 'crv/bet': 'Kraz', 'crv/gam': 'Gienah', 'crv/del': 'Algorab', 'crv/eps': 'Minkar',
  'hya/alp': 'Alphard', 'hya/eps': 'Ashlesha',
  'ser/alp': 'Unukalhai',
  'cnc/alp': 'Acubens', 'cnc/bet': 'Tarf', 'cnc/del': 'Asellus Australis',
  'cvn/alp': 'Cor Caroli',
  'tri/alp': 'Mothallah',
  'lep/alp': 'Arneb',
  'car/alp': 'Canopus', 'car/bet': 'Miaplacidus', 'car/eps': 'Avior', 'car/iot': 'Aspidiske',
  'cen/alp': 'Rigil Kentaurus', 'cen/bet': 'Hadar', 'cen/gam': 'Muhlifain', 'cen/the': 'Menkent',
  'cru/alp': 'Acrux', 'cru/bet': 'Mimosa', 'cru/gam': 'Gacrux', 'cru/del': 'Imai',
  'vel/gam': 'Regor', 'vel/del': 'Alsephina', 'vel/lam': 'Suhail', 'vel/kap': 'Markeb',
  'pup/zet': 'Naos', 'pup/rho': 'Tureis',
  'psa/alp': 'Fomalhaut',
  'eri/alp': 'Achernar', 'eri/bet': 'Cursa', 'eri/the': 'Acamar',
  'gru/alp': 'Alnair', 'gru/bet': 'Tiaki',
  'tra/alp': 'Atria',
  'pav/alp': 'Peacock',
  'phe/alp': 'Ankaa',
};

const FIGURES = {
  Ori: [['alp', 'gam'], ['lam', 'alp'], ['lam', 'gam'], ['gam', 'del'], ['del', 'eps'], ['eps', 'zet'], ['zet', 'alp'], ['del', 'bet'], ['zet', 'kap'], ['bet', 'kap']],
  UMa: [['alp', 'bet'], ['bet', 'gam'], ['gam', 'del'], ['del', 'alp'], ['del', 'eps'], ['eps', 'zet'], ['zet', 'eta']],
  UMi: [['alp', 'del'], ['del', 'eps'], ['eps', 'zet'], ['zet', 'bet'], ['bet', 'gam'], ['gam', 'zet']],
  Cas: [['bet', 'alp'], ['alp', 'gam'], ['gam', 'del'], ['del', 'eps']],
  Cep: [['gam', 'bet'], ['bet', 'alp'], ['alp', 'eta'], ['eta', 'zet'], ['zet', 'del'], ['del', 'iot'], ['iot', 'gam']],
  Dra: [['gam', 'bet'], ['bet', 'xi'], ['xi', 'gam'], ['xi', 'del'], ['del', 'eps'], ['eps', 'chi'], ['chi', 'lam'], ['lam', 'kap'], ['kap', 'alp'], ['alp', 'the'], ['the', 'eta']],
  Boo: [['alp', 'eps'], ['eps', 'del'], ['del', 'bet'], ['bet', 'gam'], ['gam', 'rho'], ['rho', 'alp']],
  Her: [['eps', 'zet'], ['zet', 'eta'], ['eta', 'pi'], ['pi', 'eps'], ['zet', 'bet'], ['pi', 'del'], ['del', 'alp']],
  Lyr: [['alp', 'zet'], ['zet', 'gam'], ['gam', 'bet'], ['bet', 'del'], ['del', 'zet']],
  Cyg: [['alp', 'gam'], ['gam', 'bet'], ['eps', 'gam'], ['gam', 'zet']],
  Aql: [['gam', 'alp'], ['alp', 'bet'], ['alp', 'zet'], ['zet', 'the'], ['the', 'lam']],
  Sgr: [['gam', 'del'], ['del', 'eps'], ['eps', 'zet'], ['zet', 'tau'], ['tau', 'sig'], ['sig', 'lam'], ['lam', 'del']],
  Sco: [['bet', 'del'], ['del', 'pi'], ['del', 'sig'], ['sig', 'alp'], ['alp', 'tau'], ['tau', 'eps'], ['eps', 'mu'], ['mu', 'zet'], ['zet', 'eta'], ['eta', 'the'], ['the', 'iot'], ['iot', 'kap'], ['kap', 'lam'], ['lam', 'ups']],
  Lib: [['alp', 'bet'], ['bet', 'gam'], ['gam', 'alp']],
  Cap: [['alp', 'bet'], ['bet', 'psi'], ['psi', 'del'], ['del', 'gam'], ['gam', 'alp']],
  Aqr: [['alp', 'bet'], ['alp', 'gam'], ['gam', 'zet'], ['zet', 'eta'], ['eta', 'lam'], ['lam', 'del']],
  Psc: [['gam', 'the'], ['the', 'ome'], ['ome', 'iot'], ['iot', 'lam'], ['lam', 'gam'], ['ome', 'del'], ['del', 'eps'], ['eps', 'omi'], ['omi', 'alp'], ['alp', 'eta']],
  Peg: [['alp', 'bet'], ['bet', 'And/alp'], ['And/alp', 'gam'], ['gam', 'alp'], ['alp', 'zet'], ['zet', 'the'], ['the', 'eps'], ['zet', 'eta']],
  And: [['alp', 'del'], ['del', 'bet'], ['bet', 'gam']],
  Per: [['gam', 'alp'], ['alp', 'del'], ['del', 'eps'], ['eps', 'zet'], ['del', 'bet']],
  Aur: [['alp', 'bet'], ['bet', 'the'], ['the', 'iot'], ['iot', 'eps'], ['eps', 'alp']],
  Ari: [['alp', 'bet']],
  Gem: [['alp', 'eps'], ['eps', 'mu'], ['bet', 'xi'], ['xi', 'del'], ['del', 'gam'], ['del', 'zet']],
  Cnc: [['del', 'bet'], ['del', 'alp']],
  Leo: [['alp', 'eta'], ['eta', 'gam'], ['gam', 'zet'], ['zet', 'mu'], ['mu', 'eps'], ['gam', 'del'], ['del', 'bet'], ['bet', 'the'], ['the', 'alp']],
  Vir: [['bet', 'eta'], ['eta', 'gam'], ['gam', 'zet'], ['zet', 'del'], ['del', 'eps'], ['gam', 'alp']],
  Crv: [['eps', 'gam'], ['gam', 'del'], ['del', 'bet'], ['bet', 'alp'], ['alp', 'eps']],
  CrB: [['the', 'bet'], ['bet', 'alp'], ['alp', 'gam'], ['gam', 'eps']],
  Oph: [['alp', 'bet'], ['bet', 'del'], ['del', 'eps'], ['eps', 'zet'], ['zet', 'eta'], ['eta', 'kap'], ['kap', 'alp']],
  Hya: [['eta', 'del'], ['del', 'eps'], ['eps', 'zet'], ['zet', 'eta'], ['zet', 'alp'], ['alp', 'gam'], ['gam', 'pi']],
  CMa: [['bet', 'alp'], ['alp', 'del'], ['del', 'eta'], ['del', 'eps'], ['eps', 'alp']],
  CMi: [['alp', 'bet']],
  Tau: [['gam', 'del'], ['del', 'eps'], ['eps', 'bet'], ['gam', 'the'], ['the', 'alp'], ['alp', 'zet']],
  Cen: [['alp', 'bet'], ['bet', 'eps'], ['eps', 'the'], ['the', 'gam'], ['gam', 'alp']],
  Cru: [['alp', 'gam'], ['bet', 'del']],
  Car: [['alp', 'ups'], ['ups', 'iot'], ['iot', 'eps'], ['eps', 'bet']],
  Vel: [['gam', 'del'], ['del', 'kap'], ['kap', 'lam'], ['lam', 'gam']],
  Pup: [['zet', 'pi'], ['pi', 'rho'], ['rho', 'zet']],
  Gru: [['gam', 'del'], ['del', 'alp'], ['alp', 'bet'], ['bet', 'eps']],
  TrA: [['alp', 'bet'], ['bet', 'gam'], ['gam', 'alp']],
  Eri: [['bet', 'gam'], ['gam', 'del'], ['del', 'eps'], ['eps', 'the'], ['the', 'eta'], ['eta', 'alp']],
  Phe: [['alp', 'gam'], ['gam', 'bet'], ['bet', 'del'], ['del', 'alp']],
  Pav: [['del', 'alp'], ['alp', 'bet']],
  Del: [['alp', 'bet'], ['bet', 'gam'], ['gam', 'del'], ['del', 'alp']],
};

const REFERENCE_STARS = [
  { name: 'Polaris', ra: 37.9546, dec: 89.2641, mag: 2.02 },
  { name: 'Sirius', ra: 101.2874, dec: -16.7161, mag: -1.46 },
  { name: 'Vega', ra: 279.2347, dec: 38.7837, mag: 0.03 },
  { name: 'Betelgeuse', ra: 88.7929, dec: 7.4072, mag: 0.5 },
  { name: 'Rigel', ra: 78.6344, dec: -8.2016, mag: 0.12 },
  { name: 'Arcturus', ra: 213.9153, dec: 19.1825, mag: -0.04 },
];

function parseBayer(rawName) {
  const norm = rawName.trim().replace(/^\d+/, '').replace(/\s+/g, '');
  if (!norm) return null;
  const tokens = Object.keys(GREEK_TOKENS).sort((a, b) => b.length - a.length);
  for (const token of tokens) {
    if (!norm.startsWith(token)) continue;
    const m = norm.slice(token.length).match(/^(\d)?([A-Za-z]{2,3})$/);
    if (m && CONSTELLATION_NAMES[m[2]]) {
      return { token, component: m[1] || '', abbr: m[2] };
    }
  }
  return null;
}

function round2(v) {
  return Math.round(v * 100) / 100;
}

function parseCatalog(text) {
  const stars = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (line.length < 107) throw new Error(`Short catalog line at HR ${line.slice(0, 4).trim()}`);
    const hr = parseInt(line.slice(0, 4), 10);
    const vmag = parseFloat(line.slice(102, 107));
    const raStr = line.slice(75, 83);
    const decSign = line.slice(83, 84);
    const decStr = line.slice(84, 90);
    if (!Number.isInteger(hr) || !Number.isFinite(vmag) || !raStr.trim() || !decStr.trim()) continue;
    stars.push({
      hr,
      rawName: line.slice(4, 14),
      name: '',
      vmag,
      ra: round2(
        parseInt(raStr.slice(0, 2), 10) * 15
        + parseInt(raStr.slice(2, 4), 10) * 0.25
        + parseFloat(raStr.slice(4, 8)) * (15 / 3600),
      ),
      dec: round2(
        (decSign === '-' ? -1 : 1)
        * (parseInt(decStr.slice(0, 2), 10)
          + parseInt(decStr.slice(2, 4), 10) / 60
          + parseInt(decStr.slice(4, 6), 10) / 3600),
      ),
    });
  }
  return stars;
}

function buildStarRows(catalog) {
  const byId = new Map();
  for (const star of catalog) {
    if (star.vmag > MAG_LIMIT) continue;
    if (byId.has(star.hr)) throw new Error(`Duplicate HR number ${star.hr}`);
    byId.set(star.hr, star);
    const bayer = parseBayer(star.rawName);
    if (!bayer) continue;
    star.bayerKey = `${bayer.abbr.toLowerCase()}/${bayer.token.toLowerCase()}`;
    star.bayer = GREEK_TOKENS[bayer.token]
      + (bayer.component ? (SUPERSCRIPT[bayer.component] || bayer.component) : '')
      + ' ' + bayer.abbr;
  }
  for (const [key, properName] of Object.entries(PROPER_NAMES)) {
    let match = null;
    for (const star of byId.values()) {
      if (star.bayerKey !== key) continue;
      if (!match || star.vmag < match.vmag) match = star;
    }
    if (!match) throw new Error(`Proper name "${properName}" keyed "${key}" matches no star at Vmag <= ${MAG_LIMIT}`);
    match.name = properName;
  }
  const rows = [...byId.values()]
    .sort((a, b) => a.vmag - b.vmag || a.hr - b.hr)
    .map((s) => [s.hr, s.name, s.bayer || '', s.ra, s.dec, s.vmag]);
  return { rows, byId };
}

function buildConstellations(byId) {
  const brightest = new Map();
  for (const star of byId.values()) {
    if (!star.bayerKey) continue;
    const prev = brightest.get(star.bayerKey);
    if (!prev || star.vmag < prev.vmag) brightest.set(star.bayerKey, star);
  }
  const out = {};
  const problems = [];
  for (const [abbr, pairs] of Object.entries(FIGURES)) {
    const lines = [];
    for (const [a, b] of pairs) {
      const keyA = a.includes('/') ? a.toLowerCase() : `${abbr}/${a}`.toLowerCase();
      const keyB = b.includes('/') ? b.toLowerCase() : `${abbr}/${b}`.toLowerCase();
      const starA = brightest.get(keyA);
      const starB = brightest.get(keyB);
      if (!starA || !starB) {
        problems.push(`${abbr}: unresolved endpoint ${!starA ? keyA : keyB}`);
        continue;
      }
      lines.push([starA.hr, starB.hr]);
    }
    out[abbr] = { name: CONSTELLATION_NAMES[abbr], lines };
  }
  if (problems.length) throw new Error(`Unresolved constellation endpoints:\n${problems.join('\n')}`);
  return out;
}

function validate(rows, constellations) {
  const errors = [];
  if (rows.length < 800 || rows.length > 1000) errors.push(`Star count ${rows.length} outside expected 800-1000 band`);
  const ids = new Set();
  for (const [id, name, bayer, ra, dec, mag] of rows) {
    if (!Number.isInteger(id) || id < 1 || id > 9110) errors.push(`Bad id ${id}`);
    if (ids.has(id)) errors.push(`Duplicate id ${id}`);
    ids.add(id);
    if (typeof name !== 'string' || typeof bayer !== 'string') errors.push(`Non-string name/bayer for id ${id}`);
    if (!(ra >= 0 && ra < 360)) errors.push(`RA out of range for id ${id}: ${ra}`);
    if (!(dec >= -90 && dec <= 90)) errors.push(`Dec out of range for id ${id}: ${dec}`);
    if (!(typeof mag === 'number' && mag <= MAG_LIMIT)) errors.push(`Mag outside filter for id ${id}: ${mag}`);
  }
  for (const ref of REFERENCE_STARS) {
    const match = rows.filter((r) => r[1] === ref.name);
    if (match.length !== 1) {
      errors.push(`Reference star "${ref.name}" found ${match.length} times`);
      continue;
    }
    const [, , , ra, dec, mag] = match[0];
    if (Math.abs(ra - ref.ra) > 0.03 || Math.abs(dec - ref.dec) > 0.03 || Math.abs(mag - ref.mag) > 0.06) {
      errors.push(`Reference star "${ref.name}" mismatch: got ra=${ra} dec=${dec} mag=${mag}`);
    }
  }
  const knownIds = new Set(rows.map((r) => r[0]));
  for (const [abbr, fig] of Object.entries(constellations)) {
    if (!CONSTELLATION_NAMES[abbr]) errors.push(`Unknown constellation abbreviation ${abbr}`);
    if (!Array.isArray(fig.lines) || fig.lines.length < 1) errors.push(`${abbr} has no line segments`);
    for (const [a, b] of fig.lines) {
      if (!knownIds.has(a) || !knownIds.has(b)) errors.push(`${abbr} line endpoint missing from catalog: ${a},${b}`);
    }
  }
  if (errors.length) throw new Error(`Validation failed:\n${errors.join('\n')}`);
}

function main() {
  const sourceArg = process.argv[2];
  if (!sourceArg) {
    console.error('Usage: node scripts/build-stars.js <path-to-bsc5-ascii-catalog>');
    console.error('Source: Yale Bright Star Catalogue, 5th Rev. Ed. (Hoffleit & Warren 1991), CDS V/50 file "catalog"');
    process.exit(1);
  }
  const sourcePath = path.resolve(sourceArg);
  const catalog = parseCatalog(fs.readFileSync(sourcePath, 'latin1'));
  const { rows, byId } = buildStarRows(catalog);
  const constellations = buildConstellations(byId);
  validate(rows, constellations);

  const starsJson = {
    equinox: 'J2000',
    source: 'Yale BSC5 (Hoffleit & Warren 1991, CDS V/50)',
    filter: `Vmag<=${MAG_LIMIT}`,
    fields: ['id', 'name', 'bayer', 'ra', 'dec', 'mag'],
    stars: rows,
  };
  const starsText = JSON.stringify(starsJson);
  const constellationsText = JSON.stringify(constellations);
  const starsBytes = Buffer.byteLength(starsText);
  if (starsBytes >= MAX_STARS_BYTES) {
    throw new Error(`stars.json would be ${starsBytes} bytes, exceeds limit ${MAX_STARS_BYTES}`);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'stars.json'), starsText);
  fs.writeFileSync(path.join(OUT_DIR, 'constellations.json'), constellationsText);

  const segmentCount = Object.values(constellations).reduce((sum, c) => sum + c.lines.length, 0);
  console.log(`stars.json: ${rows.length} stars, ${(starsBytes / 1024).toFixed(1)} KiB`);
  console.log(`constellations.json: ${Object.keys(constellations).length} constellations, ${segmentCount} segments, ${(Buffer.byteLength(constellationsText) / 1024).toFixed(1)} KiB`);
}

main();
