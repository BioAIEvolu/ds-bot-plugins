// City index and search for the Timezone Guard side app.
//
// Adapted from A/时差保安 (timezone-guard) by FineCat, MIT License.
// Copyright (c) 2026 FineCat. See ../../licenses/timezone-guard-MIT.txt.

import { CITIES, ZONE_NAMES } from './cities.js'
import { resolveZone } from './time.js'

/** Shown when the search box is empty. */
const POPULAR = [
  '洛杉矶', '纽约', '旧金山', '伦敦', '巴黎', '柏林', '东京', '首尔', '新加坡',
  '曼谷', '悉尼', '多伦多', '温哥华', '迪拜', '莫斯科', '上海', '北京', '香港',
  '台北', '奥克兰', '圣保罗',
]

/** Sentinel for "no match"; must stay distinct from every real score. */
const NO_MATCH = -1000

let INDEX = null

/**
 * Build every searchable entry once: curated cities, a Chinese name for each
 * remaining zone, country defaults, then a fallback for zones the tables miss.
 */
export function buildIndex() {
  const zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []
  const entries = []
  const usedZones = new Set()

  // 1) Curated cities. A zone this runtime rejects never enters the list, so
  //    picking it cannot break the panel.
  const usableCities = CITIES.map(c => ({ ...c, rawZone: c.zone, zone: resolveZone(c.zone) })).filter(c => c.zone)
  for (const c of usableCities) {
    usedZones.add(c.zone)
    // The raw IANA name is a token too, so a full zone name or alias still matches.
    const tokens = [c.zh, c.en, c.abbr, c.countryZh, c.countryEn, c.rawZone, ...(c.alias || '').split('|')]
      .filter(Boolean)
      .map(t => t.toLowerCase())
    entries.push({
      zone: c.zone,
      title: c.zh,
      en: c.en,
      countryZh: c.countryZh,
      subtitle: `${c.en} · ${c.countryZh}`,
      tokens,
      zoneText: c.zone.toLowerCase(),
      zoneDir: c.zone.split('/')[0].toLowerCase(),
      baseExact: 0,
      basePrefix: 0,
      city: c,
    })
  }

  // 2) A Chinese name for every other zone. Entries that share a zone with a
  //    curated city are kept unless the Chinese name repeats: Mumbai and Kolkata
  //    both use Asia/Calcutta and both names should be searchable.
  const extraCities = []
  const usedNames = new Set(usableCities.map(c => c.zh))
  for (const [rawZone, info] of Object.entries(ZONE_NAMES)) {
    const zone = resolveZone(rawZone)
    if (!zone) continue
    usedZones.add(zone)
    const zh = info[0]
    if (usedNames.has(zh)) continue
    usedNames.add(zh)
    const countryZh = info[1] || ''
    // Third item is optional: a modern English name, since some IANA tails are
    // old spellings (Katmandu, Kiev).
    const en = info[2] || zone.split('/').pop().replace(/_/g, ' ')
    extraCities.push({ zone, zh, en, countryZh })
    entries.push({
      zone,
      title: zh,
      en,
      countryZh,
      subtitle: `${en} · ${countryZh}`,
      tokens: [zh, en.toLowerCase(), countryZh.toLowerCase(), zone.toLowerCase()].filter(Boolean),
      zoneText: zone.toLowerCase(),
      zoneDir: zone.split('/')[0].toLowerCase(),
      baseExact: 2,
      basePrefix: 4,
      city: null,
    })
  }

  // 3) Country entries, only when most of that country's cities share one zone.
  //    Otherwise searching "美国" would list New York, Chicago, Los Angeles and
  //    mislead. The count must include step 2, or Russia looks single-zone.
  const byCountry = new Map()
  const addToCountry = (countryZh, item) => {
    if (!countryZh) return
    if (!byCountry.has(countryZh)) byCountry.set(countryZh, [])
    byCountry.get(countryZh).push(item)
  }
  for (const c of usableCities) addToCountry(c.countryZh, c)
  for (const c of extraCities) addToCountry(c.countryZh, c)

  for (const [countryZh, list] of byCountry) {
    const counts = new Map()
    for (const c of list) counts.set(c.zone, (counts.get(c.zone) || 0) + 1)
    let best = null
    for (const [zone, n] of counts) if (!best || n > best.n) best = { zone, n }
    if (!best || best.n / list.length < 0.6) continue
    const rep = list.find(c => c.zone === best.zone)
    const repEn = rep.en || ''
    entries.push({
      zone: best.zone,
      title: `${countryZh}（默认）`,
      en: repEn,
      countryZh,
      subtitle: `${rep.zh} · ${countryZh}`,
      tokens: [countryZh, repEn.toLowerCase(), best.zone.toLowerCase()].filter(Boolean),
      zoneText: best.zone.toLowerCase(),
      zoneDir: best.zone.split('/')[0].toLowerCase(),
      // An exact hit ranks above that country's cities; a prefix hit ranks below
      // them, so "荷兰" does not jump ahead of "纽约".
      baseExact: -2,
      basePrefix: 3,
      city: {
        zone: best.zone,
        zh: countryZh,
        en: repEn,
        abbr: '',
        countryZh,
        countryEn: '',
      },
    })
  }

  // 4) Zones this runtime knows and neither table lists: keep them, in English.
  for (const rawZone of zones) {
    const zone = resolveZone(rawZone)
    if (!zone || usedZones.has(zone)) continue
    usedZones.add(zone)
    const tail = zone.split('/').pop().replace(/_/g, ' ')
    entries.push({
      zone,
      title: tail,
      en: tail,
      countryZh: '',
      subtitle: zone,
      tokens: [tail.toLowerCase()],
      zoneText: zone.toLowerCase(),
      zoneDir: zone.split('/')[0].toLowerCase(),
      baseExact: 3,
      basePrefix: 6,
      city: null,
    })
  }

  return entries
}

