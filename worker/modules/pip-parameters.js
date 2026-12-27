// What Pip can filter by, one line per parameter: "Label=other words". Every line is a separate thing Pip can recognise in a request and test an
// article against; other words for the same thing are not counted. It is a list of rules, not a trained model.
//
// The reactions, conditions and findings are ordinary clinical words written for this app. They are not MedDRA terms and must not be used as coding.
// A match means that the title, abstract or index terms mention it: a lead to read, never a finding about a patient.
import { COUNTRY_ROWS, REGIONS, BASIS, placeOf } from "./country.js";

const REACTIONS = {
"Skin":`Rash=skin eruption,exanthema
Maculopapular rash=morbilliform rash
Itching=pruritus,pruritic
Hives=urticaria
Angioedema=facial swelling,lip swelling
Stevens-Johnson syndrome=sjs
Toxic epidermal necrolysis=ten,lyell syndrome
DRESS=drug reaction with eosinophilia,drug rash with eosinophilia
AGEP=acute generalised exanthematous pustulosis,acute generalized exanthematous pustulosis
Fixed drug eruption
Erythema multiforme
Erythema nodosum
Exfoliative dermatitis=erythroderma
Photosensitivity=phototoxicity,photosensitive
Hair loss=alopecia
Skin necrosis
Blisters=bullous,skin blister,blistering
Pemphigoid=bullous pemphigoid
Psoriasis worsening=psoriasiform
Lichenoid eruption=lichenoid
Acne=acneiform
Skin darkening=hyperpigmentation,skin discoloration
Loss of skin colour=vitiligo,hypopigmentation,depigmentation
Excess hair=hirsutism,hypertrichosis
Sweating=hyperhidrosis,diaphoresis
Dry skin=xerosis
Nail changes=onycholysis,nail discoloration
Hand-foot syndrome=palmar plantar erythrodysesthesia
Skin ulcer
Flushing
Eczema=dermatitis,contact dermatitis`,
"Allergy and immune":`Anaphylaxis=anaphylactic shock,anaphylactic reaction,anaphylactoid
Hypersensitivity=allergic reaction,drug allergy
Serum sickness
Drug fever
Kounis syndrome
Cytokine release syndrome=cytokine storm
Immune reconstitution syndrome=iris,immune reconstitution inflammatory syndrome
Drug-induced lupus=lupus like syndrome,lupus erythematosus
Vasculitis=anca associated vasculitis,leukocytoclastic vasculitis
Sarcoid-like reaction=sarcoidosis
Haemophagocytic syndrome=hemophagocytic lymphohistiocytosis,macrophage activation syndrome
Graft versus host disease=gvhd
Transplant rejection=graft rejection
Immunosuppression=immunocompromised
Low immunoglobulins=hypogammaglobulinaemia`,
"Heart":`QT prolongation=prolonged qt,qtc prolongation,long qt
Torsade de pointes=torsades
Ventricular tachycardia
Ventricular fibrillation
Atrial fibrillation=atrial flutter
Bradycardia=slow heart rate
Tachycardia=fast heart rate
Palpitations
Irregular heartbeat=arrhythmia,dysrhythmia
Heart block=atrioventricular block,av block
Bundle branch block
Heart failure=cardiac failure,congestive heart failure
Cardiomyopathy=takotsubo
Myocarditis
Pericarditis
Pericardial effusion=cardiac tamponade
Heart attack=myocardial infarction,acute coronary syndrome
Angina=chest pain
Cardiac arrest=asystole
Cardiogenic shock
Valve disease=valvulopathy
Brugada pattern=brugada syndrome
Cardiotoxicity`,
"Blood vessels":`Low blood pressure=hypotension
Raised blood pressure=hypertension,hypertensive crisis
Orthostatic hypotension=postural hypotension
Fainting=syncope
Shock=circulatory collapse,distributive shock
Deep vein thrombosis=dvt,venous thrombosis
Pulmonary embolism
Venous thromboembolism=vte,thromboembolism
Arterial thrombosis
Limb ischaemia=gangrene,peripheral ischemia
Raynaud phenomenon
Aortic dissection=aortic aneurysm
Capillary leak syndrome
Phlebitis=thrombophlebitis
Vasoplegia=vasoplegic syndrome
Hot flushes=hot flash,vasomotor symptoms`,
"Blood":`Anaemia
Aplastic anaemia=aplastic anemia,bone marrow aplasia
Haemolytic anaemia=haemolysis,hemolysis
Pure red cell aplasia
Megaloblastic anaemia=macrocytosis
Low platelets=thrombocytopenia
Heparin-induced thrombocytopenia
Immune thrombocytopenia=itp
Thrombotic microangiopathy=ttp,thrombotic thrombocytopenic purpura,haemolytic uraemic syndrome
Low neutrophils=neutropenia
Febrile neutropenia
Agranulocytosis
Low white cells=leukopenia,lymphopenia
High white cells=leukocytosis
Eosinophilia=hypereosinophilia
Pancytopenia
Bone marrow suppression=myelosuppression
Methaemoglobinaemia
Clotting disorder=coagulopathy,disseminated intravascular coagulation
Bleeding=haemorrhage
Bruising=ecchymosis,petechiae,purpura
High platelets=thrombocytosis
Myelodysplastic syndrome`,
"Liver and bile":`Liver injury=drug induced liver injury,dili,hepatocellular injury
Hepatotoxicity
Hepatitis=autoimmune hepatitis
Liver failure=hepatic failure,fulminant hepatic failure
Jaundice=hyperbilirubinaemia,icterus
Cholestasis=cholestatic hepatitis
Raised liver enzymes=elevated transaminases,transaminitis,elevated liver enzymes
Cirrhosis=liver fibrosis
Fatty liver=steatosis,steatohepatitis
Hepatic encephalopathy
Sinusoidal obstruction syndrome=veno occlusive disease
Vanishing bile duct syndrome
Gallstones=cholelithiasis,cholecystitis
Portal hypertension
Hepatitis B reactivation=hbv reactivation`,
"Kidney and urinary":`Acute kidney injury=aki,acute renal failure
Kidney failure=renal failure,renal insufficiency
Nephrotoxicity=toxic nephropathy
Interstitial nephritis=tubulointerstitial nephritis
Tubular necrosis=acute tubular necrosis
Fanconi syndrome=renal tubular dysfunction
Renal tubular acidosis
Glomerulonephritis
Nephrotic syndrome=proteinuria
Crystal nephropathy=crystalluria
Kidney stones=nephrolithiasis,urolithiasis
Blood in urine=haematuria
Low urine output=oliguria,anuria
Urinary retention
Urinary incontinence
Diabetes insipidus
Cystitis=haemorrhagic cystitis`,
"Stomach and bowel":`Nausea
Vomiting=emesis
Diarrhoea
Constipation
Abdominal pain=stomach pain
Pancreatitis
Stomach ulcer=peptic ulcer,gastric ulcer
Gastrointestinal bleeding=gi bleeding,melena,gastrointestinal haemorrhage
Bowel perforation=intestinal perforation,gastrointestinal perforation
Bowel obstruction=ileus,intestinal obstruction
Colitis=ischemic colitis
Clostridioides infection=clostridium difficile,clostridioides difficile
Indigestion=dyspepsia,gastritis
Reflux=gastroesophageal reflux,oesophagitis
Difficulty swallowing=dysphagia
Dry mouth=xerostomia
Mouth ulcers=stomatitis,mucositis,oral ulcer
Gum overgrowth=gingival hyperplasia,gingival overgrowth
Taste change=dysgeusia,ageusia
Hiccups=singultus
Slow stomach emptying=gastroparesis
Malabsorption
Loss of appetite=anorexia,decreased appetite
Bloating=flatulence`,
"Brain and nerves":`Seizure=convulsion
Status epilepticus
Encephalopathy
Hyperammonaemic encephalopathy=hyperammonaemia
PRES=posterior reversible encephalopathy syndrome
Neurotoxicity
Stroke=cerebrovascular accident,cerebral infarction,ischemic stroke
Brain haemorrhage=intracranial haemorrhage,intracerebral haemorrhage,subarachnoid haemorrhage
Headache=migraine
Dizziness=light headed
Vertigo
Drowsiness=somnolence,sedation,sleepiness
Coma=loss of consciousness
Tremor
Involuntary movements=dyskinesia,chorea
Tardive dyskinesia
Dystonia=oculogyric crisis
Akathisia=restless legs
Parkinsonism=extrapyramidal symptoms
Muscle jerks=myoclonus
Unsteady gait=ataxia,cerebellar syndrome
Nerve damage=peripheral neuropathy,polyneuropathy
Guillain-Barre syndrome=guillain barre
Numbness=paraesthesia
Memory loss=amnesia,cognitive impairment
Slurred speech=dysarthria
Meningitis=aseptic meningitis
Myasthenia gravis=myasthenic crisis
Serotonin syndrome=serotonin toxicity
Neuroleptic malignant syndrome
Malignant hyperthermia
Raised pressure in the skull=intracranial hypertension,pseudotumor cerebri
Multifocal leukoencephalopathy=progressive multifocal leukoencephalopathy,pml
Demyelination=multiple sclerosis relapse
Spinal haematoma=epidural hematoma
Paralysis=paraplegia,facial palsy`,
"Mind and behaviour":`Depression=depressive symptoms,depressed mood
Suicidal thoughts=suicidal ideation,suicidality
Suicide attempt=attempted suicide
Completed suicide=suicide
Anxiety=panic attack
Agitation=restlessness
Aggression=hostility,irritability
Psychosis=psychotic symptoms
Hallucinations
Delirium=confusion,confusional state
Mania=hypomania
Insomnia=sleeplessness
Nightmares=abnormal dreams,vivid dreams
Sleepwalking=somnambulism,parasomnia
Catatonia
Impulse control disorder=pathological gambling,hypersexuality
Obsessive behaviour=obsessive compulsive symptoms
Apathy=emotional blunting`,
"Muscle, bone and joints":`Rhabdomyolysis
Muscle damage=myopathy,myositis
Muscle pain=myalgia
Necrotising myopathy=immune mediated necrotizing myopathy
Muscle weakness
Joint pain=arthralgia,arthritis
Tendon rupture=tendinitis,tendinopathy
Gout=gouty arthritis
Osteoporosis=bone loss,decreased bone density
Fracture=atypical femoral fracture
Jaw bone necrosis=osteonecrosis of the jaw
Bone death=osteonecrosis,avascular necrosis
Back pain
Compartment syndrome
Muscle cramps=muscle spasm`,
"Lungs and breathing":`Breathlessness=dyspnoea,shortness of breath
Bronchospasm=wheezing
Slow breathing=respiratory depression
Respiratory failure=respiratory arrest
Respiratory distress syndrome=ards
Interstitial lung disease=pneumonitis
Lung fibrosis=pulmonary fibrosis
Pulmonary oedema
Pulmonary hypertension
Eosinophilic pneumonia
Pleural effusion
Coughing blood=haemoptysis
Cough
Laryngospasm=laryngeal edema
Low oxygen=hypoxia,hypoxemia
Aspiration=aspiration pneumonia`,
"Metabolism and hormones":`Low blood sugar=hypoglycaemia
High blood sugar=hyperglycaemia
New-onset diabetes=drug induced diabetes
Ketoacidosis=diabetic ketoacidosis,euglycemic ketoacidosis
Lactic acidosis=hyperlactataemia
Metabolic acidosis
Low sodium=hyponatraemia
SIADH=inappropriate antidiuretic hormone
High sodium=hypernatraemia
Low potassium=hypokalaemia
High potassium=hyperkalaemia
Low calcium=hypocalcaemia
High calcium=hypercalcaemia
Low magnesium=hypomagnesaemia
High magnesium=hypermagnesaemia
Low phosphate=hypophosphataemia
Tumour lysis syndrome
High triglycerides=hypertriglyceridaemia,dyslipidaemia
High uric acid=hyperuricaemia
Vitamin B12 deficiency=cobalamin deficiency
Weight gain
Weight loss
Dehydration
Fluid retention=peripheral edema
Underactive thyroid=hypothyroidism
Overactive thyroid=hyperthyroidism,thyrotoxicosis,thyroiditis
Adrenal insufficiency=adrenal crisis
Cushing syndrome=cushingoid
High prolactin=hyperprolactinaemia,galactorrhea
Hypophysitis=hypopituitarism
Body fat changes=lipodystrophy,lipoatrophy
Porphyria
Hypothermia`,
"Eye":`Vision loss=blindness,visual loss
Blurred vision
Double vision=diplopia
Optic nerve damage=optic neuropathy,optic neuritis
Retinal damage=retinopathy,maculopathy,retinal toxicity
Macular oedema
Retinal vein occlusion=retinal artery occlusion
Glaucoma=angle closure,raised intraocular pressure
Cataract
Uveitis
Conjunctivitis
Dry eye
Corneal damage=keratopathy,keratitis,corneal deposits
Floppy iris syndrome=intraoperative floppy iris
Endophthalmitis
Eyelid drooping=ptosis,blepharospasm`,
"Ear":`Hearing loss=ototoxicity,deafness,sensorineural hearing loss
Ringing in the ears=tinnitus
Balance disorder=vestibular toxicity
Ear pain=otalgia`,
"Reproductive and sexual":`Erectile dysfunction=impotence
Prolonged erection=priapism
Low libido=sexual dysfunction,decreased libido
Infertility=azoospermia,oligospermia
Breast enlargement=gynaecomastia
Menstrual disorder=amenorrhoea,menorrhagia
Uterine bleeding=vaginal bleeding,postpartum haemorrhage
Uterine rupture
Ovarian hyperstimulation=ovarian hyperstimulation syndrome
Vaginal dryness=vaginitis`,
"Pregnancy and newborn":`Miscarriage=spontaneous abortion,pregnancy loss
Stillbirth=foetal death
Premature birth=preterm birth,preterm delivery
Birth defect=congenital malformation,congenital anomaly,teratogenicity
Cleft lip or palate=cleft palate
Neural tube defect=spina bifida
Low birth weight=small for gestational age,foetal growth restriction
Pre-eclampsia=eclampsia
Neonatal withdrawal=neonatal abstinence syndrome
Neonatal jaundice
Floppy infant=neonatal hypotonia
Closing of the ductus=ductus arteriosus
Developmental delay=neurodevelopmental disorder,autism`,
"Infection":`Sepsis=septic shock,septicaemia
Pneumonia
Opportunistic infection=pneumocystis
Fungal infection=candidiasis,aspergillosis,mucormycosis
Shingles=herpes zoster
Tuberculosis reactivation=latent tuberculosis
Cytomegalovirus infection=cmv
Urinary tract infection=pyelonephritis
Skin infection=cellulitis,abscess
Fournier gangrene=necrotizing fasciitis
Endocarditis
Infected implant=device infection,catheter infection`,
"Tumours":`Lymphoma=lymphoproliferative disorder
Leukaemia=acute myeloid leukemia
Skin cancer=melanoma,basal cell carcinoma,squamous cell carcinoma
Breast cancer
Liver tumour=hepatocellular carcinoma,hepatic adenoma
Bladder cancer
Meningioma
Second cancer=second primary malignancy,secondary malignancy
Tumour progression=disease progression,hyperprogression
Kaposi sarcoma`,
"General":`Fever=pyrexia,hyperthermia
Tiredness=fatigue,asthenia,lethargy
Malaise=feeling unwell
Swelling=oedema
Pain
Chills=rigors,shivering
Multi-organ failure=multiple organ failure,multiorgan dysfunction
Withdrawal syndrome=withdrawal symptoms,discontinuation syndrome
Rebound effect=rebound phenomenon
Tolerance=tachyphylaxis
Drug dependence=addiction,physical dependence
Falls=recurrent fall,fall risk,falling
Injection site reaction=injection site pain
Injection site necrosis=nicolau syndrome,embolia cutis medicamentosa
Extravasation=tissue extravasation
Infusion reaction=infusion related reaction
Red man syndrome=vancomycin infusion reaction
Poor wound healing=impaired wound healing`,
};
const FLAT = {
condition:["Conditions treated", `HIV infection=hiv,aids,antiretroviral therapy
Pre-exposure prophylaxis=prep
Hepatitis B=hbv,chronic hepatitis b
Hepatitis C=hcv,chronic hepatitis c
Tuberculosis=tb
Drug-resistant tuberculosis=mdr tb,multidrug resistant tuberculosis
Malaria=plasmodium falciparum
COVID-19=covid,sars cov 2,coronavirus
Influenza=flu
Dengue
Leprosy=hansen disease
Leishmaniasis=kala azar
Worm infection=helminth,schistosomiasis,filariasis
Typhoid=enteric fever
Cholera
Syphilis=neurosyphilis
Gonorrhoea
Herpes simplex=genital herpes
Epilepsy=epileptic
Parkinson disease
Alzheimer disease=dementia
Multiple sclerosis
Schizophrenia
Bipolar disorder
Major depressive disorder
ADHD=attention deficit hyperactivity disorder
Opioid use disorder=opioid addiction
Alcohol use disorder=alcoholism,alcohol dependence
Smoking cessation
Neuropathic pain=trigeminal neuralgia
Chronic pain
Cancer pain
Type 1 diabetes
Type 2 diabetes=type 2 diabetes mellitus,t2dm
Diabetes=diabetic
Obesity=overweight
High cholesterol=hypercholesterolaemia,hyperlipidaemia
Coronary artery disease=ischemic heart disease
Stroke prevention
Pulmonary arterial hypertension=pah
Asthma
COPD=chronic obstructive pulmonary disease
Cystic fibrosis
Allergic rhinitis=hay fever
Rheumatoid arthritis
Psoriatic arthritis
Ankylosing spondylitis=axial spondyloarthritis
Lupus=systemic lupus erythematosus,lupus nephritis
Psoriasis
Atopic dermatitis
Crohn disease
Ulcerative colitis=inflammatory bowel disease
Irritable bowel syndrome
Helicobacter pylori
Osteoarthritis
Chronic kidney disease=ckd
End-stage kidney disease=esrd,end stage renal disease
Enlarged prostate=benign prostatic hyperplasia
Overactive bladder
Endometriosis
Polycystic ovary syndrome=pcos
Menopause=postmenopausal symptoms
Contraception=contraceptive,birth control
Fertility treatment=in vitro fertilization,ovulation induction
Labour induction=induction of labor
Lung cancer=nsclc,non small cell lung cancer
Colorectal cancer=colon cancer
Prostate cancer
Ovarian cancer
Stomach cancer=gastric cancer
Pancreatic cancer
Kidney cancer=renal cell carcinoma
Head and neck cancer
Brain tumour=glioblastoma,glioma
Multiple myeloma=myeloma
Chronic myeloid leukaemia=cml
Acute lymphoblastic leukaemia
Chronic lymphocytic leukaemia=cll
Hodgkin lymphoma
Neuroblastoma
Sickle cell disease=sickle cell anemia
Thalassaemia
Haemophilia
Iron deficiency=iron deficiency anemia
Organ transplant=kidney transplantation,liver transplantation,renal transplant
Stem cell transplant=bone marrow transplantation,hematopoietic stem cell transplantation
Glaucoma treatment=ocular hypertension
Macular degeneration
Infertility treatment
Growth failure=growth hormone deficiency,short stature
Urinary tract infection treatment=bacteriuria
Surgical prophylaxis=surgical site infection
Anaesthesia=general anaesthesia,anesthetic
Spinal anaesthesia=intrathecal anesthesia,epidural analgesia
Nerve block=regional anesthesia,brachial plexus block
Sedation for procedures=procedural sedation,icu sedation
Neonatal sepsis
Acute poisoning=intoxication
Snake bite=envenomation
Cardiac surgery=cardiopulmonary bypass
Caesarean section
Dental treatment=dental procedure,tooth extraction
Vaccination=vaccine,immunization
Insomnia treatment=sleep disorder
Vitamin D deficiency
Thyroid cancer
Hepatic encephalopathy treatment=overt hepatic encephalopathy
Rosacea
Onychomycosis=nail fungus
Scabies=head lice
Kawasaki disease
Wilson disease
Gaucher disease=lysosomal storage disease
Spinal muscular atrophy=muscular dystrophy
Myelofibrosis=polycythemia vera`],
population:["Who the patients are", `Newborns=neonate,neonatal,newborn
Infants=infant,baby
Children=child,paediatric,pediatrics,boy,girl
Adolescents=teenager,adolescent
Adults=adult
Older people=elderly,geriatric,older adult,aged 65
Very old people=octogenarian,nonagenarian,centenarian
Women=female,woman
Men=male,man
Pregnant women=pregnancy,pregnant,gestation
Breastfeeding women=lactation,breast feeding,breastfeeding
First trimester
Second trimester
Third trimester
Fathers' exposure=paternal exposure
Women of childbearing age=childbearing potential
Postmenopausal women=postmenopausal
People with kidney disease=renal impairment
People on dialysis=haemodialysis,peritoneal dialysis
People with liver disease=hepatic impairment
Critically ill patients=critically ill,intensive care,icu
Surgical patients=perioperative,postoperative
Transplant recipients=transplant recipient
Cancer patients=oncology patient
People living with HIV=plwh
Malnourished patients=malnutrition,malnourished
Obese patients=obese
Smokers=smoker,smoking
People who drink heavily=chronic alcohol
People who inject drugs=injection drug user
Healthy volunteers=healthy subject
Preterm infants=preterm,prematurity
Outpatients=outpatient,ambulatory
Hospital inpatients=inpatient
Emergency patients=emergency department
Nursing home residents=nursing home
Prisoners=prisoner
Refugees and migrants=refugee,migrant
Veterans=veteran
Athletes=athlete
Health workers=healthcare worker,health care worker
Poor metabolisers=poor metabolizer,slow acetylator
G6PD deficiency=glucose 6 phosphate dehydrogenase
HLA-B*57:01 carriers=hla b 5701,hla b 57 01
Twins=twin
Animals=rat,mouse,mice,dog,rabbit,animal model
Cell studies=in vitro,cell line`],
route:["Route", `By mouth=oral,orally,oral administration
Intravenous=iv,intravenously
Intravenous bolus=iv bolus,iv push
Intravenous infusion=iv infusion,continuous infusion
Intramuscular=im injection,intramuscularly
Subcutaneous=subcutaneously
Intradermal
Transdermal
On the skin=topical,topically,cutaneous application
Inhaled=inhalation,inhalational
Nebulised=nebulized,nebulization
Nasal=intranasal,intranasally
Under the tongue=sublingual
In the cheek=buccal
Rectal=rectally,per rectum
Vaginal=intravaginal
In the eye=ophthalmic,eye instillation
Into the eyeball=intravitreal,intracameral,subconjunctival
In the ear=otic,intratympanic
Spinal=intrathecal
Epidural
Around a nerve=perineural
Into a joint=intraarticular,intra articular
Into an artery=intraarterial,intra arterial
Into the abdomen=intraperitoneal
Into the bladder=intravesical
Into the bone=intraosseous
Into the chest space=intrapleural
Into the uterus=intrauterine
Into the brain ventricles=intraventricular,intracerebroventricular
Through a feeding tube=nasogastric tube,feeding tube,gastrostomy tube
Local infiltration=wound infiltration
Through the placenta=transplacental,in utero exposure
Through breast milk=breast milk`],
form:["Dosage form", `Tablet
Film-coated tablet=film coated
Extended-release tablet=extended release,sustained release,prolonged release,modified release
Orodispersible tablet=orally disintegrating
Dispersible tablet=dispersible
Chewable tablet=chewable
Effervescent tablet=effervescent
Fixed-dose combination=fixed dose combination,single tablet regimen
Capsule
Oral solution=syrup
Oral suspension
Oral drops
Granules or sachet=sachet,granule
Injection=injectable
Long-acting injection=depot injection,long acting injectable
Liposomal injection=liposomal,liposome
Prefilled syringe=prefilled pen,autoinjector
Vial
Infusion bag=premixed bag
Cream
Ointment
Gel
Lotion
Medicated patch=transdermal patch
Eye drops=eyedrop,ophthalmic solution
Ear drops
Nasal spray
Metered-dose inhaler=inhaler,metered dose inhaler
Dry powder inhaler
Suppository
Pessary
Enema
Implant=subdermal implant
Intrauterine device=iud,intrauterine system
Mouthwash=mouth rinse
Lozenge
Powder for solution=lyophilized powder
Generic product=generic drug,generic substitution,bioequivalence
Biosimilar
Compounded product=compounded,compounding pharmacy
Herbal product=herbal medicine,herbal supplement
Dietary supplement=nutritional supplement`],
study:["Kind of study", `Randomised trial=randomized controlled trial,randomised controlled trial,randomized trial,rct
Double-blind trial=double blind
Open-label trial=open label
Placebo-controlled trial=placebo controlled,placebo
Crossover trial=crossover study
Non-inferiority trial=noninferiority,non inferiority
Pilot study=pilot trial,feasibility study
Phase 1=phase i
Phase 2=phase ii
Phase 3=phase iii
Clinical trial
Cohort study=cohort
Prospective study=prospective
Retrospective study=retrospective,chart review
Case-control study=case control
Cross-sectional study=cross sectional
Observational study=observational
Systematic review
Meta-analysis=meta analysis,pooled analysis
Network meta-analysis
Review article=narrative review,literature review
Guideline=consensus statement,practice guideline
Letter to the editor=correspondence
Editorial=commentary
Survey=questionnaire
Interview study=qualitative study
Disproportionality analysis=disproportionality,reporting odds ratio,signal detection
FAERS study=faers,adverse event reporting system
VigiBase study=vigibase
EudraVigilance study=eudravigilance
Claims database study=claims data,administrative database
Electronic health record study=electronic health record,electronic medical record
Pharmacokinetic study=pharmacokinetics,pharmacokinetic
Population pharmacokinetics=population pk
Bioequivalence study
Dose-finding study=dose escalation,dose ranging
Pharmacogenetic study=pharmacogenomics,pharmacogenetics,polymorphism
Drug interaction study=drug drug interaction
Therapeutic drug monitoring=tdm
Cost study=cost effectiveness
Drug use study=drug utilization,prescribing pattern
Autopsy report=autopsy,postmortem,forensic
Multicentre study=multicenter,multicentre
Single-centre study=single center
Protocol only=study protocol
Machine learning study=machine learning
Assay method=hplc,mass spectrometry,analytical method
Simulation study=modelling study,in silico`],
outcome:["Seriousness and outcome", `Death=died,fatal,fatality,deceased,mortality
Life-threatening=life threatening
Hospital admission=hospitalised,hospitalized,hospitalization,admitted to hospital
Longer hospital stay=prolonged hospitalization
Intensive care needed=icu admission,admitted to the intensive care
Disability=disabled,permanent damage
Needed surgery=surgical intervention
Recovered=recovery,resolved,full recovery,complete resolution
Improving=improved,partial recovery
Not recovered=persisted,unresolved
Recovered with lasting effects=sequelae
Relapse=recurrence,recurred
Unknown outcome=lost to follow up
Discharged home=discharged
Emergency visit=emergency room
Resuscitation=cardiopulmonary resuscitation,resuscitated
Fatal overdose
Sudden death=sudden cardiac death
Treatment stopped for harm=discontinued due to adverse event,treatment discontinuation
Mild reaction=mild adverse
Severe reaction=severe adverse,grade 3,grade 4`],
cause:["Cause and drug history", `Drug stopped=drug withdrawal,discontinued,withdrawal of the drug
Better after stopping=positive dechallenge,dechallenge
Drug given again=rechallenge,reintroduction,re exposure
Came back on rechallenge=positive rechallenge
Dose reduced=dose reduction
Dose increased=dose increase,up titration
Switched drug=switched to,substitution
Naranjo score=naranjo
WHO-UMC assessment=who umc
RUCAM score=rucam
Biopsy-proven=biopsy
Skin test positive=patch test,skin prick test,intradermal test
Lymphocyte transformation test
Genetic risk=hla,genetic susceptibility
Drug interaction=interaction with,cyp3a4 inhibitor
Food interaction=grapefruit juice
Alcohol interaction=disulfiram like
Delayed onset=delayed reaction,late onset
Rapid onset=immediate reaction,within minutes
First dose reaction=first dose,single dose
Long-term use=chronic use,long term therapy
High drug level=supratherapeutic,elevated serum level
Low drug level=subtherapeutic
Class effect=cross reactivity
Dose-dependent=dose related,dose dependent
Idiosyncratic reaction=idiosyncratic
Mechanism explained=mechanism of action`],
special:["Special situations", `Overdose=overdosage,massive ingestion
Accidental exposure=accidental ingestion,unintentional ingestion
Intentional poisoning=deliberate self poisoning,intentional ingestion
Misuse=misused,misusing
Abuse=drug abuse,recreational use
Medication error=dosing error,prescribing error,administration error
Wrong route=wrong route of administration,inadvertent intrathecal
Wrong dose=incorrect dose,tenfold
Wrong drug=look alike sound alike,mix up
Missed doses=nonadherence,non adherence,poor adherence
Occupational exposure=occupationally exposed
Pregnancy exposure=prenatal exposure
Exposure through father=paternal use
Exposure through breast milk
Drug shortage=supply shortage
Quality defect=product quality,contamination,nitrosamine
Counterfeit product=falsified medicine,counterfeit,substandard
Compassionate use=expanded access
Self-medication=self medicated,over the counter
Traditional medicine=ayurvedic,homeopathic
Device problem=device failure,pump malfunction
Transmission of infection by a product=transfusion transmitted
Use beyond the course=prolonged use
Unexpected benefit=beneficial effect
Vaccine failure=breakthrough infection`],
lab:["Tests and findings", `Creatinine=serum creatinine
Kidney function=egfr,glomerular filtration,creatinine clearance
ALT=alanine aminotransferase
AST=aspartate aminotransferase
Alkaline phosphatase=alp
Bilirubin
Gamma-GT=gamma glutamyl transferase
Albumin
Ammonia=serum ammonia
Creatine kinase=ck level,cpk
Troponin
Natriuretic peptide=bnp,nt probnp
Lactate=serum lactate
Lipase=amylase
Haemoglobin level=haemoglobin
Platelet count
White cell count=white blood cell count,leukocyte count
Neutrophil count
Eosinophil count
INR=prothrombin time,international normalized ratio
aPTT=activated partial thromboplastin
D-dimer
Fibrinogen
Sodium level=serum sodium
Potassium level=serum potassium
Calcium level=serum calcium
Magnesium level=serum magnesium
Phosphate level=serum phosphate
Blood glucose=serum glucose,plasma glucose
HbA1c=glycated hemoglobin
Lipid profile=ldl cholesterol,lipid panel
Uric acid level=serum uric acid
Thyroid function=tsh,thyroid stimulating hormone
Cortisol
Prolactin level=serum prolactin
Vitamin B12 level=serum vitamin b12
Folate
Ferritin=serum iron
C-reactive protein=crp
Procalcitonin
Blood culture
Viral load=hiv rna
CD4 count=cd4 cell count
Drug level=serum concentration,plasma concentration,trough level
Tryptase
IgE=immunoglobulin e
Antinuclear antibody=ana positive,antihistone antibody
Complement=c3 c4
Urinalysis=urine analysis
Protein in urine test=urine protein
Lumbar puncture=cerebrospinal fluid
ECG=electrocardiogram,electrocardiography
Echocardiogram=echocardiography,ejection fraction
EEG=electroencephalogram,electroencephalography
MRI=magnetic resonance imaging
CT scan=computed tomography
Ultrasound=ultrasonography
X-ray=chest radiograph,radiography
Endoscopy=colonoscopy,gastroscopy
Liver biopsy
Kidney biopsy=renal biopsy
Skin biopsy
Bone marrow examination=bone marrow biopsy
Angiography=angiogram
Nerve conduction study=electromyography
Bone density scan=dexa
Eye examination=fundoscopy,optical coherence tomography
Hearing test=audiometry`],
treatment:["Treatment given", `Adrenaline=epinephrine
Corticosteroids=corticosteroid,prednisolone,methylprednisolone,dexamethasone,hydrocortisone
Antihistamine given=chlorpheniramine,diphenhydramine
Dialysis=hemodialysis initiated
Blood transfusion=transfusion
Platelet transfusion
Fresh frozen plasma=ffp
Plasma exchange=plasmapheresis
Immunoglobulin=ivig,intravenous immunoglobulin
Activated charcoal=gastric lavage
Acetylcysteine=n acetylcysteine,nac
Naloxone
Flumazenil
Vitamin K=phytomenadione
Protamine
Idarucizumab=andexanet
Glucagon
Intravenous glucose=dextrose
Insulin infusion
Calcium gluconate
Magnesium infusion=intravenous magnesium
Potassium replacement=potassium chloride infusion
Sodium bicarbonate
Hypertonic saline
Intravenous fluids=fluid resuscitation
Vasopressors=vasopressor,noradrenaline,norepinephrine
Inotropes=dobutamine
Atropine
Pacemaker=temporary pacing
Defibrillation=cardioversion
Lipid emulsion=intralipid
Methylene blue
Dantrolene
Bromocriptine
Cyproheptadine
Anticonvulsant given=levetiracetam,lorazepam
Mechanical ventilation=intubated,intubation
Oxygen therapy=supplemental oxygen
ECMO=extracorporeal membrane oxygenation
Growth factor=g csf,filgrastim
Folinic acid=leucovorin
Desensitisation=desensitization
Liver transplant=emergency liver transplantation
Skin graft=debridement
Emollients=wound care
Antibiotics given=broad spectrum antibiotics
Antifungal given=amphotericin
Thrombolysis=alteplase
Anticoagulation given=heparin infusion
Infliximab rescue=tocilizumab
Mesna
Chelation=deferoxamine
Cooling=ice packs
Physiotherapy=rehabilitation
Counselling=psychotherapy`],
};
// Drug classes: read from the words of the article, and from the article's own molecules by the ending or name of the drug.
const CLASSES = `Statins|vastatin$|statin
ACE inhibitors|(?:april|opril)$|angiotensin converting enzyme inhibitor
Angiotensin blockers|sartan$|angiotensin receptor blocker
Beta blockers|(?:olol|carvedilol)$|beta blocker
Calcium channel blockers|(?:dipine|verapamil|diltiazem)$|calcium channel blocker
Thiazide diuretics|(?:thiazide|chlorthalidone|indapamide)$|thiazide
Loop diuretics|(?:furosemide|bumetanide|torsemide|torasemide)$|loop diuretic
Potassium-sparing diuretics|(?:spironolactone|eplerenone|amiloride)$|aldosterone antagonist
SGLT2 inhibitors|gliflozin$|sglt2 inhibitor
DPP-4 inhibitors|gliptin$|dpp 4 inhibitor
GLP-1 agonists|(?:glutide|exenatide|lixisenatide)$|glp 1 receptor agonist
Sulfonylureas|(?:gliclazide|glimepiride|glipizide|glyburide|glibenclamide)$|sulfonylurea
Biguanides|metformin$|biguanide
Glitazones|glitazone$|thiazolidinedione
Insulins|insulin|insulin therapy
Proton pump inhibitors|prazole$|proton pump inhibitor
H2 blockers|(?:famotidine|ranitidine|cimetidine|nizatidine)$|h2 receptor antagonist
Antiemetics|(?:setron|metoclopramide|domperidone)$|antiemetic
Penicillins|cillin$|penicillin
Cephalosporins|^cef|cephalosporin
Carbapenems|penem$|carbapenem
Fluoroquinolones|floxacin$|fluoroquinolone
Macrolides|thromycin$|macrolide
Tetracyclines|cycline$|tetracycline
Aminoglycosides|(?:gentamicin|amikacin|tobramycin|streptomycin|kanamycin)$|aminoglycoside
Glycopeptides|(?:vancomycin|teicoplanin)$|glycopeptide
Oxazolidinones|zolid$|oxazolidinone
Sulfonamides|(?:sulfa|sulfamethoxazole|sulfadiazine|co-trimoxazole)|sulfonamide
Polymyxins|(?:colistin|polymyxin)|polymyxin
Tuberculosis drugs|(?:isoniazid|rifampicin|rifampin|ethambutol|pyrazinamide|bedaquiline|delamanid)|antitubercular
Azole antifungals|conazole$|azole antifungal
Echinocandins|fungin$|echinocandin
Integrase inhibitors|tegravir$|integrase inhibitor
Nucleoside reverse transcriptase inhibitors|(?:abacavir|lamivudine|zidovudine|emtricitabine|stavudine|tenofovir)|nrti
Non-nucleoside reverse transcriptase inhibitors|(?:efavirenz|nevirapine|rilpivirine|etravirine|doravirine)|nnrti
HIV protease inhibitors|(?:lopinavir|ritonavir|darunavir|atazanavir)|protease inhibitor
Hepatitis C antivirals|(?:buvir|asvir|previr)$|direct acting antiviral
Herpes antivirals|ciclovir$|aciclovir,acyclovir
Antimalarials|(?:quine|artemether|artesunate|lumefantrine|atovaquone)|antimalarial
Deworming drugs|(?:bendazole|ivermectin|praziquantel)$|anthelmintic
SSRIs|(?:fluoxetine|sertraline|paroxetine|citalopram|escitalopram|fluvoxamine)$|ssri,selective serotonin reuptake inhibitor
SNRIs|(?:venlafaxine|duloxetine|milnacipran)$|snri
Tricyclic antidepressants|(?:triptyline|imipramine|clomipramine|doxepin)$|tricyclic antidepressant
Antipsychotics|(?:apine|idone|haloperidol|aripiprazole|chlorpromazine)$|antipsychotic,neuroleptic
Benzodiazepines|(?:azepam|azolam|clobazam)$|benzodiazepine
Z-drugs|(?:zolpidem|zopiclone|eszopiclone|zaleplon)$|z drug
Antiepileptics|(?:valpro|carbamazepine|phenytoin|lamotrigine|topiramate|levetiracetam|racetam$)|antiepileptic,anticonvulsant
Gabapentinoids|gabalin$|gabapentin,gabapentinoid
Stimulants|(?:methylphenidate|amphetamine|modafinil)|psychostimulant
Dementia drugs|(?:donepezil|rivastigmine|galantamine|memantine)$|cholinesterase inhibitor
Parkinson drugs|(?:levodopa|carbidopa|pramipexole|ropinirole|rasagiline)|dopamine agonist
Lithium|^lithium|lithium therapy
Opioids|(?:orphine|codone|fentanyl|tramadol|codeine|tapentadol|methadone|buprenorphine)|opioid,opiate
NSAIDs|(?:profen|coxib|diclofenac|naproxen|indomethacin|ketorolac|meloxicam)$|nsaid,nonsteroidal anti inflammatory
Paracetamol products|(?:paracetamol|acetaminophen)|paracetamol toxicity
Triptans|triptan$|triptan
Muscle relaxants|(?:curonium|suxamethonium|succinylcholine|baclofen|tizanidine)|muscle relaxant,neuromuscular blocker
Local anaesthetics|caine$|local anaesthetic
General anaesthetics|(?:propofol|ketamine|etomidate|flurane$|thiopental)|volatile anaesthetic
Alpha-2 agonists|(?:clonidine|medetomidine)$|alpha 2 agonist
Oral anticoagulants|(?:xaban|warfarin|dabigatran|acenocoumarol)|oral anticoagulant,vitamin k antagonist
Heparins|(?:heparin|parin$|fondaparinux)|heparin
Antiplatelets|(?:grel|grelor|aspirin|dipyridamole)$|antiplatelet
Antiarrhythmics|(?:amiodarone|flecainide|sotalol|propafenone|dronedarone)|antiarrhythmic
Digitalis|^digoxin|cardiac glycoside
Nitrates|(?:nitroglycerin|glyceryl trinitrate|isosorbide)|organic nitrate
PDE5 inhibitors|(?:denafil|dalafil)$|phosphodiesterase 5 inhibitor
Alpha blockers|(?:osin)$|alpha blocker
5-alpha reductase inhibitors|steride$|5 alpha reductase inhibitor
Bladder antimuscarinics|(?:solifenacin|tolterodine|oxybutynin|darifenacin)|antimuscarinic,anticholinergic
Systemic corticosteroids|(?:solone|sone|cort)$|glucocorticoid,steroid
Inhaled beta agonists|terol$|beta 2 agonist
Inhaled anticholinergics|tropium$|muscarinic antagonist
Leukotriene blockers|lukast$|leukotriene receptor antagonist
Antihistamines|(?:cetirizine|loratadine|fexofenadine|rupatadine|bilastine)|h1 antihistamine
Bisphosphonates|dron(?:ate|ic acid)$|bisphosphonate
Thyroid hormones|(?:levothyroxine|liothyronine)|thyroid hormone replacement
Antithyroid drugs|(?:methimazole|carbimazole|propylthiouracil)|antithyroid
Hormonal contraceptives|(?:estradiol|gestrel|drospirenone)|oral contraceptive
Uterotonics|(?:oxytocin|carbetocin|misoprostol|carboprost)|uterotonic
Aromatase inhibitors|(?:letrozole|anastrozole|exemestane)|aromatase inhibitor
Antiandrogens|lutamide$|antiandrogen
Alkylating agents|(?:cyclophosphamide|ifosfamide|bendamustine|busulfan|melphalan|temozolomide)|alkylating agent
Platinum drugs|platin$|platinum based
Antimetabolites|(?:methotrexate|fluorouracil|capecitabine|cytarabine|gemcitabine|pemetrexed|azacitidine)|antimetabolite
Taxanes|taxel$|taxane
Anthracyclines|rubicin$|anthracycline
Vinca alkaloids|(?:vincristine|vinblastine|vinorelbine)|vinca alkaloid
Kinase inhibitors|tinib$|tyrosine kinase inhibitor
CDK4/6 inhibitors|ciclib$|cdk4 6 inhibitor
PARP inhibitors|parib$|parp inhibitor
Proteasome inhibitors|zomib$|proteasome inhibitor
Checkpoint inhibitors|(?:lizumab|limab|pembrolizumab|nivolumab|ipilimumab)$|immune checkpoint inhibitor
Immunomodulators|lidomide$|immunomodulatory drug
Monoclonal antibodies|mab$|monoclonal antibody
TNF blockers|(?:infliximab|adalimumab|etanercept|golimumab|certolizumab)|tnf inhibitor,anti tnf
JAK inhibitors|citinib$|jak inhibitor
Calcineurin inhibitors|(?:tacrolimus|ciclosporin|cyclosporine)|calcineurin inhibitor
mTOR inhibitors|(?:sirolimus|everolimus|temsirolimus)|mtor inhibitor
Purine antagonists|(?:azathioprine|mercaptopurine|mycophenol)|thiopurine
Gout drugs|(?:allopurinol|febuxostat|colchicine)|urate lowering
Antirheumatics|(?:hydroxychloroquine|leflunomide|sulfasalazine)|dmard
Retinoids|(?:tretinoin|acitretin)$|retinoid
Vitamins and minerals|(?:^vitamin|folic acid|^iron|calcium|magnesium|zinc)|vitamin supplement
Contrast agents|(?:gado|iohexol|iodixanol|iopamidol)|contrast media,gadolinium
Antidotes|(?:naloxone|flumazenil|sugammadex)|antidote`;
const BASIS_WORDS = { patient:["Country named for the patient", "patient country stated", "country of the patient", "patient's country", "event country stated", "country of the event"], study:["Country named as the study setting", "study country stated", "study setting"], author:["Country from the first author", "author country", "first author country"], coauthor:["Country from a co-author", "co author country"], clue:["Country read from an address", "address clue"], journal:["Only the journal's country is known", "journal country only", "only journal country"], none:["No country found", "country unknown", "unknown country", "no country", "country not known", "country not stated", "without a country"] };
const REGION_WORDS = { "European Union":"eu", "EEA":"european economic area", "Europe":"european countries", "Africa":"african countries", "Sub-Saharan Africa":"subsaharan africa,sub saharan", "ASEAN":"southeast asia,south east asia", "Gulf states":"gcc,gulf countries", "Latin America":"latam", "Middle East":"middle eastern countries", "Asia":"asian countries", "CARICOM":"caribbean community", "Oceania":"australasia", "G7":"g7 countries", "Nordic countries":"scandinavia,nordic", "Baltic states":"baltic", "South Asia":"indian subcontinent", "Balkans":"balkan" };

