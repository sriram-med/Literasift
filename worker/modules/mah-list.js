// A client's product-wise MAH list: which product and strength is listed for which country, read from the list the client keeps (a Markdown or CSV
// table) and saved in the private data, never in this repository.
//
// What it is: historical evidence. A row says that a source listed an approval, with the dates and serial numbers of that source. It never becomes
// "currently authorised", and a molecule, form or country missing from the list is "to check", never "not authorised". It only changes what the
// MAH tick shows; it excludes, closes and assigns nothing.
const plain = s => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim(), low = s => plain(s).toLowerCase(), uniq = a => [...new Set(a)];
const MAX_TEXT = 600000, MAX_ROWS = 5000;
const FORM = /\b(?:film[- ]coated|dispersible|chewable|extended[- ]release|oral|tablets?|capsules?|solution|suspension|injection|syrup|granules|usp|bp|ip|ph\.? ?eur)\b/g;
// Salts that do not change which molecule it is. Disoproxil and alafenamide stay: they are different medicines.
const SALT = /\b(?:fumarate|hemifumarate|sul(?:ph|f)ate|calcium|sodium|potassium|hydrochloride|hcl|maleate|mesylate|succinate|tartrate|citrate|phosphate|acetate)\b/g;
const SALT_IS_THE_DRUG = /^(?:calcium|sodium|potassium|phosphate|citrate|acetate)\b/;

// The ingredients of a product or of a watched molecule, in a fixed order: the same set means the same molecule or fixed-dose combination.
export function ingredientsOf(name) {
  return uniq(low(name).replace(/\([^)]*\)/g, " ").split(/\s*(?:,|\/|\+|&|;|\band\b|\bwith\b)\s*/).map(x => { const y = x.replace(FORM, " ").replace(/\s+/g, " ").trim(), z = SALT_IS_THE_DRUG.test(y) ? y : y.replace(SALT, " ").replace(/\s+/g, " ").trim(); return z || y; }).filter(Boolean)).sort();
}
const keyOf = list => list.join("+");
// "atorvastatin, atorvastatin calcium" and "abacavir, ABC" list names of one molecule; "abacavir, dolutegravir and lamivudine" lists three. Both readings are tried.
const readings = molecule => uniq([keyOf(ingredientsOf(molecule)), ...(/,/.test(molecule) ? [keyOf(ingredientsOf(String(molecule).split(",")[0]))] : [])]).filter(Boolean).map(k => k.split("+"));

