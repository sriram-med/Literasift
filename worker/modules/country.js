// A country for every article, with what it rests on. In this order:
//   patient        a case description names it ("a 54-year-old Nigerian man", "a patient from Brazil")
//   study setting  the title or abstract says where the work was done ("at two hospitals in Kenya")
//   author affiliation, co-author affiliation   the last country an affiliation names
//   author address a state, city, institute or e-mail ending in an affiliation that names no country
//   journal        where the journal is published: the weakest, and never shown as the country of the event
// Nothing is stored: it is worked out from what the article already holds, so no record, signature or evidence changes. It decides nothing, and the
// check against a client's MAH countries (mah.js) does not use it.
export const BASIS = { patient:"patient", study:"study setting", author:"author affiliation", coauthor:"co-author affiliation", clue:"author address", journal:"journal" };

// name | ISO code | other names | people. Names are matched with their capital letters, so "turkey", "china" and "polish" are not countries.
const ROWS = `Afghanistan|AF||Afghan
Albania|AL||Albanian
Algeria|DZ|Algérie|Algerian
Andorra|AD||Andorran
Angola|AO||Angolan
Antigua and Barbuda|AG|Antigua & Barbuda,Antigua|Antiguan
Argentina|AR||Argentine,Argentinian,Argentinean
Armenia|AM||Armenian
Aruba|AW||Aruban
Australia|AU||Australian
Austria|AT|Österreich|Austrian
Azerbaijan|AZ||Azerbaijani,Azeri
Bahamas|BS|The Bahamas|Bahamian
Bahrain|BH||Bahraini
Bangladesh|BD||Bangladeshi
Barbados|BB||Barbadian
Belarus|BY||Belarusian
Belgium|BE|Belgique,België|Belgian
Belize|BZ||Belizean
Benin|BJ|Bénin|Beninese
Bermuda|BM||Bermudian
Bhutan|BT||Bhutanese
Bolivia|BO||Bolivian
Bosnia and Herzegovina|BA|Bosnia & Herzegovina,Bosnia-Herzegovina,Bosnia|Bosnian
Botswana|BW||Botswanan
Brazil|BR|Brasil|Brazilian
Brunei|BN|Brunei Darussalam|Bruneian
Bulgaria|BG||Bulgarian
Burkina Faso|BF||Burkinabe
Burundi|BI||Burundian
Cambodia|KH||Cambodian
Cameroon|CM|Cameroun|Cameroonian
Canada|CA||Canadian
Cape Verde|CV|Cabo Verde|Cape Verdean
Cayman Islands|KY||Caymanian
Central African Republic|CF||
Chad|TD||Chadian
Chile|CL||Chilean
China|CN|P.R. China,PR China,P. R. China,People's Republic of China,Peoples Republic of China|Chinese
Colombia|CO||Colombian
Comoros|KM||Comorian
Congo|CG|Republic of the Congo,Republic of Congo,Congo-Brazzaville|Congolese
Costa Rica|CR||Costa Rican
Croatia|HR|Hrvatska|Croatian
Cuba|CU||Cuban
Curacao|CW|Curaçao|
Cyprus|CY||Cypriot
Czech Republic|CZ|Czechia|Czech
Denmark|DK|Danmark|Danish
Djibouti|DJ||Djiboutian
Dominica|DM||
Dominican Republic|DO||
DR Congo|CD|Democratic Republic of the Congo,Democratic Republic of Congo,D.R. Congo,DRC,Congo-Kinshasa|
Ecuador|EC||Ecuadorian
Egypt|EG||Egyptian
El Salvador|SV||Salvadoran
Equatorial Guinea|GQ||
Eritrea|ER||Eritrean
Estonia|EE||Estonian
Eswatini|SZ|Swaziland|Swazi
Ethiopia|ET||Ethiopian
Faroe Islands|FO||Faroese
Fiji|FJ||Fijian
Finland|FI|Suomi|Finnish
France|FR||French
French Guiana|GF||
French Polynesia|PF|Tahiti|
Gabon|GA||Gabonese
Gambia|GM|The Gambia|Gambian
Georgia|GE|Republic of Georgia|
Germany|DE|Deutschland|German
Ghana|GH||Ghanaian
Gibraltar|GI||
Greece|GR|Hellas|Greek
Greenland|GL||Greenlandic
Grenada|GD||Grenadian
Guadeloupe|GP||
Guam|GU||
Guatemala|GT||Guatemalan
Guinea|GN|Republic of Guinea,Guinea-Conakry|Guinean
Guinea-Bissau|GW|Guinea Bissau|
Guyana|GY||Guyanese
Haiti|HT||Haitian
Honduras|HN||Honduran
Hong Kong|HK|Hong Kong SAR,Hongkong|
Hungary|HU||Hungarian
Iceland|IS||Icelandic
India|IN||Indian
Indonesia|ID||Indonesian
Iran|IR|Islamic Republic of Iran|Iranian
Iraq|IQ||Iraqi
Ireland|IE|Republic of Ireland,Éire|Irish
Israel|IL||Israeli
Italy|IT|Italia|Italian
Ivory Coast|CI|Cote d'Ivoire,Côte d'Ivoire,Cote d Ivoire|Ivorian
Jamaica|JM||Jamaican
Japan|JP||Japanese
Jordan|JO|Hashemite Kingdom of Jordan|Jordanian
Kazakhstan|KZ||Kazakh,Kazakhstani
Kenya|KE||Kenyan
Kosovo|XK||Kosovar
Kuwait|KW||Kuwaiti
Kyrgyzstan|KG|Kyrgyz Republic|Kyrgyz
Laos|LA|Lao PDR,Lao People's Democratic Republic|Laotian
Latvia|LV||Latvian
Lebanon|LB||Lebanese
Lesotho|LS||Basotho
Liberia|LR||Liberian
Libya|LY||Libyan
Liechtenstein|LI||
Lithuania|LT||Lithuanian
Luxembourg|LU|Luxemburg|
Macau|MO|Macao,Macau SAR|Macanese
Madagascar|MG||Malagasy
Malawi|MW||Malawian
Malaysia|MY||Malaysian
Maldives|MV||Maldivian
Mali|ML||Malian
Malta|MT||Maltese
Martinique|MQ||
Mauritania|MR||Mauritanian
Mauritius|MU||Mauritian
Mexico|MX|México|Mexican
Moldova|MD|Republic of Moldova|Moldovan
Monaco|MC||
Mongolia|MN||Mongolian
Montenegro|ME||Montenegrin
Montserrat|MS||
Morocco|MA|Maroc|Moroccan
Mozambique|MZ|Moçambique|Mozambican
Myanmar|MM|Burma|Burmese
Namibia|NA||Namibian
Nepal|NP||Nepalese,Nepali
Netherlands|NL|The Netherlands,Holland,Nederland|Dutch
New Caledonia|NC||
New Zealand|NZ|Aotearoa|
Nicaragua|NI||Nicaraguan
Niger|NE||Nigerien
Nigeria|NG||Nigerian
North Korea|KP|Democratic People's Republic of Korea|
North Macedonia|MK|Macedonia,FYROM,Republic of Macedonia|Macedonian
Norway|NO|Norge|Norwegian
Oman|OM|Sultanate of Oman|Omani
Pakistan|PK||Pakistani
Palestine|PS|State of Palestine,Gaza Strip,Gaza,West Bank,Palestinian Territories|Palestinian
Panama|PA|Panamá|Panamanian
Papua New Guinea|PG||
Paraguay|PY||Paraguayan
Peru|PE|Perú|Peruvian
Philippines|PH|The Philippines|Filipino,Philippine
Poland|PL|Polska|Polish
Portugal|PT||Portuguese
Puerto Rico|PR||Puerto Rican
Qatar|QA||Qatari
Reunion|RE|La Réunion,Réunion,Reunion Island|
Romania|RO|România|Romanian
Russia|RU|Russian Federation|Russian
Rwanda|RW||Rwandan
Saint Kitts and Nevis|KN|St Kitts and Nevis,St. Kitts and Nevis,Saint Kitts,St. Kitts|
Saint Lucia|LC|St Lucia,St. Lucia|
Saint Vincent and the Grenadines|VC|St Vincent and the Grenadines,St. Vincent and the Grenadines|
Samoa|WS||Samoan
San Marino|SM||
Sao Tome and Principe|ST|São Tomé and Príncipe|
Saudi Arabia|SA|Kingdom of Saudi Arabia,KSA|Saudi
Senegal|SN|Sénégal|Senegalese
Serbia|RS||Serbian
Seychelles|SC||Seychellois
Sierra Leone|SL||Sierra Leonean
Singapore|SG||Singaporean
Slovakia|SK|Slovak Republic|Slovak
Slovenia|SI||Slovenian
Solomon Islands|SB||
Somalia|SO|Somaliland|Somali
South Africa|ZA|Republic of South Africa,RSA|South African
South Korea|KR|Republic of Korea,Korea|Korean
South Sudan|SS||South Sudanese
Spain|ES|España|Spanish
Sri Lanka|LK||Sri Lankan
Sudan|SD||Sudanese
Suriname|SR|Surinam|Surinamese
Sweden|SE|Sverige|Swedish
Switzerland|CH|Schweiz,Suisse,Svizzera|Swiss
Syria|SY|Syrian Arab Republic|Syrian
Taiwan|TW|Taiwan R.O.C.,Republic of China|Taiwanese
Tajikistan|TJ||Tajik
Tanzania|TZ|United Republic of Tanzania,Zanzibar|Tanzanian
Thailand|TH||Thai
Timor-Leste|TL|East Timor,Timor Leste|Timorese
Togo|TG||Togolese
Tonga|TO||Tongan
Trinidad and Tobago|TT|Trinidad & Tobago,Trinidad|Trinidadian
Tunisia|TN|Tunisie|Tunisian
Turkey|TR|Turkiye,Türkiye|Turkish
Turkmenistan|TM||Turkmen
Uganda|UG||Ugandan
Ukraine|UA||Ukrainian
United Arab Emirates|AE|UAE,U.A.E.|Emirati
United Kingdom|GB|UK,U.K.,England,Scotland,Wales,Northern Ireland,Great Britain|British,Scottish,Welsh
United States|US|USA,U.S.A.,U.S.,US,United States of America|American
Uruguay|UY||Uruguayan
Uzbekistan|UZ||Uzbek
Vanuatu|VU||
Venezuela|VE||Venezuelan
Vietnam|VN|Viet Nam|Vietnamese
Yemen|YE|Republic of Yemen|Yemeni
Zambia|ZM||Zambian
Zimbabwe|ZW||Zimbabwean`;
export const COUNTRY_ROWS = ROWS.split("\n").map(l => { const [name, iso, alias, people] = l.split("|"); return { name, iso, alias:alias ? alias.split(",") : [], people:people ? people.split(",") : [] }; });