// ---- the words of a request and of an article are put in one form: no accents, one spelling (oedema and edema), no plural s ----
const flat = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[’']s\b/g, "").replace(/isation/g, "ization").replace(/isations?\b/g, "ization").replace(/([a-z])ised\b/g, "$1ized").replace(/ae(?!r)/g, "e").replace(/oe(?=d|s|t|m|n)/g, "e").replace(/oea/g, "ea").replace(/tumour/g, "tumor").replace(/labour/g, "labor").replace(/colour/g, "color").replace(/centre/g, "center");
const stem = w => w.length > 3 && /[^siu]s$/.test(w) ? w.slice(0, -1) : w, wordsOf = s => (flat(s).match(/[a-z0-9]+/g) || []).map(stem);
const slug = s => flat(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export const FAMILY = { reaction:"Reactions", system:"Body systems", condition:"Conditions treated", population:"Who the patients are", class:"Drug classes", route:"Route", form:"Dosage form", study:"Kind of study", outcome:"Seriousness and outcome", cause:"Cause and drug history", special:"Special situations", lab:"Tests and findings", treatment:"Treatment given", country:"Countries", region:"Regions", basis:"Where the country comes from" };
export const PARAMETERS = [], BY_ID = new Map(); const INDEX = new Map();
const put = (family, label, words, x = {}) => { const p = { id:family + ":" + slug(label), family, label, words, ...x }; if (BY_ID.has(p.id)) throw new Error("Twice: " + p.id); PARAMETERS.push(p); BY_ID.set(p.id, p);
  for (const w of [label, ...words]) { const t = wordsOf(w); if (!t.length) continue; if (!INDEX.has(t[0])) INDEX.set(t[0], []); const l = INDEX.get(t[0]), k = t.join(" "); if (!l.some(e => e.k === k)) l.push({ k, t, p }); } };
const line = l => { const i = l.indexOf("="); return i < 0 ? [l, []] : [l.slice(0, i), l.slice(i + 1).split(",")]; };
for (const [system, text] of Object.entries(REACTIONS)) for (const l of text.split("\n")) { const [label, words] = line(l); put("reaction", label, words, { system }); }
for (const system of Object.keys(REACTIONS)) put("system", system + " reactions", [system + " events", system + " adverse events", ...({ Heart:["cardiac reactions", "cardiac events", "cardiovascular events"], Blood:["haematological events", "blood disorders"], Skin:["skin events", "dermatological events", "cutaneous reactions", "skin problems"], "Liver and bile":["liver events", "hepatic events", "liver reactions", "liver problems"], "Kidney and urinary":["kidney events", "renal events", "kidney reactions", "kidney problems"], "Stomach and bowel":["gastrointestinal events", "gi events"], "Brain and nerves":["neurological events", "nervous system events"], "Mind and behaviour":["psychiatric events", "psychiatric reactions"], "Muscle, bone and joints":["musculoskeletal events"], "Lungs and breathing":["respiratory events", "lung events"], "Metabolism and hormones":["metabolic events", "endocrine events"], Eye:["eye events", "ocular events", "eye problems"], "Allergy and immune":["allergic events", "immune events"], "Blood vessels":["vascular events"] }[system] || [])], { system });
for (const [family, [, text]] of Object.entries(FLAT)) for (const l of text.split("\n")) put(family, ...line(l));
for (const l of CLASSES.split("\n")) { const i = l.indexOf("|"), j = l.lastIndexOf("|"), label = l.slice(0, i), rx = l.slice(i + 1, j), words = l.slice(j + 1); put("class", label, words.split(","), { rx:new RegExp(rx, "i") }); }
for (const c of COUNTRY_ROWS) put("country", c.name, [...c.alias.filter(a => a !== "US"), ...c.people], { place:c.name });
for (const [r, list] of Object.entries(REGIONS)) put("region", r, (REGION_WORDS[r] || "").split(",").filter(Boolean), { places:new Set(list) });
for (const [b, [label, ...words]] of Object.entries(BASIS_WORDS)) put("basis", label, words, { basis:b === "none" ? "" : b });
for (const l of INDEX.values()) l.sort((a, b) => b.t.length - a.t.length);

const SHORT = new Set(["ten", "iri", "prep"]);   // words with an everyday meaning: only as capitals (TEN)
const at = (t, i, l) => { for (const e of l) { let n = 1; while (n < e.t.length && t[i + n] === e.t[n]) n++; if (n === e.t.length) return e; } return null; };
// The parameters a request names. Longest names first; the words used are taken out of the request. One letter wrong is accepted in a word of seven letters or more.
export function readParameters(text, near, skip = () => false) {
  const tok = [...text.matchAll(/[\p{L}\p{N}]+(?:['’]s\b)?/gu)].map(m => ({ w:m[0], at:m.index, end:m.index + m[0].length, k:wordsOf(m[0]) })).filter(x => x.k.length), t = tok.map(x => x.k[0]), hit = []; let rest = text;
  const use = (i, n, p, typo) => { hit.push({ p, at:tok[i].at, end:tok[i + n - 1].end, typo }); for (let j = i; j < i + n; j++) t[j] = "\u0000"; };
  for (let i = 0; i < t.length; i++) { const l = INDEX.get(t[i]), e = l && at(t, i, l); if (!e || (e.t.length === 1 && skip(tok[i].w))) continue; if (e.t.length === 1 && SHORT.has(t[i]) && !/^[A-Z]{2,}$/.test(tok[i].w)) continue; use(i, e.t.length, e.p); i += e.t.length - 1; }
  if (near) for (let i = 0; i < t.length; i++) if (t[i].length >= 7 && !skip(tok[i].w)) { const c = new Set(); for (const [w, l] of INDEX) if (w[0] === t[i][0] && Math.abs(w.length - t[i].length) < 3 && (near(w, t[i]) || near(w, flat(tok[i].w)))) for (const e of l) if (e.t.length === 1) c.add(e.p); if (c.size === 1) use(i, 1, [...c][0], tok[i].w); }
  for (const h of hit.sort((a, b) => b.at - a.at)) rest = rest.slice(0, h.at) + " ".repeat(h.end - h.at) + rest.slice(h.end);
  return { hits:hit.reverse(), rest };
}
// Everything an article mentions, in one pass over its words. "No rash" and "without fever" are not mentions.
const memo = new Map(), NO = new Set(["no", "without", "denied", "denie", "never", "nor", "exclude", "excluded"]);
export function mentions(a) {
  const sig = [String(a.title || "").length, String(a.abstract || "").length, (a.meshTerms || []).length, (a.keywords || []).length, (a.events || []).length].join("|"), old = a.id && memo.get(a.id); if (old && old.sig === sig && old.title === a.title) return old.s;
  const s = new Set(), scan = text => { const t = wordsOf(text); for (let i = 0; i < t.length; i++) { const l = INDEX.get(t[i]); if (!l) continue; const e = at(t, i, l); if (!e || e.p.place || e.p.places || "basis" in e.p) continue; if (e.t.length === 1 && (SHORT.has(t[i]) || t[i] === "iv" || t[i] === "fall")) continue; if (NO.has(t[i - 1]) || (NO.has(t[i - 2]) && !["and", "but"].includes(t[i - 1])) || (t[i - 1] === "of" && t[i - 2] === "absence")) { i += e.t.length - 1; continue; } s.add(e.p.id); if (e.t.length > 1 && INDEX.has(t[i])) for (const x of l) if (x.t.length === 1 && x.p.family === e.p.family) s.add(x.p.id); i += e.t.length - 1; } };
  for (const x of [a.title, a.abstract, ...(a.meshTerms || []), ...(a.keywords || []), ...(a.events || []).map(e => e && e.term)]) if (x) scan(x);
  for (const m of String((a.title || "") + " " + (a.abstract || "")).matchAll(/\b(\d{1,3})[- ](day|week|month|year)s?[- ]old\b/gi)) { const n = Number(m[1]) * { day:1 / 365, week:7 / 365, month:1 / 12, year:1 }[m[2].toLowerCase()]; s.add("population:" + (n < 0.08 ? "newborns" : n < 2 ? "infants" : n < 12 ? "children" : n < 18 ? "adolescents" : n < 65 ? "adults" : "older-people")); if (n >= 80) s.add("population:very-old-people"); }
  if (a.id) { if (memo.size > 60000) memo.clear(); memo.set(a.id, { sig, title:a.title, s }); } return s;
}
export function fits(id, a, molecules = []) {
  const p = BY_ID.get(id); if (!p) return false;
  if (p.place || p.places) { const w = placeOf(a), l = w.b === "journal" ? [] : w.all; return l.some(c => p.place ? c === p.place || (p.place === "Congo" && c === "DR Congo") : p.places.has(c)); }
  if ("basis" in p) return placeOf(a).b === p.basis; if (p.family === "class") return molecules.some(m => p.rx.test(m)) || mentions(a).has(id);
  if (p.family === "system") { for (const x of mentions(a)) if (BY_ID.get(x).system === p.system) return true; return false; }
  return mentions(a).has(id);
}
export const systemOf = term => { const t = wordsOf(term), l = t.length && INDEX.get(t[0]), e = l && at(t, 0, l); return e && e.p.system ? e.p.system : ""; };
export const classesOf = molecules => PARAMETERS.filter(p => p.rx && molecules.some(m => p.rx.test(m))).map(p => p.label);
export const regionOf = country => ["Europe", "Africa", "Latin America", "Caribbean", "North America", "Middle East", "South Asia", "ASEAN", "East Asia", "Central Asia", "Oceania"].find(r => REGIONS[r].includes(country)) || "";
// For the browsing panel: families in reading order, each with its labels.
export const catalogue = () => Object.entries(FAMILY).map(([id, name]) => ({ id, name, items:PARAMETERS.filter(p => p.family === id).map(p => p.label) }));
