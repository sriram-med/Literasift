// Articles within a client's MAH countries (flag mah_filter): a client lists the countries where it holds marketing authorisations, and people can
// tick "Only MAH countries" on their lists. It is a view: nothing is excluded, reassigned or closed.
//
// An article is inside when any author's affiliation, or the patient, title or abstract, names one of the countries. It is outside only when
// affiliations were read and all point elsewhere; otherwise its country is not known, which is shown and never hidden silently.
export const CARICOM = ["Antigua and Barbuda", "Bahamas", "Barbados", "Belize", "Dominica", "Grenada", "Guyana", "Haiti", "Jamaica", "Montserrat", "Saint Kitts and Nevis", "Saint Lucia", "Saint Vincent and the Grenadines", "Suriname", "Trinidad and Tobago"];
// The owner's list for Laurus (uploaded search specification). It applies to a client with that name until a manager saves another list.
export const LAURUS_MAH = ["Ghana", "Ethiopia", "Malawi", "Uganda", "Zimbabwe", "Tanzania", "Congo", "Mozambique", "South Africa", "Kenya", "Philippines", "Zambia", "Nigeria", "Chile", "Myanmar", "Uzbekistan", "Israel", "Kazakhstan", "Kyrgyzstan", "Namibia", "Ivory Coast", "Peru", "Hong Kong", "Thailand", "Malaysia", "Colombia", "Ukraine", "Moldova", "Cambodia", ...CARICOM];
// Countries and spellings the app's own country table does not have. "Congo" covers both Congos, as the search specification does.
const EXTRA = [
  ["Malawi", ["malawian"]], ["Zimbabwe", ["zimbabwean"]], ["Congo", ["democratic republic of the congo", "democratic republic of congo", "republic of the congo", "republic of congo", "dr congo", "d.r. congo", "congo-brazzaville", "congo-kinshasa", "congolese"]],
  ["Mozambique", ["mozambican"]], ["Zambia", ["zambian"]], ["Myanmar", ["burma", "burmese"]], ["Uzbekistan", ["uzbek"]], ["Kazakhstan", ["kazakh"]], ["Kyrgyzstan", ["kyrgyz republic", "kyrgyz"]], ["Namibia", ["namibian"]],
  ["Burkina Faso", ["burkinabe"]], ["Cameroon", ["cameroun", "cameroonian"]],
  ["Ivory Coast", ["cote d'ivoire", "cote divoire", "cote d ivoire", "ivorian"]], ["Moldova", ["moldovan"]], ["Cambodia", ["cambodian"]], ["Antigua and Barbuda", ["antigua & barbuda", "antigua", "barbuda"]], ["Bahamas", ["bahamian"]], ["Barbados", ["barbadian"]], ["Belize", ["belizean"]],
  ["Dominica", []], ["Grenada", ["grenadian"]], ["Guyana", ["guyanese"]], ["Haiti", ["haitian"]], ["Jamaica", ["jamaican"]], ["Montserrat", []], ["Saint Kitts and Nevis", ["st kitts and nevis", "st. kitts and nevis", "saint kitts", "st kitts", "st. kitts", "nevis"]], ["Saint Lucia", ["st lucia", "st. lucia"]],
  ["Saint Vincent and the Grenadines", ["st vincent and the grenadines", "st. vincent and the grenadines", "saint vincent and grenadines", "grenadines"]], ["Suriname", ["surinamese"]], ["Trinidad and Tobago", ["trinidad & tobago", "trinidad", "tobago", "trinidadian"]],
  ["Hong Kong", ["hong kong sar", "hongkong"]], ["Tanzania", ["united republic of tanzania"]], ["Dominican Republic", []], ["Guinea", []], ["Papua New Guinea", []],
];
// Places and terms that contain a country's name and are not that country.
const NOT_A_COUNTRY = /\b(?:beth[ -]israel|congo[ -]red|jamaica (?:plain|hospital|bay|queens)|jamaica,? (?:ny|n\.y\.|new york)|new mexico|peru,? (?:il|in|ny|illinois|indiana|nebraska)|malaysian? airlines)\b/g;
const plain = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\u2018\u2019\u02bc`]/g, "'").toLowerCase();
const AFFILIATION_CUT = 300, AFFILIATIONS_MAX = 20;   // what the PubMed reader keeps of each affiliation, and how many

// table: the app's countries as [name, aliases, demonyms].
export function createMah(table) {
  const byWord = new Map(), canon = new Map(), demonym = new Set();
  const add = (word, name, isDemonym) => { const k = plain(word); byWord.set(k, name); if (isDemonym) demonym.add(k); };
  for (const [name, aliases, demonyms] of table) { canon.set(plain(name), name); add(name, name); for (const a of aliases) add(a, name); for (const d of demonyms) add(d, name, true); }
  for (const [name, words] of EXTRA) { canon.set(plain(name), name); add(name, name); for (const w of words) add(w, name, /(?:an|ese|ian|uzbek|kazakh|kyrgyz)$/.test(w)); }
  const rx = new RegExp("(?<![a-z0-9])(" + [...byWord.keys()].sort((a, b) => b.length - a.length).map(k => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")(?![a-z0-9])", "g");
  const named = (text, withDemonyms) => [...plain(text).replace(NOT_A_COUNTRY, " ").matchAll(rx)].filter(m => withDemonyms || !demonym.has(m[1])).map(m => byWord.get(m[1]));
  // The country of one affiliation is the last one it names ("Beth Israel, Boston, USA"), but Hong Kong stays Hong Kong when China follows.
  const ofAffiliation = text => { const l = named(text, false); return l.includes("Hong Kong") && l[l.length - 1] === "China" ? "Hong Kong" : l[l.length - 1] || ""; };

  function parse(value) {
    const words = (Array.isArray(value) ? value : String(value || "").split(/[\n,;]+/)).map(x => String(x).trim()).filter(Boolean), out = [], unknown = [];
    for (const w of words) { const k = plain(w).replace(/^all\s+/, "").replace(/\s+(?:members?|countries)$/, ""); if (k === "caricom") { out.push(...CARICOM); continue; } const c = canon.get(k) || (demonym.has(k) ? "" : byWord.get(k)); if (c) out.push(c); else unknown.push(w); }
    return { countries:[...new Set(out)], unknown };
  }
  // Everything the article names, once per article: independent of any client's list.
  function read(article) {
    const cut = [], places = [], raw = [...new Set([...(article.affiliations || []), article.affiliation, ...(article.authorDetails || []).flatMap(a => a.affiliations || [])].filter(Boolean))];
    for (const text of raw) { if (text.length >= AFFILIATION_CUT) cut.push(text); for (const part of text.split(/;/)) { const c = ofAffiliation(part); if (c) places.push(c); } }
    return { affiliations:[...new Set(places)], patient:article.patientCountry?.name || "", full:[article.textPlace?.p, article.textPlace?.s].filter(Boolean).flatMap(x => named(x.c, false).slice(0, 1)), title:[...new Set(named(article.title, true))], abstract:[...new Set(named(article.abstract, true))], incomplete:cut.length > 0 || (article.affiliations || []).length >= AFFILIATIONS_MAX };
  }
  const memo = new Map();
  function facts(article) {
    const sig = [(article.affiliations || []).length, (article.affiliation || "").length, (article.authorDetails || []).length, (article.title || "").length, (article.abstract || "").length, article.patientCountry?.name || "", article.textPlace?.key || ""].join("|"), hit = memo.get(article.id);
    if (hit && hit.sig === sig && hit.title === article.title) return hit.f;
    const f = read(article); if (memo.size > 60000) memo.clear(); memo.set(article.id, { sig, title:article.title, f }); return f;
  }
  // { s:"in"|"out"|"unknown", c:country, by:what named it }
  function check(article, countries) {
    if (!article) return { s:"unknown", c:"", by:"" };
    const f = facts(article), want = new Set(countries), pick = l => l.find(c => want.has(c));
    if (f.patient && want.has(f.patient)) return { s:"in", c:f.patient, by:"patient" };
    for (const [list, by] of [[f.affiliations, "author affiliation"], [f.title, "title"], [f.abstract, "abstract"], [f.full, "full text"]]) { const c = pick(list); if (c) return { s:"in", c, by }; }
    return f.affiliations.length && !f.incomplete ? { s:"out", c:f.affiliations[0], by:"author affiliation" } : { s:"unknown", c:"", by:"" };
  }
  // The names to look for in PubMed for a list of countries, other spellings included.
  const words = countries => [...new Set(countries.flatMap(c => [c, ...(EXTRA.find(x => x[0] === c)?.[1] || []).filter(w => !demonym.has(plain(w)) && w.length > 4)]))];
  return { parse, check, words };
}
// A product list (mah-list.js) comes first: its countries together. Then a saved country list, also an empty one (no restriction).
// Without either, a client called Laurus starts with the owner's list.
export const mahCountriesOf = client => client?.mahList?.rows ? [...new Set(client.mahList.rows.flatMap(r => r.countries))] : Array.isArray(client?.mahCountries) ? client.mahCountries : /\blaurus\b/i.test(client?.name || "") ? LAURUS_MAH : [];