// Regions people ask by. Membership as published by each body.
const BY = s => s.split(",");
export const REGIONS = {
  "European Union":BY("Austria,Belgium,Bulgaria,Croatia,Cyprus,Czech Republic,Denmark,Estonia,Finland,France,Germany,Greece,Hungary,Ireland,Italy,Latvia,Lithuania,Luxembourg,Malta,Netherlands,Poland,Portugal,Romania,Slovakia,Slovenia,Spain,Sweden"),
  "Nordic countries":BY("Denmark,Finland,Iceland,Norway,Sweden"), "Baltic states":BY("Estonia,Latvia,Lithuania"), "Benelux":BY("Belgium,Netherlands,Luxembourg"), "Balkans":BY("Albania,Bosnia and Herzegovina,Bulgaria,Croatia,Greece,Kosovo,Montenegro,North Macedonia,Romania,Serbia,Slovenia"),
  "North Africa":BY("Algeria,Egypt,Libya,Morocco,Sudan,Tunisia"),
  "West Africa":BY("Benin,Burkina Faso,Cape Verde,Gambia,Ghana,Guinea,Guinea-Bissau,Ivory Coast,Liberia,Mali,Mauritania,Niger,Nigeria,Senegal,Sierra Leone,Togo"),
  "East Africa":BY("Burundi,Comoros,Djibouti,Eritrea,Ethiopia,Kenya,Madagascar,Mauritius,Rwanda,Seychelles,Somalia,South Sudan,Tanzania,Uganda"),
  "Central Africa":BY("Cameroon,Central African Republic,Chad,Congo,DR Congo,Equatorial Guinea,Gabon,Sao Tome and Principe"),
  "Southern Africa":BY("Angola,Botswana,Eswatini,Lesotho,Malawi,Mozambique,Namibia,South Africa,Zambia,Zimbabwe"),
  "South Asia":BY("Afghanistan,Bangladesh,Bhutan,India,Maldives,Nepal,Pakistan,Sri Lanka"), "ASEAN":BY("Brunei,Cambodia,Indonesia,Laos,Malaysia,Myanmar,Philippines,Singapore,Thailand,Vietnam,Timor-Leste"),
  "East Asia":BY("China,Hong Kong,Japan,Macau,Mongolia,North Korea,South Korea,Taiwan"), "Central Asia":BY("Kazakhstan,Kyrgyzstan,Tajikistan,Turkmenistan,Uzbekistan"),
  "Gulf states":BY("Bahrain,Kuwait,Oman,Qatar,Saudi Arabia,United Arab Emirates"), "Middle East":BY("Bahrain,Cyprus,Egypt,Iran,Iraq,Israel,Jordan,Kuwait,Lebanon,Oman,Palestine,Qatar,Saudi Arabia,Syria,Turkey,United Arab Emirates,Yemen"),
  "North America":BY("Canada,Mexico,United States"), "Central America":BY("Belize,Costa Rica,El Salvador,Guatemala,Honduras,Nicaragua,Panama"),
  "South America":BY("Argentina,Bolivia,Brazil,Chile,Colombia,Ecuador,French Guiana,Guyana,Paraguay,Peru,Suriname,Uruguay,Venezuela"),
  "Caribbean":BY("Antigua and Barbuda,Aruba,Bahamas,Barbados,Cayman Islands,Cuba,Curacao,Dominica,Dominican Republic,Grenada,Guadeloupe,Haiti,Jamaica,Martinique,Montserrat,Puerto Rico,Saint Kitts and Nevis,Saint Lucia,Saint Vincent and the Grenadines,Trinidad and Tobago"),
  "CARICOM":BY("Antigua and Barbuda,Bahamas,Barbados,Belize,Dominica,Grenada,Guyana,Haiti,Jamaica,Montserrat,Saint Kitts and Nevis,Saint Lucia,Saint Vincent and the Grenadines,Suriname,Trinidad and Tobago"),
  "Oceania":BY("Australia,Fiji,French Polynesia,Guam,New Caledonia,New Zealand,Papua New Guinea,Samoa,Solomon Islands,Tonga,Vanuatu"),
  "G7":BY("Canada,France,Germany,Italy,Japan,United Kingdom,United States"),
};
const join = (...k) => [...new Set(k.flatMap(x => REGIONS[x]))];
REGIONS["EEA"] = [...REGIONS["European Union"], "Iceland", "Liechtenstein", "Norway"];
REGIONS["Europe"] = [...new Set([...REGIONS.EEA, ...REGIONS.Balkans, ...BY("Andorra,Belarus,Faroe Islands,Gibraltar,Moldova,Monaco,Russia,San Marino,Switzerland,Ukraine,United Kingdom")])];
REGIONS["Sub-Saharan Africa"] = join("West Africa", "East Africa", "Central Africa", "Southern Africa"); REGIONS["Africa"] = [...new Set([...REGIONS["Sub-Saharan Africa"], ...REGIONS["North Africa"]])];
REGIONS["Asia"] = [...join("South Asia", "ASEAN", "East Asia", "Central Asia", "Gulf states"), ...BY("Armenia,Azerbaijan,Georgia,Iran,Iraq,Israel,Jordan,Lebanon,Palestine,Syria,Turkey,Yemen")];
REGIONS["Latin America"] = [...join("Central America", "South America"), "Mexico", "Cuba", "Dominican Republic", "Puerto Rico", "Haiti"];