const cellsOf = line => line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map(x => x.replace(/\\\|/g, "|").replace(/\*\*/g, "").trim());
function csvCells(line, sep) { const out = []; let cur = "", q = false; for (let i = 0; i < line.length; i++) { const c = line[i]; if (q) { if (c !== '"') cur += c; else if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else if (c === '"') q = true; else if (c === sep) { out.push(cur.trim()); cur = ""; } else cur += c; } out.push(cur.trim()); return out; }
const HEAD = { product:/^(?:product|molecule|drug|medicine)\b/, strength:/^(?:strength|dose)\b/, places:/^(?:countries|country|markets?|regions?|territor)/, approved:/^(?:date of approval|approval|approved)/, validity:/^(?:validity|valid|expiry|registration.*validity|renewal)/, serials:/^(?:source serial|serial|s\.? ?no|source)/ };
const headOf = cells => { const at = {}; cells.forEach((c, i) => { const t = low(c); for (const [k, re] of Object.entries(HEAD)) if (at[k] === undefined && re.test(t)) { at[k] = i; break; } }); return at; };

const MONTHS = "janfebmaraprmayjunjulaugsepoctnovdec";
// A date as written in the lists, day before month. "" when it is not a real calendar date. A month without a day ends on its last day.
export function dateIn(text) {
  const s = low(text), ok = (y, m, d) => { const v = y + "-" + String(m).padStart(2, "0") + "-" + String(d).padStart(2, "0"); return Number.isNaN(Date.parse(v)) || new Date(v).toISOString().slice(0, 10) !== v ? "" : v; };
  let m; if ((m = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/.exec(s))) return ok(m[1], +m[2], +m[3]);
  if ((m = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/.exec(s))) return ok(m[3], +m[2], +m[1]);
  const mon = x => MONTHS.indexOf(x.slice(0, 3)) / 3 + 1;
  if ((m = /\b(\d{1,2})[ -](jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[ -](\d{4})\b/.exec(s))) return ok(m[3], mon(m[2]), +m[1]);
  if ((m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[ -](\d{4})\b/.exec(s))) return new Date(Date.UTC(+m[2], mon(m[1]), 0)).toISOString().slice(0, 10);
  return "";
}
const noSerial = s => String(s || "").replace(/\((?:[^()]*\b[A-Z]:\s*\d+[^()]*)\)/g, "").trim(), NONE = /^(?:not stated|n\/?a|none|nil|-|–|—|)$/i;
// What a person must check on one row, the most important first. Nothing here says that an approval is or is not in force.
export function toVerify(row, today) {
  const out = [], given = String(row.approved || "").split(";").map(noSerial).filter(Boolean), dates = given.filter(x => !NONE.test(x)), v = String(row.validity || "").trim();
  if (dates.length !== given.length && dates.length || uniq(dates.map(x => dateIn(x) || x)).length > 1) out.push(["dates", "The sources give different approval dates"]);
  else if (!dates.length) out.push(["dates", "No approval date in the source"]);
  else if (!dateIn(dates[0])) out.push(["dates", "The approval date cannot be read"]);
  if (NONE.test(v)) out.push(["none", "No validity stated"]);
  else { const ends = [...v.split(";"), ...[...v.matchAll(/\(([^)]*)\)/g)].map(m => m[1])].map(dateIn).filter(Boolean).sort(), end = ends[ends.length - 1];
    // "Five years from 16.09.2019 (15.09.2024)" holds a start and an end; the later one is the end. A start alone is not an end.
    if (end && !(/\bfrom\b/i.test(v) && ends.length < 2)) { if (end < today) out.push(["passed", "The stated validity ended on " + end]); }
    else out.push(["unclear", "Validity as written: " + v.slice(0, 80)]); }
  return out.map(([kind, text]) => ({ kind, text }));
}

// mah: createMah(...) of mah.js, for the country names and for reading an article.
export function createMahList(mah) {
  const placeOf = name => { const p = mah.parse([name]); return p.unknown.length ? null : p.countries; };
  function parse(text) {
    const raw = String(text || "").replace(/^\uFEFF/, ""), errors = [], notes = [], detail = [], summary = [], unknown = new Set(); if (raw.length > MAX_TEXT) return { errors:["The file is too large for a list of products."], rows:[] };
    const lines = raw.split(/\r?\n/), piped = lines.some(l => /^\s*\|.*\|\s*$/.test(l)); let heading = "", at = null, lastProduct = "";
    const sep = piped ? "" : (lines.find(l => l.trim()) || "").includes("\t") ? "\t" : (lines.find(l => l.trim()) || "").includes(";") ? ";" : ",";
    for (const line of lines) {
      const h = /^#{1,6}\s+(.*\S)\s*$/.exec(line); if (h) { heading = h[1].replace(/\*\*/g, "").trim(); at = null; continue; }
      if (piped ? !/^\s*\|/.test(line) : !line.trim()) { if (piped) at = null; continue; }
      const cells = piped ? cellsOf(line) : csvCells(line, sep); if (cells.every(c => /^:?-{2,}:?$/.test(c))) continue;
      if (!at) { at = headOf(cells); if (at.places === undefined) at = { skip:true }; else lastProduct = ""; continue; } if (at.skip) continue;
      const get = k => at[k] === undefined ? "" : plain(cells[at[k]]), product = (at.product === undefined ? heading : get("product") || lastProduct), strength = get("strength") || "Not stated", places = get("places"); lastProduct = product;
      if (!product || !places) { errors.push("A row has no " + (product ? "country" : "product") + ": " + cells.join(" | ").slice(0, 120)); continue; }
      const whole = placeOf(places), list = whole ? [places] : places.split(/\s*[,;]\s*/).filter(Boolean), bare = at.approved === undefined && at.validity === undefined && at.serials === undefined;
      for (const place of list) { const countries = placeOf(place); if (!countries) { unknown.add(place); continue; } (bare ? summary : detail).push({ product, strength, place, countries, approved:get("approved"), validity:get("validity"), serials:get("serials") }); }
      if (detail.length + summary.length > MAX_ROWS) return { errors:["The list has more than " + MAX_ROWS.toLocaleString("en") + " rows."], rows:[] };
    }
    if (unknown.size) errors.push("Not a country I know: " + [...unknown].slice(0, 8).join(", "));
    const key = r => [low(r.product), low(r.strength), low(r.place)].join("|"), seen = new Map(), rows = [];
    for (const r of detail) { const o = seen.get(key(r)); if (o) { if (o.approved !== r.approved || o.validity !== r.validity) errors.push("Two different rows for " + [r.product, r.strength, r.place].join(", ")); continue; } seen.set(key(r), r); rows.push(r); }
    // A country overview without its evidence row, or the other way round, means the file contradicts itself: it is shown, and both are kept.
    const inSummary = new Set(summary.map(key)), missing = summary.filter(r => !seen.has(key(r))); for (const r of missing) if (!seen.has(key(r))) { seen.set(key(r), r); rows.push(r); }
    if (detail.length && missing.length) notes.push(missing.length + " in the overview without a detail row: " + missing.slice(0, 4).map(r => [r.product, r.strength, r.place].join(", ")).join("; "));
    if (summary.length) { const extra = detail.filter(r => !inSummary.has(key(r))); if (extra.length) notes.push(extra.length + " with a detail row but not in the overview: " + extra.slice(0, 4).map(r => [r.product, r.strength, r.place].join(", ")).join("; ")); }
    if (!rows.length && !errors.length) errors.push("No table with a country column was found.");
    const n = { products:uniq(rows.map(r => low(r.product))).length, strengths:uniq(rows.map(r => low(r.product) + "|" + low(r.strength))).length, records:rows.length };
    // The totals the file itself states, when it states them.
    const said = /(\d+)\s+product\S*(?:\s+names?)?\W+(\d+)\s+product-strength combinations?\W+(\d+)\s+(?:distinct\s+)?product-strength-market/i.exec(plain(raw).replace(/\*/g, ""));
    if (said && (+said[1] !== n.products || +said[2] !== n.strengths || +said[3] !== n.records)) notes.push("The file says " + said[1] + " products, " + said[2] + " strengths and " + said[3] + " records; I read " + n.products + ", " + n.strengths + " and " + n.records);
    return { errors:uniq(errors).slice(0, 10), notes, rows, ...n };
  }

  // One saved list, ready to look up. Kept per list version, so 10,000 articles read it once.
  const ready = new WeakMap();
  function index(list) {
    let x = ready.get(list); if (x) return x; const by = new Map();
    for (const r of list.rows) { const ing = ingredientsOf(r.product), k = keyOf(ing), g = by.get(k) || { ing, name:r.product, countries:new Set(), direct:new Set() }; for (const c of r.countries) { g.countries.add(c); if (r.countries.length === 1) g.direct.add(c); } by.set(k, g); }
    x = { by, all:uniq(list.rows.flatMap(r => r.countries)), scopes:new Map() }; ready.set(list, x); return x;
  }
  const countriesOf = list => index(list).all;
  // The products with exactly these ingredients, and those that contain them together with others. The two are never mixed.
  function scope(list, molecule) {
    const x = index(list); let s = x.scopes.get(molecule); if (s) return s; const want = readings(molecule), exact = want.map(w => x.by.get(keyOf(w))).find(Boolean) || null, w0 = exact ? exact.ing : want[want.length - 1];
    const wider = [...x.by.values()].filter(g => g !== exact && g.ing.length > w0.length && w0.every(i => g.ing.includes(i)));
    s = { exact, wider, countries:exact ? [...exact.countries] : [], widerCountries:uniq(wider.flatMap(g => [...g.countries])) }; x.scopes.set(molecule, s); return s;
  }
  const RANK = { in:0, unknown:1, out:2 };
  function one(article, list, molecule) {
    const s = scope(list, molecule); if (!s.exact && !s.wider.length) return { s:"unknown", c:"", by:"", why:molecule + " is not in the client's MAH list" };
    const r = s.exact ? mah.check(article, s.countries) : null;
    if (r?.s === "in") return s.exact.direct.has(r.c) ? r : { ...r, why:"Listed for CARICOM as a region. Check " + r.c + " itself" };
    const w = s.wider.length ? mah.check(article, s.widerCountries) : null; if (w?.s === "in") return { s:"unknown", c:w.c, by:w.by, why:w.c + ": listed only as " + s.wider.filter(g => g.countries.has(w.c)).map(g => g.name).slice(0, 2).join(" or ") };
    const e = list.earlier?.length ? mah.check(article, list.earlier) : null; if (e?.s === "in") return { s:"unknown", c:e.c, by:e.by, why:e.c + " was in the earlier country list and is not in the product list" };
    return r || w;
  }
  // { s, c, by, why }: "in" when any molecule of the article is listed for a country it names; "unknown" needs a person; "out" is a view, not a decision.
  function check(article, list, molecules) {
    if (!(molecules || []).length) return mah.check(article, countriesOf(list));
    return molecules.map(m => one(article, list, m)).sort((a, b) => RANK[a.s] - RANK[b.s])[0];
  }
  const rowKey = r => [low(r.product), low(r.strength), low(r.place)].join("|");
  // Every row with what is still to check; a row a person marked as checked says who and when instead.
  const review = (list, today) => list.rows.map(r => ({ key:rowKey(r), product:r.product, strength:r.strength, place:r.place, approved:r.approved, validity:r.validity, serials:r.serials, checked:(list.checked || {})[rowKey(r)] || null, verify:toVerify(r, today) }));
  // What saving would change, in words a manager can judge.
  function compare(parsed, before, molecules) {
    const now = uniq(parsed.rows.flatMap(r => r.countries)), list = { rows:parsed.rows }, listed = [...index(list).by.values()], covered = new Set(), notListed = [], onlyWider = [];
    for (const m of molecules) { const s = scope(list, m); if (s.exact) covered.add(s.exact); else (s.wider.length ? onlyWider : notListed).push(m); }
    return { countries:now, added:now.filter(c => !before.includes(c)), gone:before.filter(c => !now.includes(c)), notListed, onlyWider, notWatched:listed.filter(g => !covered.has(g)).map(g => g.name) };
  }
  return { parse, scope, check, countriesOf, review, compare, rowKey };
}
