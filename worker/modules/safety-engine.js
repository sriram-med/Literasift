// The local safety engine (flag local_engine). Reads a title and abstract and says, with the sentence each finding came from:
//   - drug-event pairs, and what the authors say about each (attributed, probable, possible, only after the drug, another cause, denied)
//   - lack of effect, and which drug it is about
//   - off-label use as stated by the authors
//   - patients: people described one by one, and single patients or small groups inside studies
//   - the kind of article, including post-marketing studies and databases, and other special situations
//
// It is a set of language rules, not a trained model: the same text always gives the same answer, nothing leaves the server and no AI tokens are
// used. Every finding is a proposal for a person to confirm. It changes no decision, case or assignment.
export const ENGINE_VERSION = 1;
export const ATTRIBUTION = {
  attributed:"Authors attribute it to the drug", probable:"Authors: probably the drug", possible:"Authors: possibly the drug", associated:"Reported as associated with the drug",
  temporal:"Happened on or after the drug; no cause stated", other_cause:"Authors point to another cause", denied:"Authors say it is not the drug", mentioned:"Drug and event named together",
};
const RANK = { denied:8, other_cause:7, attributed:6, probable:5, possible:4, associated:3, temporal:2, mentioned:1 };
const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), low = s => String(s || "").toLowerCase(), cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const NUM = { one:1, a:1, single:1, two:2, three:3, four:4, five:5, six:6, seven:7, eight:8, nine:9, ten:10, eleven:11, twelve:12 };
const N = "(\\d{1,5}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|a single)";
const toN = w => { const k = low(w).replace(/^a single$/, "single"); return NUM[k] ?? Number(k); };

