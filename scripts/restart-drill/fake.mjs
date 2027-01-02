// Part of scripts/restart-drill (see run.sh).
// Preload for the real server: PubMed answered by a slow fake (150 ms per request), every other outside host refused at once.
const N = Number(process.env.FAKE_MOLS || 20), PER = Number(process.env.FAKE_PER || 40), DELAY = Number(process.env.FAKE_DELAY || 150);
const recs = []; for (let m = 0; m < N; m++) for (let i = 0; i < PER; i++) recs.push({ pmid:String(31000000 + m * 1000 + i), drug:"drugname" + String(m).padStart(2, "0"), date:"2026-12-" + String(21 + (i % 7)).padStart(2, "0") });
const real = globalThis.fetch, wait = ms => new Promise(r => setTimeout(r, ms));
const xml = r => `<PubmedArticle><MedlineCitation Status="MEDLINE" Owner="NLM"><PMID Version="1">${r.pmid}</PMID><Article PubModel="Print"><Journal><Title>J Test</Title></Journal><ArticleTitle>Case ${r.pmid} with ${r.drug}</ArticleTitle><Abstract><AbstractText>A case.</AbstractText></Abstract><AuthorList><Author><LastName>Smith</LastName><Initials>A</Initials></Author></AuthorList><PublicationTypeList><PublicationType>Case Reports</PublicationType></PublicationTypeList></Article></MedlineCitation><PubmedData><History><PubMedPubDate PubStatus="entrez"><Year>${r.date.slice(0,4)}</Year><Month>${r.date.slice(5,7)}</Month><Day>${r.date.slice(8,10)}</Day></PubMedPubDate></History><ArticleIdList><ArticleId IdType="pubmed">${r.pmid}</ArticleId></ArticleIdList></PubmedData></PubmedArticle>`;
globalThis.fetch = async (url, init) => {
  const u = new URL(String(url?.url || url));
  if (u.hostname === "127.0.0.1" || u.hostname === "localhost") return real(url, init);
  if (u.hostname !== "eutils.ncbi.nlm.nih.gov") throw new TypeError("fetch failed (offline test)");
  if (init?.method === "POST" && typeof init.body === "string") for (const [k, v] of new URLSearchParams(init.body)) u.searchParams.set(k, v);
  await wait(DELAY);
  const op = u.pathname.split("/").pop(), term = u.searchParams.get("term") || "";
  if (op === "esearch.fcgi") {
    const m = /(\d{4}\/\d{2}\/\d{2})\[(\w+)\]:(\d{4}\/\d{2}\/\d{2})\[\w+\]/.exec(term), from = m ? m[1].replaceAll("/", "-") : "0000", to = m ? m[3].replaceAll("/", "-") : "9999";
    const listed = [...term.matchAll(/(?<![\d:])(\d+)\[uid\]/g)].map(x => x[1]), only = listed.length ? new Set(listed) : null, uid = /(\d+):(\d+)\[uid\]/.exec(term);
    const ids = recs.filter(r => r.date >= from && r.date <= to && (!only || only.has(r.pmid)) && (only || term.includes(r.drug)) && (!uid || (+r.pmid >= +uid[1] && +r.pmid <= +uid[2]))).map(r => r.pmid);
    const retmax = Number(u.searchParams.get("retmax") ?? 20);
    return new Response(JSON.stringify({ esearchresult:{ count:String(ids.length), retmax:String(Math.min(retmax, ids.length)), idlist:ids.slice(0, retmax), querytranslation:term } }), { status:200, headers:{ "content-type":"application/json" } });
  }
  const want = (u.searchParams.get("id") || "").split(",").filter(Boolean);
  if (op === "esummary.fcgi") { const result = { uids:want }; for (const id of want) { const r = recs.find(x => x.pmid === id); if (r) result[id] = { uid:id, title:"Case " + id + " with " + r.drug, fulljournalname:"J Test", source:"J Test", pubdate:r.date.replaceAll("-", " "), sortpubdate:r.date.replaceAll("-", "/") + " 00:00", history:[{ pubstatus:"entrez", date:r.date.replaceAll("-", "/") + " 00:00" }], articleids:[{ idtype:"pubmed", value:id }] }; } return new Response(JSON.stringify({ result }), { status:200 }); }
  if (op === "efetch.fcgi") return new Response('<?xml version="1.0"?><PubmedArticleSet>' + want.map(id => recs.find(x => x.pmid === id)).filter(Boolean).map(xml).join("") + "</PubmedArticleSet>", { status:200 });
  return new Response("", { status:404 });
};