function index() {
  if (INDEX === null) INDEX = buildIndex()
  return INDEX
}

/**
 * Fuzzy match, lower is better:
 *   0 title exact · 1 token exact · 2 title prefix · 3 token prefix
 *   4 zone exact · 5 zone directory · 6 zone contains · 7 anything contains
 * baseExact / basePrefix shift a whole entry type: curated city (0/0),
 * country default (-2/3), IANA fallback (3/6).
 */
export function scoreEntry(entry, query) {
  const title = entry.title.toLowerCase()
  if (title === query) return entry.baseExact
  for (const token of entry.tokens) {
    if (token === query) return entry.baseExact + 1
  }
  if (query.includes('/')) {
    if (entry.zoneText === query) return entry.basePrefix + 4
    if (entry.zoneText.startsWith(query)) return entry.basePrefix + 5
    if (entry.zoneText.includes(query)) return entry.basePrefix + 6
  }
  if (title.startsWith(query)) return entry.basePrefix + 2
  for (const token of entry.tokens) {
    if (token.startsWith(query)) return entry.basePrefix + 3
  }
  if (query.length >= 3 && entry.zoneDir === query) return entry.basePrefix + 5
  if (query.length >= 3 && entry.tokens.some(t => t.includes(query))) return entry.basePrefix + 7
  return NO_MATCH
}

/**
 * Candidates for a query, best first. A country name can hit dozens of cities
 * (the US has 40+), so the cap is wide enough not to cut the right one off.
 */
export function searchEntries(query, limit = 60) {
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) {
    const popular = new Set(POPULAR)
    return index().filter(e => popular.has(e.title)).slice(0, limit)
  }
  const scored = []
  for (const entry of index()) {
    const score = scoreEntry(entry, q)
    if (score > NO_MATCH) scored.push({ entry, score })
  }
  scored.sort((a, b) => a.score - b.score || a.entry.title.length - b.entry.title.length)
  return scored.slice(0, limit).map(s => s.entry)
}

/** The city record a picked entry stands for. */
export function entryToCity(entry) {
  const c = entry.city
  if (c) {
    return {
      zone: c.zone,
      title: c.zh,
      en: c.en,
      abbr: c.abbr || '',
      countryZh: c.countryZh,
      countryEn: c.countryEn || '',
    }
  }
  return {
    zone: entry.zone,
    title: entry.title,
    en: entry.en || entry.title,
    abbr: '',
    countryZh: entry.countryZh || '',
    countryEn: '',
  }
}