// Affiliations that name no country. Only places and institutes that point to one country; doubtful ones (Birmingham, Cambridge, Victoria, Punjab) are left out.
const CLUES = {
  "United States":"Alabama,Alaska,Arizona,Arkansas,California,Colorado,Connecticut,Delaware,Florida,Hawaii,Idaho,Illinois,Indiana,Iowa,Kansas,Kentucky,Louisiana,Maine,Maryland,Massachusetts,Michigan,Minnesota,Mississippi,Missouri,Montana,Nebraska,Nevada,New Hampshire,New Jersey,New Mexico,New York,North Carolina,North Dakota,Ohio,Oklahoma,Oregon,Pennsylvania,Rhode Island,South Carolina,South Dakota,Tennessee,Texas,Utah,Vermont,Virginia,Wisconsin,Wyoming,Boston,Chicago,Philadelphia,Houston,Los Angeles,San Francisco,San Diego,Seattle,Atlanta,Baltimore,Cleveland,Pittsburgh,Detroit,St. Louis,Saint Louis,Nashville,Denver,Dallas,Miami,Cincinnati,Milwaukee,Minneapolis,Memphis,Newark,Bethesda,Mayo Clinic,Johns Hopkins,Harvard,Yale,Stanford,Emory,NIH",
  "Canada":"Ontario,Quebec,Québec,British Columbia,Alberta,Manitoba,Saskatchewan,Nova Scotia,Newfoundland,New Brunswick,Toronto,Montreal,Montréal,Vancouver,Calgary,Ottawa,Edmonton,Winnipeg,McGill,McMaster",
  "United Kingdom":"NHS,Manchester,Edinburgh,Glasgow,Liverpool,Leeds,Sheffield,Nottingham,Leicester,Bristol,Cardiff,Belfast,Aberdeen,Dundee,Newcastle upon Tyne,Southampton,Oxford,King's College London,University College London,Imperial College",
  "India":"Maharashtra,Tamil Nadu,Kerala,Karnataka,Gujarat,Uttar Pradesh,Madhya Pradesh,Andhra Pradesh,Telangana,West Bengal,Rajasthan,Haryana,Odisha,Assam,Bihar,Jharkhand,Chhattisgarh,Uttarakhand,Himachal Pradesh,New Delhi,Delhi,Mumbai,Chennai,Kolkata,Bengaluru,Bangalore,Hyderabad Telangana,Pune,Ahmedabad,Lucknow,Chandigarh,Vellore,Puducherry,Pondicherry,Jaipur,Kochi,Manipal,Mysuru,Nagpur,AIIMS,PGIMER,JIPMER,Rishikesh",
  "China":"Beijing,Shanghai,Guangzhou,Shenzhen,Wuhan,Chengdu,Chongqing,Hangzhou,Nanjing,Xi'an,Tianjin,Jinan,Qingdao,Zhengzhou,Changsha,Shenyang,Harbin,Dalian,Hefei,Kunming,Guangdong,Zhejiang,Jiangsu,Shandong,Sichuan,Hubei,Hunan,Henan,Hebei,Fujian,Anhui,Liaoning,Yunnan,Guangxi,Jiangxi,Shanxi,Shaanxi,Jilin,Heilongjiang,Guizhou,Xinjiang",
  "Japan":"Tokyo,Osaka,Kyoto,Yokohama,Nagoya,Sapporo,Fukuoka,Kobe,Hiroshima,Sendai,Okayama,Chiba,Saitama,Kanagawa,Niigata,Kumamoto,Nagasaki,Hokkaido,Okinawa,Tsukuba,Shizuoka",
  "South Korea":"Seoul,Busan,Incheon,Daegu,Daejeon,Gwangju,Suwon,Seongnam", "Taiwan":"Taipei,Taichung,Kaohsiung,Tainan,Taoyuan,Hsinchu", "Thailand":"Bangkok,Chiang Mai,Khon Kaen,Songkhla,Mahidol,Chulalongkorn", "Malaysia":"Kuala Lumpur,Penang,Selangor,Johor,Kelantan,Sabah,Sarawak,Putrajaya", "Indonesia":"Jakarta,Surabaya,Bandung,Yogyakarta,Semarang,Bali,Makassar",
  "Vietnam":"Hanoi,Ho Chi Minh City,Ho Chi Minh,Da Nang,Hue University", "Philippines":"Manila,Quezon City,Cebu,Davao", "Pakistan":"Karachi,Lahore,Islamabad,Rawalpindi,Peshawar,Faisalabad,Multan,Quetta,Aga Khan University", "Bangladesh":"Dhaka,Chittagong,Chattogram,Sylhet,Rajshahi", "Sri Lanka":"Colombo,Kandy,Peradeniya,Galle,Jaffna", "Nepal":"Kathmandu,Pokhara,Dharan,Lalitpur,Chitwan", "Myanmar":"Yangon,Mandalay", "Cambodia":"Phnom Penh,Siem Reap",
  "Australia":"New South Wales,Queensland,South Australia,Western Australia,Tasmania,Sydney,Melbourne,Brisbane,Adelaide,Perth,Canberra,Hobart,Monash", "New Zealand":"Auckland,Christchurch,Dunedin,Waikato,Otago",
  "Germany":"Berlin,Munich,München,Hamburg,Heidelberg,Frankfurt,Cologne,Köln,Düsseldorf,Stuttgart,Leipzig,Dresden,Freiburg,Tübingen,Göttingen,Hannover,Würzburg,Bavaria,Charité,Mainz,Kiel,Bonn", "France":"Paris,Lyon,Marseille,Toulouse,Bordeaux,Lille,Nantes,Strasbourg,Montpellier,Rennes,Grenoble,Nice,INSERM,CNRS,Assistance Publique", "Italy":"Rome,Roma,Milan,Milano,Naples,Napoli,Turin,Torino,Bologna,Florence,Firenze,Padua,Padova,Genoa,Genova,Pisa,Bari,Catania,Palermo,Verona,Pavia,Siena,Perugia,Modena,Parma",
  "Spain":"Madrid,Barcelona,Seville,Sevilla,Bilbao,Zaragoza,Málaga,Malaga,Alicante,Murcia,Salamanca,Santiago de Compostela,Catalonia,Andalusia,Galicia", "Portugal":"Lisbon,Lisboa,Porto,Coimbra,Braga", "Netherlands":"Amsterdam,Rotterdam,Utrecht,Leiden,Groningen,Maastricht,Nijmegen,Eindhoven,Erasmus MC", "Belgium":"Brussels,Bruxelles,Leuven,Ghent,Gent,Antwerp,Liège", "Switzerland":"Zurich,Zürich,Geneva,Genève,Basel,Bern,Lausanne,St. Gallen", "Austria":"Vienna,Wien,Graz,Innsbruck,Salzburg,Linz",
  "Sweden":"Stockholm,Gothenburg,Göteborg,Uppsala,Lund,Malmö,Umeå,Linköping,Karolinska", "Denmark":"Copenhagen,København,Aarhus,Odense,Aalborg,Rigshospitalet", "Norway":"Oslo,Trondheim,Tromsø,Stavanger", "Finland":"Helsinki,Turku,Tampere,Oulu,Kuopio", "Ireland":"Dublin,Galway,Limerick,Cork University Hospital", "Poland":"Warsaw,Warszawa,Krakow,Kraków,Lodz,Łódź,Wroclaw,Wrocław,Poznan,Poznań,Gdansk,Gdańsk,Katowice,Lublin", "Czech Republic":"Prague,Praha,Brno,Olomouc", "Hungary":"Budapest,Debrecen,Szeged,Semmelweis", "Romania":"Bucharest,Cluj-Napoca,Iasi,Iași,Timisoara,Timișoara,Craiova", "Bulgaria":"Sofia,Plovdiv,Varna", "Greece":"Athens Greece,Thessaloniki,Patras,Heraklion,Ioannina,Larissa,Piraeus", "Serbia":"Belgrade,Novi Sad,Nis", "Croatia":"Zagreb,Rijeka,Osijek", "Slovenia":"Ljubljana,Maribor", "Slovakia":"Bratislava,Kosice",
  "Turkey":"Istanbul,İstanbul,Ankara,Izmir,İzmir,Antalya,Bursa,Konya,Gaziantep,Erzurum,Kayseri,Hacettepe", "Iran":"Tehran,Shiraz,Mashhad,Isfahan,Tabriz,Kerman,Ahvaz,Kermanshah", "Iraq":"Baghdad,Basra,Basrah,Mosul,Erbil,Sulaymaniyah", "Israel":"Tel Aviv,Tel-Aviv,Jerusalem,Haifa,Beer Sheva,Beer-Sheva,Petah Tikva,Hadassah,Rambam,Sheba Medical", "Saudi Arabia":"Riyadh,Jeddah,Dammam,Makkah,Mecca,Medina Saudi,Al-Ahsa,Abha", "United Arab Emirates":"Dubai,Abu Dhabi,Sharjah,Al Ain,Ajman", "Qatar":"Doha,Hamad Medical Corporation", "Kuwait":"Safat", "Oman":"Muscat,Sultan Qaboos", "Bahrain":"Manama", "Jordan":"Amman,Irbid", "Lebanon":"Beirut,American University of Beirut", "Syria":"Damascus,Aleppo,Latakia", "Yemen":"Sanaa,Sana'a", "Georgia":"Tbilisi,Batumi,Kutaisi",
  "Egypt":"Cairo,Alexandria University,Ain Shams,Mansoura,Assiut,Tanta,Zagazig,Giza,Benha,Beni-Suef,Minia", "Nigeria":"Lagos,Ibadan,Abuja,Kano,Enugu,Ilorin,Nsukka,Port Harcourt,Ile-Ife,Maiduguri", "Kenya":"Nairobi,Mombasa,Kisumu,Eldoret,Kilifi", "Uganda":"Kampala,Mbarara,Makerere,Gulu", "Tanzania":"Dar es Salaam,Mwanza,Dodoma,Moshi,Muhimbili,Ifakara", "Ethiopia":"Addis Ababa,Gondar,Jimma,Mekelle,Hawassa,Bahir Dar,Haramaya", "Ghana":"Accra,Kumasi,Tamale,Cape Coast", "South Africa":"Cape Town,Johannesburg,Durban,Pretoria,Stellenbosch,Witwatersrand,KwaZulu-Natal,Bloemfontein,Groote Schuur", "Zimbabwe":"Harare,Bulawayo", "Zambia":"Lusaka,Ndola", "Malawi":"Lilongwe,Blantyre", "Mozambique":"Maputo,Manhiça", "Rwanda":"Kigali", "Cameroon":"Yaounde,Yaoundé,Douala", "Senegal":"Dakar", "Ivory Coast":"Abidjan", "Burkina Faso":"Ouagadougou,Bobo-Dioulasso", "Mali":"Bamako", "Niger":"Niamey", "Chad":"N'Djamena", "Benin":"Cotonou", "Togo":"Lomé", "Guinea":"Conakry", "Sierra Leone":"Freetown", "Liberia":"Monrovia", "Gambia":"Banjul,Fajara", "Gabon":"Libreville,Lambaréné", "DR Congo":"Kinshasa,Lubumbashi,Goma", "Congo":"Brazzaville", "Angola":"Luanda", "Namibia":"Windhoek", "Botswana":"Gaborone", "Sudan":"Khartoum,Omdurman", "Morocco":"Casablanca,Rabat,Marrakech,Fez,Fes", "Tunisia":"Tunis,Sfax,Sousse,Monastir", "Algeria":"Algiers,Oran,Constantine", "Libya":"Tripoli Libya,Benghazi", "Madagascar":"Antananarivo",
  "Brazil":"São Paulo,Sao Paulo,Rio de Janeiro,Belo Horizonte,Porto Alegre,Curitiba,Salvador Bahia,Brasília,Recife,Fortaleza,Campinas,Ribeirão Preto,Minas Gerais,Paraná,Rio Grande do Sul", "Mexico":"Mexico City,Ciudad de México,Guadalajara,Monterrey,Puebla,Jalisco,Nuevo León", "Argentina":"Buenos Aires,Rosario,La Plata,Mendoza", "Chile":"Santiago de Chile,Concepción,Valparaíso,Temuco", "Colombia":"Bogota,Bogotá,Medellin,Medellín,Cali,Barranquilla,Bucaramanga", "Peru":"Lima,Arequipa,Cusco,Iquitos,Cayetano Heredia", "Ecuador":"Quito,Guayaquil,Cuenca", "Venezuela":"Caracas,Maracaibo", "Uruguay":"Montevideo", "Paraguay":"Asunción,Asuncion", "Cuba":"Havana,La Habana",
  "Russia":"Moscow,Saint Petersburg,St. Petersburg,Novosibirsk,Kazan,Tomsk", "Ukraine":"Kyiv,Kiev,Kharkiv,Lviv,Odesa,Dnipro", "Belarus":"Minsk", "Kazakhstan":"Almaty,Astana,Nur-Sultan,Karaganda", "Uzbekistan":"Tashkent,Samarkand", "Kyrgyzstan":"Bishkek", "Armenia":"Yerevan", "Azerbaijan":"Baku", "Moldova":"Chisinau,Chișinău", "Latvia":"Riga", "Lithuania":"Vilnius,Kaunas", "Estonia":"Tallinn,Tartu", "Iceland":"Reykjavik", "Mongolia":"Ulaanbaatar,Ulan Bator", "North Macedonia":"Skopje", "Albania":"Tirana", "Bosnia and Herzegovina":"Sarajevo,Banja Luka", "Kosovo":"Pristina,Prishtina", "Cyprus":"Nicosia,Limassol", "Malta":"Msida", "Jamaica":"Mona Jamaica", "Fiji":"Suva", "Papua New Guinea":"Port Moresby,Goroka",
};
// Two-letter US state codes: with a ZIP code all of them; without one only those that are not also a province or a country elsewhere.
const ZIP = /,\s*(?:A[LKZR]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])\s+\d{5}\b/, BARE = /,\s*(?:AK|AZ|FL|GA|HI|IL|IA|KS|KY|MD|MA|NH|NJ|NY|NC|OH|OK|TX|UT|WI|WV|DC)(?=[\s.,;]*$|\.\s)/;
// Country endings that companies elsewhere use too say nothing about a place.
const LOOSE_TLD = new Set(["co", "io", "ai", "me", "tv", "cc", "eu", "ws", "fm", "la", "ly", "to", "st"]);
// Names that sit inside other names and phrases, removed before reading.
const PHRASES = /\b(?:Beth[ -]Israel|Congo[ -][Rr]ed|Jamaica (?:Plain|Hospital|Bay|Queens)|Guinea[ -][Pp]igs?|Niger (?:Delta|State)|Lebanon(?=,? (?:NH|New Hampshire|PA|TN|OR)\b)|Peru(?=,? (?:IL|IN|NY|Illinois|Indiana)\b)|(?:African|Latin|Asian|Native|South|North|Central|Mexican)[ -]American|West Indian|American Indian|Indian Ocean|German [Mm]easles|French [Pp]olynesia Fever|Spanish [Ff]lu|Japanese [Ee]ncephalitis|Chinese [Hh]amsters?|(?:traditional )?Chinese (?:[Hh]erbal\s)?(?:[Mm]edicines?|[Hh]erb(?:s|al)?)|American (?:Society|College|Academy|Heart|Diabetes|Thoracic|Psychiatric|Medical|Association|Board|[Gg]inseng|[Tt]rypanosomiasis)|British (?:Society|Association|National Formulary)|European (?:and|or) American|Malta [Ff]ever|Oman[ -]?Reiter)\b/g;
const NAME = new Map(), PEOPLE = new Map(), CLUE = new Map(), ISO = new Map();
for (const c of COUNTRY_ROWS) { ISO.set(c.iso.toLowerCase(), c.name); for (const n of [c.name, ...c.alias]) { NAME.set(n, c.name); if (!/\./.test(n) && n.length > 3) NAME.set(n.toUpperCase(), c.name); } for (const p of c.people) PEOPLE.set(p, c.name); }
ISO.set("uk", "United Kingdom"); for (const [c, l] of Object.entries(CLUES)) for (const w of l.split(",")) CLUE.set(w, c);
NAME.set("New Mexico", "United States");
// Names begin with a capital letter, so only words that do are looked up, by their first word, longest name first.
const finder = map => { const by = new Map(); for (const [n, c] of map) { const k = /^[\p{L}\p{N}]+/u.exec(n)[0]; if (!by.has(k)) by.set(k, []); by.get(k).push([n, c]); } for (const l of by.values()) l.sort((x, y) => y[0].length - x[0].length);
  return text => { const out = []; let end = 0; for (const m of text.matchAll(/(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}]*/gu)) { const l = m.index >= end && by.get(m[0]); if (!l) continue; for (const [w, c] of l) if (text.startsWith(w, m.index) && !/[\p{L}\p{N}]/u.test(text[m.index + w.length] || " ")) { out.push({ w, c, at:m.index }); end = m.index + w.length; break; } } return out; }; };