// ---- words that are not drugs or not events, though they look like it
const NOT_DRUG = /^(?:drug|medication|treatment|therapy|chemotherapy|immunotherapy|alcohol|exercise|stress|radiation|radiotherapy|contrast|virus|viral|bacterial|infection|disease|tumou?r|cancer|age|pregnancy|diet|noise|trauma|heat|cold|sleep|self|laser|pressure|injury|obesity|diabetes|hypoxia|ischa?emia|reperfusion|inflammation|vaccine|vaccination|surgery|catheter|device|ventilator|hospital|health|healthcare|community|work|hiv|aids|human|immune|cell|gene|protein|receptor|dose|time|treatment-related|toxin|venom|smoking|tobacco|covid-?\d*|sars-?cov-?\d*|statistically|significantly|closely|strongly|commonly|previously|recently|newly|well|not|and|the|also|be|is|was|were|are|being|been|to)$/i;
// Ends of drug names in use (INN stems), for medicines no list here names.
const STEM = /^[a-z]{3,}(?:mab|tinib|ciclib|parib|rafenib|metinib|degib|zomib|vir|vudine|tabine|citabine|navir|tegravir|cillin|mycin|micin|floxacin|oxacin|cycline|azole|conazole|bactam|penem|cef\w*|virenz|virine|quine|quin|pril|prilat|sartan|olol|alol|dipine|statin|fibrate|gliptin|gliflozin|glutide|glitazone|formin|parin|xaban|gatran|grel|platin|taxel|rubicin|poside|tecan|bicin|limus|imus|oxetine|traline|pramine|triptyline|azepam|zolam|zepine|triptan|setron|prazole|tidine|coxib|profen|fenac|caine|curium|curonium|barbital|toin|racetam|gabalin|peridone|piprazole|apine|azine|peridol|dronate|steride|terol|tropium|lukast|sone|solone|nidazole|bendazole|pyrine|thiazide|semide|actone|dopa|giline|stigmine|thiouracil|imazole|trexate|trexed|leukin|feron|ept|kinra|poetin|grastim|tinidine|mustine|sulfan|fosfamide|bucin|zolid|fungin|antel)$/i;
const NOT_STEM = /^(?:medicine|vaccine|urine|routine|machine|alanine|creatinine|baseline|decline|combine|examine|determine|spine|online|marine|migraine|cytokine|chemokine|tyrosine|adenosine|cortisone-like|online|saline|bovine|murine|canine|feline|porcine|quarantine|protein|insulin-like|chronic|clinic|topic|septic|concept|except|accept|intercept|percept|adept|personal|bone|alone|none|zone|hormone|milestone|imine|histamine|serine|discontinue|feature|platelet)$/i;
const EVENT_WORD = /(?:aemia|emia|itis|osis|pathy|penia|uria|algia|plegia|paresis|rrh?o?ea|rrh?agia|rrh?age|lysis|megaly|oedema|edema|phobia|mania|opia|opsia|esthesia|aesthesia|ectasia|cytosis|philia|trophy|plasia|sclerosis|stenosis|kinesia|tonia|phagia|pnea|pnoea|ptysis|cardia|rrhythmia|cholia|phasia|praxia|somnia|dipsia|orexia|thermia|volemia|volaemia)$/i;
const EVENT_NOUN = /^(?:necrosis|syndrome|failure|injury|reactions?|hypersensitivity|rash|exanthema?|eruptions?|ulcers?|ulceration|bleeding|h(?:a)?emorrhage|arrest|infarction|thrombosis|embolism|fibrillation|tachycardia|bradycardia|hypotension|hypertension|seizures?|convulsions?|coma|shock|fever|pain|vertigo|tremors?|ataxia|jaundice|pruritus|itching|urticaria|erythema|alopecia|psychosis|delirium|depression|hallucinations?|toxicity|h?epatotoxicity|nephrotoxicity|neurotoxicity|cardiotoxicity|ototoxicity|anaphylaxis|angioedema|dystonia|akathisia|sedation|fatigue|weakness|dizziness|nausea|vomiting|constipation|cough|rigidity|spasms?|cramps?|swelling|crisis|palpitations?|headaches?|insomnia|blisters?|perforation|obstruction|prolongation|elevation|gangrene|cataracts?|glaucoma|blindness|deafness|hearing loss|hair loss|weight gain|weight loss|visual loss|vision loss|stroke|abortion|miscarriage|stillbirth|malformations?|death|suicide|suicidal ideation|confusion|agitation|fractures?|rhabdomyolysis|pneumonitis|hepatitis|pancreatitis|nephritis|colitis|myocarditis|vasculitis|dermatitis|lupus|hiccups?|gynaecomastia|gynecomastia|lipodystrophy|photosensitivity|hyperpigmentation|discolou?ration|intoxication|overdose|rupture|tear|dehiscence|h(?:a)?ematomas?|effusions?|abscess(?:es)?|sepsis|infections?|exacerbation|relapse)$/i;
const NOT_EVENT = /^(?:diagnosis|prognosis|analysis|basis|hypothesis|synthesis|osmosis|apoptosis|mitosis|meiosis|dialysis|h(?:a)?emodialysis|metabolism|mechanism|organism|homeostasis|emphasis|urinalysis|meta-analysis|psychoanalysis|prophylaxis|phagocytosis|endocytosis|exocytosis|glycolysis|hydrolysis|catalysis|symptom|tuberculosis|diagnoses)$/i;
const SEV = "(?:(?:an?|the|severe|acute|mild|moderate|marked|fatal|life-threatening|serious|recurrent|transient|persistent|profound|progressive|sudden|new-onset|late-onset|delayed|reversible|irreversible|symptomatic|clinical|clinically significant)\\s+)*";
// A disease the drug treats, or that the patient had before, is not a reaction.
const TREATED_FOR = /\b(?:for|to treat|treatment of|treating|therapy of|therapy for|management of|managing|prophylaxis (?:of|for|against)|prevention of|to prevent|against|indicated (?:for|in)|patients? (?:with|suffering from)|with (?:known|chronic|underlying|advanced|newly diagnosed|refractory|relapsed)|people (?:with|living with)|(?:man|woman|male|female|boy|girl|adults?|child|children|infants?|subjects|individuals|volunteers) with|cases? of|diagnosed with|diagnosis of|because of (?:his|her|their|an?)|known (?:case of|to have)|history of|background of|pre-?existing|risk factors? (?:for|such as)|symptoms of)\s+(?:[\w'-]+\s+){0,3}$/i;
const AFTER_TREATED = /^[^.;]{0,30}\b(?:was|were|is|are|be|successfully)\s+(?:successfully\s+)?(?:treated|managed|controlled|relieved|prevented|prescribed|given|received)\b|^\s+(?:who\s+|that\s+)?(?:was |were )?(?:receiving|received|treated with|prescribed|started on|taking|given|managed with)\b/i;

// ---- what the authors say
const DENIED = /\b(?:not|never|unlikely|hardly)\s+(?:to be\s+|be\s+|considered\s+|thought\s+|felt\s+|judged\s+|deemed\s+|been\s+|directly\s+|causally\s+)*(?:related|attributable|attributed|due|caused|associated|linked|induced|secondary)\b|\bunrelated to\b|\b(?:no|without) (?:causal|clear|evidence of (?:a |any )?|significant )*(?:relation\w*|association|link|causality|causal\w*)\b|\b(?:drug )?causality was (?:excluded|ruled out|unlikely)\b|\bunlikely\s+(?:cause|culprit|related)\b/i;
const PROBABLE = /\b(?:probabl[ey]|likely|most likely|strongly suggest\w*|highly suggestive)\b/i;
const POSSIBLE = /\b(?:possibl[ey]|suspected|presum\w+|may (?:have |be |cause|induce|lead)|might|could (?:have|be|cause)|potential(?:ly)?|cannot be (?:excluded|ruled out)|suggest\w* (?:a )?(?:role|link|association)|thought to)\b/i;
const CAUSED = /\b(?:caus(?:ed|es|ing)|induc(?:ed|es|ing)|due to|attribut(?:ed|able) to|secondary to|resulted in|resulting (?:in|from)|led to|leading to|because of|owing to|provoked|precipitated|triggered|responsible for|culprit|as a result of|consequence of|adverse (?:effects?|events?|reactions?) (?:of|to|from)|side effects? of|toxicity of|reactions? to|complications? of|elicited)\b/i;
// Direction matters: "DRUG caused EVENT" and "EVENT due to DRUG" blame the drug; "DRUG was stopped due to EVENT" does not.
const CAUSED_FWD = /\b(?:caus(?:ed|es|ing|e)|induc(?:ed|es|ing|e)|resulted in|resulting in|led to|leading to|provok\w+|precipitat\w+|trigger\w+|responsible for|culprit|cause of|elicit\w+)\b/i;
const CAUSED_BACK = /\b(?:caused by|induced by|due to|attribut(?:ed|able) to|secondary to|resulting from|resulted from|because of|owing to|provoked by|precipitated by|triggered by|as a result of|consequence of|(?:adverse )?(?:effects?|events?|reactions?) (?:of|to|from)|toxicity of|complications? of|elicited by)\b/i;
const VERBISH = /\b(?:who|developed|had|has|presented|experienced|was|were|after|and|suffered|showed|reported|receiving|taking|on)\b/i;
const ANAPHOR = /^(?:(?:adverse|drug|skin|serious|severe|this|the|toxic)\s+)*(?:reactions?|syndrome|toxicity|injury|failure|crisis|eruptions?|event)$/i;
const ASSOCIATED = /\b(?:associated with|related to|linked to|association (?:between|of|with)|in relation to|connected with|adverse (?:events?|effects?|reactions?) (?:included|were|was)|side effects? (?:included|were|was))\b/i;
const TEMPORAL = /\b(?:after|following|during|while (?:on|taking|receiving)|within|upon|on day|days? (?:after|later|into)|weeks? (?:after|later|into)|months? (?:after|later|into)|developed|experienced|presented|occurr\w+|appeared|receiving|received|treated with|treatment with|therapy with|on|under|discontinu\w+|withdraw\w+|stopp\w+|cessation|recur\w+|rechallenge)\b/i;
const OTHER_CAUSE = /\b(?:attribut(?:ed|able) to|due to|caused by|secondary to|explained by|as a result of|because of)\s+(?:the\s+|an?\s+|his\s+|her\s+|their\s+|underlying\s+|progression of\s+)*([a-z][\w-]+(?:\s+[\w-]+){0,3})/i;
const LITERATURE = /\b(?:previous(?:ly)? (?:reported|described|published|reports?|studies)|(?:has|have) been (?:reported|described|associated|implicated)|in the literature|literature (?:review|search)|is known to|are known to|well[- ]known|well[- ]recogni[sz]ed|reported (?:in|by) (?:other|several|previous)|other authors|it is (?:known|reported)|(?:a |an )?(?:well-)?(?:known|recogni[sz]ed|established) (?:\w+ )?(?:complication|adverse|side|risk|toxicity|cause))\b/i;
const SPECULATIVE = /\b(?:risk of|at risk|to assess|to evaluate|to investigate|to determine|we aimed|aim(?:ed)? (?:to|of)|objective|whether|if patients|should be (?:monitored|aware|considered)|clinicians? should|physicians? should|be aware|monitoring for|awareness|in order to|to avoid|to reduce|to prevent|hypothes\w+)\b/i;
const NARANJO = /\bnaranjo\b[^.;]{0,90}?\b(definite|probable|possible|doubtful)\b|\b(definite|probable|possible|doubtful)\b[^.;]{0,60}?\bnaranjo\b/i, NARANJO_N = /\bnaranjo\b[^.;]{0,70}?\b(?:score|scale|of|was|=|:)?\s*(?:of\s+|was\s+|=\s*|:\s*)?(\d{1,2})\b/i, WHO = /\bwho-?umc\b[^.;]{0,90}?\b(certain|probable|likely|possible|unlikely)\b|\b(certain|probable|likely|possible|unlikely)\b[^.;]{0,60}?\bwho-?umc\b/i;

// ---- lack of effect
const LOE = [
  ["resistance", /\b(?:\{D\}[- ]resistan(?:ce|t)|(?:drug|multi-?drug|treatment|acquired|virological|viral|antiretroviral)[- ]resistan(?:ce|t)|resistan(?:ce|t) to|resistance(?:-associated)? mutations?|resistant (?:strains?|mutants?|virus|isolates?))\b/i],
  ["breakthrough", /\bbreak-?through (?:seizures?|infections?|viremia|viraemia|bleeding|pain|malaria|disease|symptoms?|thrombosis|fungal infections?)\b/i],
  ["loss of effect", /\b(?:loss of (?:response|efficacy|effect\w*)|lost (?:its )?(?:effect\w*|efficacy|response)|secondary (?:failure|non-?response)|waning (?:of )?(?:efficacy|effect\w*)|wear(?:ing)?[- ]off|tachyphylaxis|stopped working|became ineffective)\b/i],
  ["no effect", /\b(?:lack(?:s|ed|ing)?(?: of)? (?:(?:clinical|therapeutic|any|significant|sustained|virologic(?:al)?|adequate|treatment|drug)\s+)*(?:efficacy|effect(?:iveness)?|response|benefit)|ineffective(?:ness)?|inefficac(?:y|ious)|not (?:been )?(?:clinically )?(?:effective|efficacious)|(?:failed|failing|unable) to (?:respond|improve|control|achieve|produce|suppress|show (?:a |any )?(?:response|benefit|improvement)|provide (?:relief|benefit))|(?:did|does|do|had|has) not (?:respond(?:ed)?|improve(?:d)?|work(?:ed)?|benefit(?:ed)?)|(?:no|without|little|poor|inadequate|insufficient|suboptimal|minimal) (?:(?:clinical|therapeutic|significant|sustained|virologic(?:al)?|further|any|initial)\s+)*(?:response|benefit|improvement|efficacy|effect|relief)|non-?respon(?:se|ders?|sive(?:ness)?)|unresponsive(?:ness)?|refractory to|refractoriness)\b/i],
  ["treatment failure", /\b(?:(?:treatment|therapeutic|therapy|virologic(?:al)?|clinical|immunologic(?:al)?|parasitologic(?:al)?|microbiologic(?:al)?|antiretroviral|first-line|second-line|prophylaxis|contraceptive|drug|antibiotic|antimalarial)\s+(?:treatment\s+|therapy\s+)?failures?|failures? of (?:(?:the|initial|previous|prior|first-line|medical|conventional)\s+)*(?:treatment|therapy|prophylaxis|\{D\})|(?:treatment|therapy|prophylaxis|\{D\}) (?:has |had |have )?failed|failed (?:(?:to respond to|previous|prior|multiple|initial|treatment with|therapy with|on)\s+)*(?:treatment|therapy|therapies|\{D\}))\b/i],
];
const LOE_NOT = /\b(?:no|without|zero|never|absence of|not (?:a |any )?)\s+(?:(?:cases?|evidence|signs?|episodes?|documented|confirmed|virologic(?:al)?|clinical|reported|emergent|any|of)\s+)*(?:treatment[- ]emergent\s+)?$/i;
const LOE_SPEC = /\b(?:risk (?:of|factors? for)|may (?:lead|result|cause)|could (?:lead|result|cause)|to (?:prevent|avoid|reduce|overcome|assess|evaluate|determine|predict|investigate)|predict\w*|prevent\w*|probability of|time to|definition of|defined as|if)\b[^.;]{0,60}$/i;
const LOE_NOT_DRUG = /\b(?:heart|cardiac|renal|kidney|liver|hepatic|respiratory|multi-?organ|organ|graft|ventricular|bone marrow|ovarian|circulatory)\s+failure/i;

// ---- off-label
const OFF = [
  [/\boff[- ]label(?:led)?\b/i, "stated"], [/\b(?:unlicen[cs]ed|unapproved|unregistered|non-?approved)\s+(?:use|indications?|dos\w+|treatment|therapy|population|route|drug|medicine|age)\b/i, "stated"],
  [/\b(?:not|never|isn't|has not been|have not been|is not|are not|was not|were not)\s+(?:yet\s+|currently\s+|formally\s+|officially\s+|been\s+)*(?:approved|licen[cs]ed|registered|authori[sz]ed|labell?ed|FDA-approved)\s+(?:for|in|to)\b/i, "stated"],
  [/\b(?:outside|beyond)\s+(?:of\s+)?(?:the\s+|its\s+|their\s+)*(?:approved|licen[cs]ed|labell?ed|label|registered|authori[sz]ed)\b/i, "stated"], [/\bcompassionate[- ]use\b/i, "compassionate use"],
];
const OFF_KIND = [["children", /\b(?:child\w*|pa?ediatric\w*|infants?|neonat\w*|adolescents?|boy|girl)\b/i], ["pregnancy", /\b(?:pregnan\w*|gestation\w*|breast-?feeding|lactati\w*)\b/i], ["dose", /\b(?:dos(?:e|es|age|ing)|mg)\b/i], ["route", /\b(?:intravitreal|intrathecal|topical|subcutaneous|intradermal|inhaled|sublingual|rectal|route)\b/i]];

const OTHER = [
  ["Overdose", /\b(?:overdos\w*|supratherapeutic|intoxication|poisoning)\b/i], ["Medication error", /\b(?:medication errors?|dosing errors?|wrong (?:dose|drug|route|patient)|(?:administered|given|taken|injected) (?:in error|by mistake|accidentally)|inadvertent(?:ly)?|accidental (?:ingestion|exposure|administration|injection))\b/i],
  ["Misuse or abuse", /\b(?:misus\w*|abus(?:e|ed|ing)|diversion|recreational(?:ly)?|dependence|addict\w*)\b/i], ["Pregnancy or breastfeeding exposure", /\b(?:pregnan\w*|gestation\w*|in utero|intrauterine|breast-?fe\w*|lactati\w*|foet\w*|fetal)\b/i],
  ["Drug interaction", /\b(?:drug[- ](?:drug )?interactions?|interact(?:s|ed|ion) (?:with|between)|co-?administ\w+)\b/i], ["Product quality", /\b(?:counterfeit|falsified|substandard|contaminat\w+|product quality|adulterat\w*)\b/i],
];
const CHILD_ABUSE = /\b(?:child|sexual|physical|domestic|elder) abuse\b/i;

const KINDS = [
  ["animal", "Animal or laboratory study", /\b(?:in (?:rats?|mice|rabbits?|dogs?|pigs?|zebrafish)|(?:wistar|sprague[- ]dawley|balb\/c|c57bl)|in vitro|murine|cell lines?|rat model|mouse model|animal model)\b/i, null],
  ["case report", "Case report", /\b(?:case report|we (?:report|describe|present) (?:a|an|the) (?:\w+\s+){0,3}(?:case|patient|man|woman|boy|girl|\d+[- ]year)|a case of|an unusual case|\d{1,3}[- ]year[- ]old (?:\w+\s+){0,2}(?:man|woman|male|female|boy|girl|patient))\b/i, /case reports/i],
  ["case series", "Case series", /\b(?:case series|series of (?:\w+ )?(?:cases|patients)|(?:two|three|four|five|six|seven|eight|nine|ten|\d) (?:cases|case reports)|we (?:report|describe|present) (?:two|three|four|five|six|seven|eight|nine|ten|\d+) (?:cases|patients))\b/i, null],
  ["post-marketing", "Post-marketing or safety-database study", /\b(?:post-?marketing|post-?approval|post-?authori[sz]ation|pharmacovigilance|spontaneous(?:ly)? report\w*|FAERS|VigiBase|EudraVigilance|VAERS|adverse event reporting system|individual case safety reports?|disproportionality|phase (?:IV|4)|real[- ]world|drug (?:use|utili[sz]ation) (?:study|results survey)|active surveillance|safety surveillance|prescription[- ]event monitoring|regist(?:ry|ries))\b/i, /phase iv/i],
  ["trial", "Clinical trial", /\b(?:randomi[sz]ed|double-blind|open-label|phase (?:I{1,3}|1|2|3)(?:[ab])?\b|placebo-controlled|clinical trial|crossover)\b/i, /clinical trial(?!.*protocol)|randomized/i],
  ["review", "Review or meta-analysis", /\b(?:systematic review|meta-analysis|narrative review|this review|we (?:review|searched)|literature review)\b/i, /review|meta-analysis/i],
  ["observational", "Observational study", /\b(?:cohort|retrospective|prospective|case-control|cross-sectional|observational|chart review|consecutive patients|medical records)\b/i, /observational/i],
];

export function createSafetyEngine({ lexicon, drugs, negated }) {
  const evInfo = new Map(lexicon.map(([t, category, , pt]) => [low(t).replace(/-/g, " "), { category, pt }]));
  const evRx = new RegExp("\\b(" + [...evInfo.keys()].sort((a, b) => b.length - a.length).map(t => esc(t).replace(/ /g, "[\\s-]+")).join("|") + ")\\b", "gi");
  const base = [...new Set(drugs.map(low))].filter(d => d.length > 2);
  const drugRx = names => new RegExp("(?<![A-Za-z])(" + [...new Set([...names, ...base])].sort((a, b) => b.length - a.length).map(esc).join("|") + ")(?![A-Za-z])", "gi"), baseRx = drugRx([]);
  const sentencesOf = article => {
    const out = [], split = (text, where) => { let label = ""; for (const s of String(text || "").replace(/\b(Dr|Prof|Mr|Mrs|Ms|vs|al|e\.g|i\.e|approx|Fig|No|St|spp?|cf)\.(?=\s)/g, "$1\u0001").replace(/\s*\n\s*/g, "\n").split(/(?<=[.!?])\s+(?=[A-Z0-9(\["“])|\n+/)) {
      let t = s.replaceAll("\u0001", ".").trim(); if (t.length < 4) continue; const m = /^([A-Z][A-Za-z &/,-]{3,40}):\s+(?=\S)/.exec(t); if (m && where === "Abstract" && m[1].split(" ").length <= 5) { label = m[1]; t = t.slice(m[0].length); }
      out.push({ text:t, where:where === "Abstract" && label ? cap(low(label)) : where, bg:/^(?:background|introduction|aims?|objectives?|purpose|context|importance)/i.test(label) }); } };
    split(article.title, "Title"); split(article.abstract, "Abstract"); return out.slice(0, 120);
  };
  // Medicines named in a sentence: listed names, names ending like one, and what stands before "-induced".
  function drugsIn(text, rx) {
    const out = []; const add = (name, at) => { if (!out.some(d => at < d.end && d.at < at + name.length)) out.push({ name, key:low(name), at, end:at + name.length }); };
    rx.lastIndex = 0; for (const m of text.matchAll(rx)) add(m[0], m.index);
    for (const m of text.matchAll(/\b[A-Za-z][A-Za-z-]{4,}\b/g)) { const w = m[0].replace(/-(?:induced|related|associated|treated|resistant|based|containing|refractory|exposed)$/i, ""); if (STEM.test(w) && !NOT_STEM.test(w) && !NOT_DRUG.test(w) && !EVENT_WORD.test(w)) add(w, m.index); }
    for (const m of text.matchAll(/\b([A-Za-z][A-Za-z0-9-]{3,}?)(?:[- ]induced|-(?:related|associated))\b/gi)) if (!NOT_DRUG.test(m[1]) && !/^(?:drug|therapy|treatment|immune|opioid|antibiotic|statin|steroid)$/i.test(m[1]) && !EVENT_WORD.test(m[1])) add(m[1], m.index);
    return out.sort((a, b) => a.at - b.at);
  }
  function eventsIn(text, meds) {
    const out = [], free = (at, end) => !out.some(e => at < e.end && e.at < end) && !meds.some(d => at < d.end && d.at < end);
    evRx.lastIndex = 0; for (const m of text.matchAll(evRx)) if (free(m.index, m.index + m[0].length)) { const info = evInfo.get(low(m[0]).replace(/[\s-]+/g, " ")) || {}; out.push({ name:m[0], at:m.index, end:m.index + m[0].length, pt:info.pt || "", kind:info.category || "ae" }); }
    for (const m of text.matchAll(/\b[A-Za-z][A-Za-z-]{3,}\b/g)) { const w = m[0]; if (NOT_EVENT.test(w) || !(EVENT_WORD.test(w) || EVENT_NOUN.test(w)) || !free(m.index, m.index + w.length)) continue;
      // Up to three words before that belong to the name: "toxic epidermal necrolysis", "acute liver failure".
      const ep = /^(?:syndrome|crisis|paralysis)$/i.test(w) && /\b[A-Z][a-z]+(?:-[A-Z][a-z]+)*(?:'s)?\s+$/.exec(text.slice(0, m.index)); if (ep && !/^(?:The|This|A|An|One|No|Such)\s/.test(ep[0]) && free(ep.index, m.index)) { out.push({ name:text.slice(ep.index, m.index + w.length), at:ep.index, end:m.index + w.length, pt:"", kind:"ae" }); continue; }
      const lead = /((?:[a-z]+(?:ic|al|ous|ary|ar|ive|oid|ular|eal|iac|sis|ed)|uterine|urinary|genital|wound|tendon|liver|kidney|heart|skin|lung|bone|muscle|joint|abdominal|chest|QT|serum|stevens-johnson|lactic|drug|weight|hair|hearing|optic|brain)\s+){1,3}$/i.exec(text.slice(0, m.index)); let at = m.index;
      if (lead) { const cut = lead[0].replace(/^(?:(?:and|the|serious|clinical|drug|medical|typical|additional|several|initial|severe|observed|reported|associated|increased|decreased|related|induced|treated|developed|experienced|caused|resulted|suspected|presented|occurred|a)\s+)+/i, ""); at = m.index - cut.length; if (!free(at, m.index)) at = m.index; }
      out.push({ name:text.slice(at, m.index + w.length), at, end:m.index + w.length, pt:"", kind:"ae" }); }
    // "hypersensitivity" + "syndrome" is one name; a failed treatment is lack of effect, not a reaction.
    out.sort((a, b) => a.at - b.at); for (let i = 1; i < out.length; i++) if (ANAPHOR.test(out[i].name) && /^[\s-]*$/.test(text.slice(out[i - 1].end, out[i].at))) { out[i - 1] = { ...out[i - 1], end:out[i].end, name:text.slice(out[i - 1].at, out[i].end) }; out.splice(i--, 1); }
    return out.filter(e => !/\b(?:virologic(?:al)?|treatment|therapeutic|therapy|immunologic(?:al)?|clinical|parasitologic(?:al)?|contraceptive|antiretroviral)\s+failure$/i.test(text.slice(Math.max(0, e.at - 16), e.end)) && !(/^failure$/i.test(e.name)));
  }
  // An event that is really the disease treated, an earlier illness, or said not to have happened.
  const isReason = (text, e, meds) => { const before = text.slice(Math.max(0, e.at - 70), e.at), after = text.slice(e.end, e.end + 60);
    if (e.kind === "indication" && !/\b(?:induced?|developed|caus\w+|worsen\w*|new-onset)\s*(?:[\w-]+\s+){0,2}$/i.test(before)) return true;
    if (/\bresponsible for\s+(?:[\w'-]+\s+){0,3}$/i.test(before)) return false;
    if (meds.some(d => new RegExp("^\\s*(?:[^.;]{0,30}\\b(?:due to|caused by|induced by|secondary to|associated with|related to|attribut\\w+ to)\\b)", "i").test(after) || d.end <= e.at && /-?\s*(?:induced|associated|related)/i.test(text.slice(d.end, d.end + 11)))) return false;
    if (/\b(?:was|were|is|are)\s+(?:\w+ly\s+)?(?:due to|caused by|attributed to|secondary to|explained by)\s+(?:[\w-]+\s+){0,4}$/i.test(before)) return true;   // the cause of something else
    const why = TREATED_FOR.exec(before); if (why && !VERBISH.test(why[0].replace(/^.*?\b(?:with|for|of|against|to have|such as)\b/i, "")) && !/\b(?:induced|associated|related)\s+(?:[\w-]+\s+){0,3}$/i.test(before.slice(-40))) return true;
    return AFTER_TREATED.test(after) && !/\b(?:developed|experienced|induced|caused)\b/i.test(before) && meds.some(d => d.at > e.end); };

  // What a sentence says about one drug and one event.
  function relation(text, d, e, meds) {
    const [a, b] = d.at < e.at ? [d, e] : [e, d], mid = text.slice(a.end, b.at), before = text.slice(Math.max(0, a.at - 60), a.at), after = text.slice(b.end, b.end + 90), span = before + " " + mid + " " + after;
    if (/;/.test(mid) && mid.length > 60) return null;
    const near = meds.some(x => x !== d && x.at >= a.end && x.end <= b.at);
    // "treated with", "resolved with": the medicine given for the event is not the suspect.
    if (e.at < d.at && /\b(?:treated|managed|controlled|resolved|improved|relieved|responded|reversed|recovered|corrected|therapy|treatment)\s+(?:successfully\s+|well\s+|completely\s+|rapidly\s+)*(?:with|by|to|on|using|after (?:starting|administration of))\s+(?:[\w-]+\s+){0,3}$/i.test(mid + "") && !/\b(?:discontinu|withdraw|stopp|cessation)\w*/i.test(mid)) return null;
    if (d.at < e.at && /\bfor\s+(?:the\s+)?(?:treatment of\s+|management of\s+)?(?:[\w'-]+\s+){0,3}$/i.test(mid) && !CAUSED_FWD.test(mid)) return null;
    const cause0 = OTHER_CAUSE.exec(text.slice(e.end, e.end + 130)), cause = cause0 && !/\b(?:discontinu\w*|withdr\w+|stopp\w+)\b|[;,]\s|\band\s+(?:\d|one|two|three)/i.test(text.slice(e.end, e.end + cause0.index)) ? cause0 : null, named = cause && [...meds, { key:"drug" }, { key:"medication" }, { key:"treatment" }].some(x => low(cause[1]).includes(x.key));
    let grade = "", cue = "";
    const set = (g, re, s) => { if (!grade) { const m = re.exec(s); if (m) { grade = g; cue = m[0]; } } };
    set("denied", DENIED, mid + " " + after);
    if (!grade && cause && !named && !/^(?:adverse|toxic|its|this|these|it)\b/i.test(cause[1])) { grade = "other_cause"; cue = cause[0].trim(); }
    const joined = /^[-\s]*(?:induced|related|associated)\b/i.exec(mid) && d.at < e.at && mid.length < 60;
    const CAUSE = d.at < e.at ? CAUSED_FWD : CAUSED_BACK, strong = joined || (CAUSE.test(mid) && (!near || mid.length < 60) && !(d.at < e.at && /\b(?:caused|induced|provoked|triggered|precipitated) by\b/i.test(mid))) || /\b(?:drug|culprit|causative|offending|responsible) (?:agent|drug|medication)?\b/i.test(after.slice(0, 40)) && /\b(?:culprit|causative|offending)\b/i.test(after);
    if (!grade && strong) { const hedge = before.slice(-35) + " " + mid; if (PROBABLE.test(hedge)) { grade = "probable"; cue = PROBABLE.exec(hedge)[0]; } else if (POSSIBLE.test(hedge)) { grade = "possible"; cue = POSSIBLE.exec(hedge)[0]; } else { grade = "attributed"; cue = joined ? mid.trim().split(/\s/)[0].replace(/^-/, "") : CAUSE.exec(mid)?.[0] || "culprit"; } }
    if (!grade && !near) { set("probable", /\b(?:probabl[ey]|likely|most likely)\s+(?:\w+\s+){0,3}(?:related|due|caused|induced|associated|adverse)/i, span); set("possible", /\b(?:possibl[ey]|suspected|may be|might be|could be)\s+(?:\w+\s+){0,3}(?:related|due|caused|induced|associated|adverse|side)/i, span); }
    if (!grade && ASSOCIATED.test(mid)) { grade = "associated"; cue = ASSOCIATED.exec(mid)[0]; }
    if (!grade && (TEMPORAL.test(mid) || d.at < e.at && /\b(?:after|following|during|while (?:on|taking|receiving)|on|receiving|received|treated with|taking|given|started)\s+(?:[\w-]+\s+){0,4}$/i.test(before))) { grade = "temporal"; cue = TEMPORAL.exec(mid)?.[0] || "after"; }
    return { grade:grade || "mentioned", cue:String(cue || "").trim() };
  }
  const reported = (s, grade) => LITERATURE.test(s.text) ? "earlier reports" : s.bg || SPECULATIVE.test(s.text) && !["attributed", "denied", "other_cause"].includes(grade) ? "background" : "this article";

  function findPairs(sents, focus, rx) {
    const pairs = new Map(); let lastDrug = null;
    const push = (d, e, r, s) => { const from = reported(s, r.grade), key = d.key + "|" + low(e.pt || e.name).replace(/^(?:severe|acute|mild|fatal)\s+/, "").replace(/s$/, ""), old = pairs.get(key), strength = x => (x.from === "this article" ? 20 : 0) + RANK[x.attribution];
      const row = { drug:d.name, event:e.name, pt:e.pt, attribution:r.grade, cue:r.cue, from, where:s.where, quote:s.text.slice(0, 500), asked:focus.has(d.key) };
      if (!old || strength(row) > strength(old)) pairs.set(key, { ...row, mentions:(old?.mentions || 0) + 1 }); else old.mentions++; };
    for (const s of sents) {
      const meds = drugsIn(s.text, rx), evs = eventsIn(s.text, meds).filter(e => (!negated(s.text, e.name) || DENIED.test(s.text.slice(e.end, e.end + 70)) && !/\b(?:no|without|denied)\s+(?:[\w-]+\s+){0,2}$/i.test(s.text.slice(0, e.at))) && !isReason(s.text, e, meds) && e.kind !== "lab");
      for (const e of evs) { const rel = meds.map(d => [d, relation(s.text, d, e, meds)]).filter(x => x[1]);
        const top = Math.max(0, ...rel.map(x => RANK[x[1].grade]));
        // "The reaction was attributed to the drug" speaks about the events already described with that drug.
        if (ANAPHOR.test(e.name)) { for (const [d, r] of rel) if (RANK[r.grade] >= RANK.possible) for (const row of pairs.values()) if (low(row.drug) === d.key && row.from === "this article" && ["temporal", "associated"].includes(row.attribution)) Object.assign(row, { attribution:r.grade, cue:r.cue, where:s.where, quote:(row.quote + " … " + s.text).slice(0, 700) }); if (/^(?:(?:the|this)\s+)?(?:reactions?|syndrome|event|toxicity|injury|crisis)$/i.test(e.name)) continue; }
        for (const [d, r] of rel) if (r.grade !== "mentioned" && (RANK[r.grade] === top || focus.has(d.key) || !["temporal"].includes(r.grade)) || rel.length === 1 && r.grade === "mentioned" && s.where !== "Title" && focus.has(d.key)) push(d, e, r, s);
        // "The rash was attributed to the drug", "she developed jaundice two weeks later": the medicine is in the sentence before.
        if (!meds.length && lastDrug) { const whole = /\b(?:the |this |study |culprit |offending )(?:drug|medication|medicine|treatment|therapy|agent)\b/i.test(s.text), next = lastDrug.i === s.i - 1;
          const denied = DENIED.test(s.text), cause = OTHER_CAUSE.exec(s.text), inCause = cause && low(cause[1]).includes(low(e.name).split(" ").pop()), about = cause && /\b(?:drug|medication|medicine|treatment|therapy|agent)\b/i.test(cause[1]);
          if (inCause) continue;
          if (whole && (CAUSED.test(s.text) || denied)) push(lastDrug, e, { grade:denied ? "denied" : cause && !about ? "other_cause" : PROBABLE.test(s.text) ? "probable" : POSSIBLE.test(s.text) ? "possible" : "attributed", cue:(DENIED.exec(s.text) || CAUSED.exec(s.text))[0] }, s);
          else if (cause && !about && next) push(lastDrug, e, { grade:"other_cause", cue:cause[0].trim() }, s);
          else if (next && /\b(?:developed|experienced|presented|complained|noted|later|after|occurred|appeared|died|admitted)\b/i.test(s.text)) push(lastDrug, e, { grade:"temporal", cue:/\b(?:later|after|developed|experienced|presented|occurred|appeared|died|admitted|complained|noted)\b/i.exec(s.text)[0] }, s); } }
      const f = meds.find(d => focus.has(d.key)) || meds[0]; if (f) lastDrug = { ...f, i:s.i };
    }
    return [...pairs.values()].sort((a, b) => (b.asked - a.asked) || ((b.from === "this article") - (a.from === "this article")) || RANK[b.attribution] - RANK[a.attribution]).slice(0, 25);
  }
  // Which medicine a finding is about: the one right after the words, else the one before them, else the only one in the article.
  function linkDrug(text, at, end, meds, only, forward = 60) {
    const next = meds.find(d => d.at >= end - 1 && d.at - end < forward && !/[;.]|,\s*(?:he|she|the patient|they|which|and|but)\b/i.test(text.slice(end, d.at))), prev = [...meds].reverse().find(d => d.end <= at + 1), inside = meds.find(d => d.at >= at && d.end <= end);
    return inside || (next && /^\s*(?:to|of|with|on|for|in|from|under)?\s*(?:[\w-]+\s+){0,4}$/i.test(text.slice(end, next.at)) ? next : null) || prev || next || only || null;
  }
  function findLoe(sents, focus, rx, only) {
    const out = [], names = [...focus].map(esc).join("|") || "[a-z]{5,}(?:vir|ine|ole|cin|mab|tinib|pam|ide|ate)";
    const compile = list => LOE.map(([k, re]) => [k, new RegExp(re.source.replaceAll("\\{D\\}", "(?:" + list + ")"), "gi")]), plainRules = compile(names);
    for (const s of sents) { const meds = drugsIn(s.text, rx), rules = meds.some(d => !focus.has(d.key)) ? compile([names, ...meds.map(d => esc(d.key))].join("|")) : plainRules;
      for (const [kind, re] of rules) for (const m of s.text.matchAll(re)) {
        const at = m.index, end = at + m[0].length, before = s.text.slice(Math.max(0, at - 80), at); if (out.some(x => x.s === s.i && at < x.end && x.at < end)) continue;
        if (LOE_NOT_DRUG.test(s.text.slice(Math.max(0, at - 15), end + 8)) && kind === "treatment failure") continue;
        if (LOE_NOT.test(before) || /\binsulin resistance|vascular resistance|airway resistance\b/i.test(s.text.slice(Math.max(0, at - 12), end + 5))) continue;
        if (/^(?:no|without|little|minimal|poor|insufficient)\b/i.test(m[0]) && /\b(?:effect|benefit|improvement|response)$/i.test(m[0]) && /^\s+(?:on (?:the )?(?:pharmacokinetic|safety|qt)|between|of (?:age|sex|gender|food))/i.test(s.text.slice(end))) continue;
        const d = linkDrug(s.text, at, end, meds, only), from = s.bg ? "background" : LITERATURE.test(s.text) ? "earlier reports" : LOE_SPEC.test(before) ? "background" : "this article";
        out.push({ s:s.i, at, end, kind, drug:d?.name || "", asked:Boolean(d && focus.has(d.key)), cue:m[0], from, where:s.where, quote:s.text.slice(0, 500) }); } }
    return out.map(({ s, at, end, ...x }) => x).sort((a, b) => ((b.from === "this article") - (a.from === "this article")) || b.asked - a.asked).slice(0, 8);
  }
  function findOffLabel(sents, focus, rx, only) {
    const out = [];
    for (const s of sents) { const meds = drugsIn(s.text, rx);
      for (const [re, kind] of OFF) { const m = re.exec(s.text); if (!m) continue; const at = m.index, end = at + m[0].length;
        if (/\b(?:no|not|never|without|excluding|excluded)\s+(?:an?\s+|any\s+)?$/i.test(s.text.slice(Math.max(0, at - 14), at)) || /^not only/i.test(m[0])) continue;
        const d = linkDrug(s.text, at, end, meds, only, 90), use = /^\s*(?:use\s+)?(?:of\s+[\w-]+\s+)?(?:for|in|as)\s+(?:the\s+)?(?:treatment of\s+|management of\s+)?([^.;,()]{4,80})/i.exec(s.text.slice(end));
        out.push({ kind, about:OFF_KIND.filter(([, r]) => r.test(s.text)).map(x => x[0]), use:use ? use[1].replace(/\s+(?:and|but|was|were|is|are|who|which|that|with|has|have)\b.*$/i, "").trim() : "", drug:d?.name || "", asked:Boolean(d && focus.has(d.key)), cue:m[0], from:s.bg || LITERATURE.test(s.text) ? "background" : "this article", where:s.where, quote:s.text.slice(0, 500) }); break; } }
    return out.sort((a, b) => ((b.from === "this article") - (a.from === "this article")) || b.asked - a.asked).slice(0, 6);
  }
  // Patients described one by one (age and sex), and single patients or small groups counted inside a study.
  const PERSON = /\b(?:an?|the|one|our|another|second|third)?\s*(\d{1,3})[- ]?(year|yr|month|week|day)s?[- ]?(?:old|of age)(?:\s+(?!(?:man|woman|male|female|boy|girl|gentleman|lady|infant|patient|neonate|child)\b)[\w-]+){0,4}?\s+(man|woman|male|female|boy|girl|gentleman|lady|infant|patient|neonate|child)\b|\b(?:an?|one|another|the)\s+(man|woman|male|female|boy|girl|gentleman|lady)\s*(?:,|\()?\s*(?:aged|age)\s+(\d{1,3})\b|\(\s*(\d{1,3})[- /]?(?:year|yr|y)s?(?:[- /]?old|\/?o)?\s*,?\s*(male|female|man|woman|m|f)\s*\)/gi;
  const COUNT = new RegExp("\\b(?:in |of |only |and )?" + N + "\\s*(?:\\((\\d+(?:\\.\\d+)?)\\s?%\\)\\s*)?(?:(?:of|out of)\\s+(?:the\\s+)?(\\d{1,5})\\s+)?(?:(?!(?:patients?|cases?|participants?|subjects?|children|women|men|infants?|individuals?|recipients?)\\b)[a-z-]+\\s+){0,2}(patients?|cases?|participants?|subjects?|children|child|women|woman|men|man|infants?|individuals?|recipients?)\\b(?:\\s*\\((\\d+(?:\\.\\d+)?)\\s?%\\))?", "gi");
  const HAPPENED = /\b(?:developed|experienced|had|reported|died|discontinued|withdrew|withdrawn|stopped|suffered|presented|showed|required|was hospitali[sz]ed|were hospitali[sz]ed|occurred|observed|failed|relapsed|did not respond|died|noted|complained|exhibited)\b/i;
  const sexOf = w => /^(?:woman|female|girl|lady|f)$/i.test(w || "") ? "Female" : /^(?:man|male|boy|gentleman|m)$/i.test(w || "") ? "Male" : "";
  function findPatients(sents, focus, rx, loe) {
    const people = [], groups = []; let current = null, total = 0;
    for (const s of sents) {
      const meds = drugsIn(s.text, rx), evs = eventsIn(s.text, meds).filter(e => !negated(s.text, e.name) && !isReason(s.text, e, meds) && e.kind !== "lab").map(e => e.name), failed = loe.some(l => l.quote === s.text.slice(0, 500));
      const found = [...s.text.matchAll(PERSON)]; let mine = null;
      for (const m of found) { const age = m[1] || m[5] || m[6], unit = m[2] ? low(m[2]).replace("yr", "year") : "year", word = m[3] || m[4] || m[7], sex = sexOf(word) || (/\b(?:female|woman|girl)\b/i.test(m[0]) ? "Female" : /\b(?:male|man|boy)\b/i.test(m[0]) ? "Male" : ""); if (Number(age) > 120) continue;
        let p = people.find(x => x.age === age && x.unit === unit && (!sex || !x.sex || x.sex === sex)); if (!p) { p = { label:age + "-" + unit + "-old " + (sex ? low(sex) : low(word)), age, unit, sex, drugs:[], events:[], lackOfEffect:false, fatal:false, where:s.where, quote:s.text.slice(0, 500) }; people.push(p); } if (!p.sex && sex) p.sex = sex; mine = p; }
      if (mine) current = mine;
      // The sentences that follow stay with that person until another person or a group takes over.
      const counts = [...s.text.matchAll(COUNT)].map(m => ({ n:toN(m[1]), of:Number(m[3]) || 0, pct:m[2] || m[5] || "", at:m.index, end:m.index + m[0].length, word:m[0].trim() })).filter(c => c.n > 0);
      const follows = current && !mine && !(counts.length && counts.some(c => c.n > 1)) && /\b(?:he|she|his|her|the (?:patient|man|woman|boy|girl|infant|child)|symptoms?|after|following|treatment|developed|was|were)\b/i.test(s.text) && !s.bg && !/^(?:conclusions?|discussion|background)/i.test(s.where) && !LITERATURE.test(s.text);
      const p = mine && found.length === 1 ? mine : follows ? current : null;
      if (p) { for (const d of meds) if (!p.drugs.some(x => low(x) === d.key)) p.drugs.push(d.name); for (const e of evs) if (!p.events.some(x => low(x) === low(e))) p.events.push(e); if (failed) p.lackOfEffect = true; if (/\b(?:died|fatal outcome|death of the patient|succumbed)\b/i.test(s.text) && !/\bno deaths?\b/i.test(s.text)) p.fatal = true; }
      if (!mine) for (const c of counts) { if (c.n > total && c.n > 5 && !c.of && !/^in\b/i.test(c.word) && !HAPPENED.test(s.text.slice(c.end, c.end + 40))) { total = c.n; continue; }
        const tail = s.text.slice(c.end, c.end + 170).split(/;|\b(?:and|while|whereas)\s+(?=(?:\d+|one|two|three|four|five)\b)/)[0], head = s.text.slice(Math.max(0, c.at - 110), c.at).split(/[;,]/).pop(), inHead = /\b(?:in|by|among|affect\w*)\s*$/i.test(s.text.slice(0, c.at + 3)) || /^in\b/i.test(c.word), zone = inHead ? head : tail;
        const ze = eventsIn(zone, drugsIn(zone, rx)).filter(e => !negated(zone, e.name) && !/^\s*with\b/i.test(tail) || inHead).map(e => e.name), stopped = /\b(?:discontinued|withdr[ae]w\w*|stopped)\b/i.test(tail), died = /\b(?:died|death)\b/i.test(zone), fail = LOE.some(([, re]) => re.test(zone));
        if (!(ze.length || died || fail || stopped && /\b(?:due to|because of|for)\b/i.test(tail)) || !(HAPPENED.test(zone) || inHead || fail)) continue; if (c.n > 25 || s.bg || LITERATURE.test(s.text)) continue;
        groups.push({ n:c.n, of:c.of || (total > c.n ? total : 0), pct:c.pct, single:c.n === 1, drugs:meds.map(d => d.name).filter((x, i, l) => l.findIndex(y => low(y) === low(x)) === i), events:[...new Set(ze)], lackOfEffect:fail, fatal:died, stopped, where:s.where, quote:s.text.slice(0, 500) }); }
    }
    return { people:people.slice(0, 12), groups:groups.slice(0, 15), total };
  }
  function kindOf(article) {
    const text = (article.title || "") + ". " + (article.abstract || ""), types = (article.pubTypes || []).join("; ");
    const human = /\b(?:patients?|women|men|children|humans?|man|woman|volunteers|participants)\b/i.test(text) || (article.meshTerms || []).some(m => /^humans$/i.test(m)), hits = KINDS.filter(([id, , re, pt]) => (pt && pt.test(types)) || (re.test(text) && (id !== "animal" || !human)));
    const order = hits.find(h => h[0] === "animal") || (hits.find(h => h[0] === "case series" && !hits.some(x => ["trial", "review", "post-marketing"].includes(x[0]))) || hits.find(h => h[0] === "case report" && !hits.some(x => ["trial", "observational", "review", "post-marketing"].includes(x[0]))) || hits.find(h => h[0] === "case series")) || KINDS.slice(3).find(k => hits.includes(k)) || hits[0];
    return { id:order?.[0] || "other", label:order?.[1] || "Other article", postMarketing:hits.some(h => h[0] === "post-marketing") };
  }
  // names: the medicines asked about, with their other names. Without them every medicine in the text is read.
  function read(article, names = []) {
    const focus = new Set(names.map(low).map(n => n.trim()).filter(n => n.length > 2)), rx = focus.size ? drugRx([...focus]) : baseRx, sents = sentencesOf(article).map((s, i) => ({ ...s, i }));
    const all = [...new Map(sents.flatMap(s => drugsIn(s.text, rx)).map(d => [d.key, d])).values()], asked = all.filter(d => focus.has(d.key)), only = asked.length === 1 ? asked[0] : all.length === 1 ? all[0] : null, whole = sents.map(s => s.text).join(" ");
    const kind = kindOf(article), pairs = kind.id === "animal" ? [] : findPairs(sents, focus, rx), loe = kind.id === "animal" ? [] : findLoe(sents, focus, rx, only), offLabel = findOffLabel(sents, focus, rx, only), patients = kind.id === "animal" ? { people:[], groups:[], total:0 } : findPatients(sents, focus, rx, loe);
    const nar = NARANJO.exec(whole), num = NARANJO_N.exec(whole), who = WHO.exec(whole), scales = [];
    if (nar || num) scales.push("Naranjo: " + [nar && (nar[1] || nar[2]).toLowerCase(), num && Number(num[1]) <= 13 && "score " + num[1]].filter(Boolean).join(", ")); if (who) scales.push("WHO-UMC: " + (who[1] || who[2]).toLowerCase());
    const other = OTHER.map(([label, re]) => { const s = sents.find(x => !x.bg && re.test(x.text) && !(label === "Misuse or abuse" && CHILD_ABUSE.test(x.text)) && !negated(x.text, re.exec(x.text)[0])); return s ? { label, cue:re.exec(s.text)[0], quote:s.text.slice(0, 500), where:s.where } : null; }).filter(Boolean);
    const here = x => x.from === "this article" && (!focus.size || x.asked || !x.drug);   // with a drug asked about, another drug's findings are shown but do not count
    return { v:ENGINE_VERSION, kind, drugs:all.map(d => d.name).slice(0, 20), pairs, loe, offLabel, patients, scales:scales.filter(x => !/: $/.test(x)), other,
      found:{ pairs:pairs.some(p => here(p) && !["mentioned"].includes(p.attribution)), loe:loe.some(here), offLabel:offLabel.some(here), patients:patients.people.length > 0 || patients.groups.some(g => g.single), postMarketing:kind.postMarketing } };
  }
  return { read };
}

// ---- A question in ordinary words, turned into a PubMed search ----
export const GOALS = {
  loe:{ label:"Lack of effect", re:/\b(?:loe|lack of (?:efficacy|effect\w*)|inefficacy|ineffective\w*|(?:treatment|therapeutic|virologic(?:al)?) failures?|non-?respon\w+|resistan(?:ce|t)|loss of (?:response|efficacy)|not work\w*)\b/gi, q:'("treatment failure"[mh] OR "drug resistance"[mh] OR "lack of efficacy"[tiab] OR "lack of effect"[tiab] OR "lack of effectiveness"[tiab] OR "lack of response"[tiab] OR ineffective*[tiab] OR "treatment failure"[tiab] OR "therapeutic failure"[tiab] OR "virologic failure"[tiab] OR "virological failure"[tiab] OR "clinical failure"[tiab] OR "loss of response"[tiab] OR nonrespon*[tiab] OR "non-response"[tiab] OR "did not respond"[tiab] OR "failed to respond"[tiab] OR "no response"[tiab] OR refractory[tiab] OR breakthrough[tiab] OR resistance[tiab])' },
  offLabel:{ label:"Off-label use", re:/\b(?:off[- ]?label|unlicen[cs]ed|unapproved)(?: use)?\b/gi, q:'("off-label use"[mh] OR "off-label"[tiab] OR "off label"[tiab] OR unlicensed[tiab] OR unlicenced[tiab] OR unapproved[tiab] OR "not approved"[tiab] OR "not licensed"[tiab] OR "compassionate use"[tiab])' },
  pairs:{ label:"Drug-event pairs", re:/\b(?:drug[- ]events?(?: pairs?)?|deps?|decs?|adverse (?:drug )?(?:events?|effects?|reactions?)|side effects?|toxicit(?:y|ies)|safety|aes?|adrs?)\b/gi, q:'("adverse effects"[sh] OR "chemically induced"[sh] OR toxicity[sh] OR poisoning[sh] OR "adverse event*"[tiab] OR "adverse effect*"[tiab] OR "adverse reaction*"[tiab] OR "adverse drug"[tiab] OR "side effect*"[tiab] OR induced[tiab] OR toxicity[tiab] OR overdose[tiab])' },
  patients:{ label:"Individual patients", re:/\b(?:individual patients?|single patients?|case reports?|case series|icsrs?|patient cases?|cases? of|cases)\b/gi, q:'("case reports"[pt] OR "case report"[tiab] OR "case series"[tiab] OR "year-old"[tiab] OR "one patient"[tiab] OR "a patient"[tiab] OR "two patients"[tiab] OR "three patients"[tiab])' },
  postMarketing:{ label:"Post-marketing", re:/\b(?:post-?\s?marketing|post-?authori[sz]ation|post-?approval|pharmacovigilance|real[- ]world|surveillance|registr(?:y|ies)|phase (?:iv|4)|spontaneous reports?|studies)\b/gi, q:'("product surveillance, postmarketing"[mh] OR "adverse drug reaction reporting systems"[mh] OR pharmacovigilance[mh] OR postmarketing[tiab] OR "post-marketing"[tiab] OR pharmacovigilance[tiab] OR "spontaneous report*"[tiab] OR FAERS[tiab] OR VigiBase[tiab] OR EudraVigilance[tiab] OR "real-world"[tiab] OR registry[tiab] OR "phase IV"[tiab])' },
};
const SMALL = new Set("a an the and or of for in on with without to from by at as is are was were be been that this these those any all every find show me list get give search look please article articles paper papers study report reports reported published publication publications literature pubmed whole entire identify detect which who where when what how about related within only drug drugs medicine medicines patient patients using use used after during since between before last past recent latest year years month months country countries mah my our client between right abstract abstracts filter filtered".split(" "));
export function parseQuestion(text, { drugs = [], isCountry, today }) {
  let rest = " " + String(text || "").slice(0, 600).replace(/["\\]/g, " ").replace(/\s+/g, " ") + " "; const out = { goals:[], drugs:[], countries:[], words:[], from:"", to:"", mah:false };
  const take = (re, fn) => { rest = rest.replace(re, (...m) => { fn(...m); return " "; }); }, iso = d => d.toISOString().slice(0, 10), now = new Date(today + "T00:00:00Z");
  take(/\b(?:(?:with)?in )?(?:the )?mah(?: countries| territor\w+| markets?)?\b|\bmarketing authori[sz]ation (?:countries|territor\w+)\b/gi, () => { out.mah = true; });
  take(/\b(?:in |over |from |during )?(?:the )?(?:last|past) (\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)? ?(year|month|week)s?\b/gi, (_, n, u) => { const k = n ? toN(n) : 1, d = new Date(now); if (/year/i.test(u)) d.setUTCFullYear(d.getUTCFullYear() - k); else if (/month/i.test(u)) d.setUTCMonth(d.getUTCMonth() - k); else d.setUTCDate(d.getUTCDate() - 7 * k); out.from = iso(d); out.to = today; });
  take(/\b(?:between|from) ((?:19|20)\d\d) (?:and|to|-) ((?:19|20)\d\d)\b/gi, (_, a, b) => { [out.from, out.to] = [a, b].sort().map((y, i) => y + (i ? "-12-31" : "-01-01")); });
  take(/\b(?:since|after|from) ((?:19|20)\d\d)\b/gi, (_, a) => { out.from = a + "-01-01"; out.to ||= today; }); take(/\b(?:in |during )?((?:19|20)\d\d)\b/gi, (_, a) => { if (!out.from) { out.from = a + "-01-01"; out.to = a + "-12-31"; } });
  for (const [id, g] of Object.entries(GOALS)) take(g.re, () => { if (!out.goals.includes(id)) out.goals.push(id); });
  for (const d of [...new Set(drugs.map(low))].filter(x => x.length > 3).sort((a, b) => b.length - a.length)) if (low(rest).includes(d)) take(new RegExp("(?<![a-z0-9])" + esc(d) + "(?![a-z0-9])", "gi"), () => { if (!out.drugs.includes(d)) out.drugs.push(d); });
  for (let n = 5; n >= 1; n--) { const w = rest.trim().split(/[\s,;?]+/); for (let i = 0; i + n <= w.length; i++) { const p = w.slice(i, i + n).join(" "); if (p.length < 4 || SMALL.has(low(p))) continue; const c = isCountry(p); if (c && c.length) { out.countries.push(...c); rest = rest.replace(new RegExp(esc(p).replace(/ /g, "[\\s,;?]+"), "i"), " "); w.splice(i, n); i--; } } }
  for (const w of rest.split(/[^A-Za-z0-9-]+/)) { const k = low(w).replace(/^-+|-+$/g, ""); if (k.length < 3 || SMALL.has(k) || /^\d+$/.test(k)) continue; if (STEM.test(k) && !NOT_STEM.test(k) && !EVENT_WORD.test(k)) { if (!out.drugs.includes(k)) out.drugs.push(k); } else if (!out.words.includes(k)) out.words.push(k); }
  out.countries = [...new Set(out.countries)]; out.words = out.words.slice(0, 6); return out;
}
const q = s => '"' + String(s).replace(/["\[\]()]/g, " ").replace(/\s+/g, " ").trim() + '"';
export const drugQuery = names => "(" + names.map(n => q(n) + "[tw]").join(" OR ") + ")";
export const countryQuery = words => "(" + words.map(c => q(c) + "[ad]").join(" OR ") + " OR " + words.map(c => q(c) + "[tiab]").join(" OR ") + ")";
export const wordQuery = words => words.map(w => q(w) + "[tw]").join(" AND ");
