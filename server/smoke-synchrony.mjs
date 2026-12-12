import assert from "node:assert/strict";
import worker from "../worker/index.js";
import { makeBioEntrez } from "./biopython.mjs";
import { synchronyTools } from "./synchrony-tools.mjs";

const { DOCX_TEXT_FN, DOCLING_TEXT_FN, CITATION_MATCH_FN } = synchronyTools(process.env, stderr => console.error(stderr));
const encode = new TextEncoder();
const fixture = "Synthetic LiteraSift conversion check";
async function checkPdf() {
  const pdf = await worker.buildPdf(fixture, "Generated on the VPS for a conversion check.", []);
  assert.ok((await DOCLING_TEXT_FN(Buffer.from(pdf))).includes(fixture));
  console.log("Docling PDF conversion passed");
}
if (process.argv.includes("--pdf-only")) {
  await checkPdf();
} else {
const docx = worker.zipFiles([
  ["[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'],
  ["_rels/.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'],
  ["word/document.xml", '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>' + fixture + "</w:t></w:r></w:p></w:body></w:document>"],
].map(([name, xml]) => ({ name, data: encode.encode(xml) })));
assert.equal(await DOCX_TEXT_FN(docx), fixture);
console.log("Mammoth DOCX conversion passed");

assert.deepEqual(await CITATION_MATCH_FN("Rash after treatment", { fixture: "Treatment after rash" }), [["fixture", 100]]);
console.log("RapidFuzz matching passed");

const entrez = await makeBioEntrez(process.env.BIOPYTHON_BIN);
const params = { db: "pubmed", tool: "LiteraSift" };
const search = JSON.parse(await entrez("esearch", { ...params, term: "vitamin C[Title]", retmax: 1, retmode: "json" }, 20_000));
const [id] = search.esearchresult.idlist;
assert.match(id, /^\d+$/);
const summary = JSON.parse(await entrez("esummary", { ...params, id, retmode: "json" }, 20_000));
assert.ok(summary.result[id].title);
const xml = await entrez("efetch", { ...params, id, retmode: "xml" }, 20_000);
assert.ok(xml.includes("<PubmedArticle>") && xml.includes(">" + id + "</PMID>"));
console.log("PubMed search, summary and XML fetch passed for PMID " + id);

await checkPdf();
}