const findName = finder(NAME), findPeople = finder(PEOPLE), findClue = finder(CLUE);
const WHO = "(?:men|man|wom[ae]n|males?|females?|patients?|boys?|girls?|child(?:ren)?|infants?|neonates?|newborns?|adults?|adolescents?|teenagers?|youths?|mothers?|veterans?|populations?|cohorts?|subjects?|participants?|volunteers?|individuals|people|persons?|hospitals?|cent(?:er|re)s?|famil(?:y|ies)|case|cases|registr(?:y|ies)|pharmacovigilance|nurse|farmer|worker|traveller|traveler|immigrant|migrant)";
const WHOM = new RegExp("^[- ](?:[a-z]+[- ]){0,3}" + WHO + "\\b"), peopleIn = s => findPeople(s).filter(m => WHOM.test(s.slice(m.at + m.w.length, m.at + m.w.length + 60)));
const CASE = /\b(?:patients?|man|woman|boy|girl|male|female|child|infant|neonate|newborn|toddler|adolescent|case|year[- ]old|admitted|presented)\b/i, STUDY = /\b(?:stud(?:y|ies|ied)|hospitals?|cent(?:er|re)s?|clinics?|conducted|performed|carried out|recruit\w*|enrol\w*|patients|participants|cohort|surve(?:y|ys|yed)|trial|cases|reported from|outbreak|database|registry|data from|children|women|adults|population|setting|pharmacovigilance|treated|residents?|living)\b/i;
// "approved in Japan" says where a drug is sold, not where anyone was treated.
const TRADE = /\b(?:approv\w*|licen[cs]\w*|market\w*|availab\w*|authori[sz]\w*|registered|manufactur\w*|produced|imported|exported|sold|patent\w*|guidelines?|recommended|banned|withdrawn|unlike|compared (?:with|to)|companies|company|made)\b[^.;]{0,40}$/i, LEAD = /\b(?:in|from|of|at|to|across|throughout|within|between|and|,)\s+(?:the\s+|rural\s+|urban\s+|(?:north|south|east|west|central)(?:ern|-?east(?:ern)?|-?west(?:ern)?)?\s+|[A-Z][\p{L}-]+,\s+){0,3}$/iu;
const ONE = /\b(?:\d{1,3}[- ]year[- ]old|an? [^.]{0,40}\b(?:man|woman|boy|girl|patient|infant|child|neonate)\b|case report)\b/i;
const tidy = s => String(s || "").replace(/[\u2018\u2019\u02bc`]/g, "'").replace(PHRASES, m => " ".repeat(m.length));
// Georgia is a US state in most affiliations; it is the country only with a sign of it.
const georgia = text => /\b(?:Tbilisi|Batumi|Kutaisi|Republic of Georgia|Georgian)\b/.test(text);
const namesIn = text => findName(text).filter(m => m.c !== "Georgia" || georgia(text)).filter(m => !(m.w === "US" && /\d\s*$/.test(text.slice(0, m.at))));

// One affiliation: its last country ("Beth Israel, Boston, USA"); otherwise an address clue; otherwise the ending of an e-mail address.
export function fromAffiliation(raw) {
  const text = tidy(raw), mail = [...text.matchAll(/@[\w.-]+\.([a-z]{2,4})\b/gi)].map(m => m[1].toLowerCase()), bare = text.replace(/\S+@\S+/g, " "), n = namesIn(bare);
  if (n.length) { const last = n[n.length - 1].c; return { c:last === "China" && n.some(x => ["Hong Kong", "Macau", "Taiwan"].includes(x.c)) ? n.find(x => ["Hong Kong", "Macau", "Taiwan"].includes(x.c)).c : last, sure:true }; }
  if (/\bGeorgia\b/.test(bare)) return { c:"United States", sure:false }; const k = findClue(bare); if (k.length) return { c:k[k.length - 1].c, sure:false };
  if (ZIP.test(bare) || BARE.test(bare)) return { c:"United States", sure:false };
  for (const t of mail) if (ISO.has(t) && !LOOSE_TLD.has(t)) return { c:ISO.get(t), sure:false }; if (mail.some(t => t === "edu" || t === "gov")) return { c:"United States", sure:false };
  return null;
}
// The patient's or the study's country, with the sentence that says so.
function fromText(title, abstract) {
  let study = null; const parts = [tidy(title), ...tidy(abstract).split(/(?<=[.!?])\s+(?=[A-Z])/)];
  for (let i = 0; i < parts.length; i++) { const s = parts[i]; if (!s) continue; const say = c => ({ c, t:s.replace(/\s+/g, " ").trim().slice(0, 200) }), one = ONE.test(s);
    for (const m of peopleIn(s)) { if (one && CASE.test(s)) return { patient:say(m.c) }; study ||= say(m.c); }
    const names = namesIn(s); if (!names.length) continue;
    for (const m of names) { const before = s.slice(Math.max(0, m.at - 70), m.at); if (!LEAD.test(before) || TRADE.test(before)) continue; if (one && CASE.test(s)) return { patient:say(m.c) }; if (!i || STUDY.test(s)) study ||= say(m.c); } }
  return { study };
}
// The full text. It also talks about other people's patients, and the reference marks are not always kept, so only the article's own
// parts are read (case, methods, results, ethics), never the introduction or the discussion, and nothing in a review.
// Without headings a sentence must say itself that it is about this article.
export const TEXT_PLACE_VERSION = 1;
const OTHER_PART = /\b(?:introduction|background|discussion|conclusions?|comments?|literature|previous|references|bibliography|acknowledge?ments?|funding|conflicts?|competing|contributions?|limitations?|abbreviations|supplement\w*|appendix|abstract|summary|keywords?|key words)\b/i;
const OWN_PART = /\b(?:methods?|methodology|materials?|patients?|participants?|subjects?|cases?|presentation|setting|study (?:design|population|area|site|period)|results?|findings|ethic\w*|data (?:source|collection)s?|population|informed consent)\b/i;
const HEADING = /^[ \t]*(?:(?:\d{1,2}|[IVX]{1,4})(?:\.\d{1,2})*[.)]?[ \t]+)?((?:abstract|summary|key ?words|introduction|background|literature review|review of (?:the )?literature|(?:patients?|materials?|subjects?|participants?)(?: and|,| &)? methods?|methods?(?: and (?:materials?|patients?|subjects?))?|methodology|study (?:design|population|area|site|setting)(?: and \w+)?|setting|participants|patients|case(?: (?:reports?|presentations?|descriptions?|history|series|study))?(?: \d)?|clinical (?:case|presentation)|results?(?: and discussion)?|findings|discussion(?: and conclusions?)?|comments?|conclusions?|limitations?|references|bibliography|acknowledge?ments?|funding|conflicts? of interests?|competing interests?|(?:authors?'? )?contributions?|ethic\w*(?: (?:approval|statement|considerations?|declarations?))?(?: and (?:informed )?consent[\w ]*)?|informed consent))[ \t]*[.:]?[ \t]*$/gimu;
const CITED = /\bet al\b|\[\d{1,3}(?:\s*[,\u2013-]\s*\d{1,3})*\]|\([^()]{2,60},? (?:19|20)\d\d[a-z]?\)|\b(?:previous(?:ly)?|earlier|other|another|similar|several|prior|published|literature|reported (?:by|in|from)|according to|in contrast|compared (?:with|to)|systematic review|meta-analysis)\b/i;
const VENDOR = /\b(?:Inc|Ltd|GmbH|Corp|LLC|Co\.|S\.A\.|software|version \d|SPSS|Stata|SAS Institute|kits?|reagents?|purchased|supplied by|manufactur\w*|assays?|analy[sz]er|guide(?:lines?)? for)\b/;
const ETHICS = /\b(?:ethic\w*|institutional review board|IRB|review committee)\b/i, OURS = /\b(?:our|we|this|the present|the current)\b[^.]{0,80}\b(?:study|case|hospital|cent(?:er|re)|clinic|department|institution|patients?|cohort|survey|trial|report|recruited|enrolled|included|conducted)\b/i;
const CAME = /\b(?:presented|admitted|referred|brought|attended|hospitali[sz]ed|visited|treated|seen|living|resident|residing|native|from)\b/i;
function ownParts(input) {
  if (input.sections) return input.sections.filter(x => x.level > 0 || x.path === "Body").map(x => { const path = String(x.path || x.title || ""), body = x.paragraphs.join("\n"); return path === "Body" || !(OTHER_PART.test(path) || OWN_PART.test(path)) ? { t:body, own:false } : OTHER_PART.test(path) ? null : { t:body, own:true }; }).filter(Boolean);
  const text = String(input.text || "").slice(0, 600000).replace(/[\u2018\u2019]/g, "'"), heads = [...text.matchAll(HEADING)], parts = heads.map((m, i) => ({ h:m[1], t:text.slice(m.index + m[0].length, heads[i + 1]?.index ?? text.length) }));
  const own = parts.filter(x => !OTHER_PART.test(x.h) && OWN_PART.test(x.h)); if (own.length) return own.map(x => ({ t:x.t, own:true }));
  const end = parts.find(x => /^(?:references|bibliography)/i.test(x.h)); return [{ t:end ? text.slice(0, text.indexOf(end.t)) : text, own:false }];
}
// input: { sections, authors } of a parsed XML, or { text }; review: the article is a review. Returns { p, s, a }: patient, study, author, each { c, t } or absent.
export function placeInFullText(input, review = false) {
  const out = {};
  if (!review) for (const part of ownParts(input)) { for (const raw of part.t.replace(/-\n(?=\p{Ll})/gu, "").replace(/\s+/g, " ").split(/(?<=[.!?])\s+(?=[A-Z])/)) {
    if (raw.length < 20 || raw.length > 900 || CITED.test(raw) || VENDOR.test(raw)) continue; const s = tidy(raw), names = namesIn(s), people = names.length ? [] : peopleIn(s); if (!names.length && !people.length) continue;
    const say = c => ({ c, t:raw.trim().slice(0, 200) }), one = ONE.test(s) && CASE.test(s) && (part.own || CAME.test(s)), ok = part.own || OURS.test(s), ethics = ETHICS.test(s);
    const led = names.find(m => { const before = s.slice(Math.max(0, m.at - 70), m.at); return LEAD.test(before) && !TRADE.test(before); });
    if (one && (led || people[0])) { out.p = say((led || people[0]).c); return addAuthor(out, input); }
    if (!out.s && ok && ((led && STUDY.test(s)) || (ethics && names.length))) out.s = say((led || names[names.length - 1]).c); } }
  return addAuthor(out, input);
}
// The author's address from the full text, for an article whose PubMed record has none.
function addAuthor(out, input) {
  const lines = input.authors ? input.authors.flatMap(x => x.affiliations || []) : String(input.text || "").slice(0, 4000).split("\n").filter(l => l.length < 400 && /\b(?:Universit\w*|Hospital|Department|Institute|School|College|Facult\w*|Cent(?:er|re))\b/.test(l) && /,/.test(l) && !/\b(?:was|were|had|is|are)\b/.test(l));
  for (const l of lines) { const x = fromAffiliation(l); if (x && x.sure) { out.a = { c:x.c, t:l.trim().slice(0, 200) }; break; } } return out;
}
const JOURNAL_NAMES = { "korea (south)":"South Korea", "korea":"South Korea", "china (republic : 1949- )":"Taiwan", "russia (federation)":"Russia", "russia (pre-1917)":"Russia", "germany (west)":"Germany", "germany (east)":"Germany", "congo (democratic republic)":"DR Congo", "ireland":"Ireland", "georgia (republic)":"Georgia", "yugoslavia":"Serbia", "czechoslovakia":"Czech Republic", "ussr":"Russia", "macedonia (republic)":"North Macedonia", "bosnia and hercegovina":"Bosnia and Herzegovina" };
export const canonical = name => { const s = String(name || "").trim(); if (!s) return ""; if (JOURNAL_NAMES[s.toLowerCase()]) return JOURNAL_NAMES[s.toLowerCase()]; if (NAME.has(s)) return NAME.get(s); const k = s.toLowerCase(); for (const [n, c] of NAME) if (n.toLowerCase() === k) return c; return ""; };
// "Indian journal of ..." names its country when PubMed's own field is missing.
const fromJournal = t => { const s = String(t || ""), m = findName(s)[0]; return m && m.c !== "Georgia" ? m.c : (findPeople(s)[0] || {}).c || ""; };

function read(a) {
  const text = fromText(a.title, a.abstract), first = String(a.affiliation || ""), all = [...new Set([...(a.affiliations || []), ...(a.authorDetails || []).flatMap(x => x.affiliations || [])].filter(Boolean))];
  const split = s => String(s).split(/;/).map(x => x.trim()).filter(Boolean), of = l => l.flatMap(split).map(x => ({ ...(fromAffiliation(x) || {}), t:x.slice(0, 200) })).filter(x => x.c), F = of([first]), O = of(all), also = [...new Set([...F, ...O].map(x => x.c))];
  const full = a.textPlace || {}, put = (n, b, t = "", f = false) => ({ n, b, t, ...(f ? { f:true } : {}), all:[...new Set([n, ...also])] });
  if (text.patient) return put(text.patient.c, "patient", text.patient.t); if (a.patientCountry?.name) return put(canonical(a.patientCountry.name) || a.patientCountry.name, "patient", String(a.patientCountry.evidence || "").slice(0, 200));
  if (full.p) return put(full.p.c, "patient", full.p.t, true);
  if (text.study) return put(text.study.c, "study", text.study.t); if (full.s) return put(full.s.c, "study", full.s.t, true);
  const sure = F.find(x => x.sure); if (sure) return put(sure.c, "author", sure.t); if (a.affiliationCountry) return put(canonical(a.affiliationCountry) || a.affiliationCountry, "author", first.slice(0, 200));
  const other = O.find(x => x.sure); if (F.length) return put(F[0].c, "clue", F[0].t); if (other) return put(other.c, "coauthor", other.t); if (O.length) return put(O[0].c, "clue", O[0].t);
  if (full.a) return put(full.a.c, "clue", full.a.t, true);
  const j = canonical(a.journalCountry) || String(a.journalCountry || "").trim() || fromJournal(a.journal); return j ? { n:j, b:"journal", t:a.journalCountry ? "The journal is published there. The article names no country." : "Read from the journal's name.", all:[] } : { n:"", b:"", t:"", all:[] };
}
// 5.0 Phase 2d: room for 100,000 articles, as for the screening cache, so a full load at that size reads each article once and not on every load.
const memo = new Map(), size = v => typeof v === "string" ? v.length : Array.isArray(v) ? v.length : 0;
// f:true when the full text says it, not the record.
// { n:country or "", b:a key of BASIS or "", t:the words it rests on, all:every country the event or the authors point to (never the journal's) }
export function placeOf(a) {
  if (!a) return { n:"", b:"", t:"", all:[] };
  const sig = [size(a.title), size(a.abstract), size(a.affiliation), size(a.affiliations), size(a.authorDetails), a.affiliationCountry || "", a.patientCountry?.name || "", a.journalCountry || "", a.textPlace?.key || ""].join("|"), k = a.id || "", hit = k && memo.get(k); if (hit && hit.sig === sig && hit.title === a.title) return hit.p;
  const p = read(a); if (k) { if (memo.size > 120000) memo.clear(); memo.set(k, { sig, title:a.title, p }); } return p;
}
