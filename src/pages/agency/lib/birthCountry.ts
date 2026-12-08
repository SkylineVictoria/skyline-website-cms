/** Answer keys the wizard keeps on screen only (never saved): the passport country's AVETMISS label and the Yes / No answer. */
export const PASSPORT_COUNTRY_LABEL = "passport_country_label";
export const BORN_IN_PASSPORT_COUNTRY = "born_in_passport_country";

export type CountryRow = { code: string; label: string };

/** The AVETMISS label for a scanned country: the exact label (any case), else the only hit (an alias); "" when unsure. */
export function pickPassportCountry(scanned: string, rows: CountryRow[]): string {
  const query = scanned.trim().toLowerCase();
  if (!query) return "";
  const exact = rows.find((row) => row.label.toLowerCase() === query);
  if (exact) return exact.label;
  return rows.length === 1 ? rows[0].label : "";
}

// BIRTH-COUNTRY-FROM-PLACE (owner, 2026-12-08: "we have place of birth, so from it can't we get the country?"): passports print the place of
// birth as town / state (e.g. "AHMEDABAD, GUJARAT"), rarely the country. A fixed list of states, provinces and large cities of the countries
// students come from names the country; a country written in the place itself wins. Only one country may match (citizenship breaks a tie,
// e.g. Punjab = India or Pakistan); otherwise nothing is filled and the Admin picks it. No outside service.
// rule-policy: technical birth-country-from-place 2026-12-08 owner (BIRTH-COUNTRY-FROM-PLACE): a fixed place-name list; no configurable value.
const PLACES: Record<string, string> = {
  India: "andhra pradesh,arunachal pradesh,assam,bihar,chhattisgarh,goa,gujarat,haryana,himachal pradesh,jharkhand,karnataka,kerala,madhya pradesh,maharashtra,manipur,meghalaya,mizoram,nagaland,odisha,orissa,punjab,rajasthan,sikkim,tamil nadu,telangana,tripura,uttar pradesh,uttarakhand,uttaranchal,west bengal,delhi,new delhi,jammu,kashmir,jammu and kashmir,ladakh,puducherry,pondicherry,chandigarh,andaman,lakshadweep,dadra,daman,mumbai,bombay,kolkata,calcutta,chennai,madras,bengaluru,bangalore,hyderabad,ahmedabad,surat,vadodara,baroda,rajkot,anand,gandhinagar,bhavnagar,jamnagar,mehsana,navsari,valsad,bharuch,nadiad,pune,nagpur,nashik,thane,jaipur,lucknow,kanpur,indore,bhopal,patna,ludhiana,amritsar,jalandhar,mohali,ambala,karnal,kurukshetra,panipat,gurgaon,gurugram,faridabad,coimbatore,madurai,kochi,cochin,ernakulam,thiruvananthapuram,trivandrum,kottayam,thrissur,kozhikode,calicut,visakhapatnam,vijayawada,guntur,mangalore,mysore,mysuru,dehradun,agra,varanasi,noida,ghaziabad,meerut,ranchi,raipur,bhubaneswar,guwahati,shimla,jodhpur,udaipur,kota",
  Nepal: "kathmandu,lalitpur,bhaktapur,pokhara,kaski,chitwan,bharatpur,biratnagar,morang,birgunj,parsa,butwal,rupandehi,dharan,sunsari,jhapa,nepalgunj,banke,dhangadhi,kailali,hetauda,makwanpur,janakpur,dhanusha,syangja,palpa,gorkha,tanahun,nawalparasi,dang,koshi,madhesh,bagmati,gandaki,lumbini,karnali,sudurpashchim",
  Pakistan: "punjab,sindh,khyber pakhtunkhwa,balochistan,baluchistan,islamabad,karachi,lahore,faisalabad,rawalpindi,multan,peshawar,quetta,gujranwala,sialkot,sargodha,bahawalpur,sahiwal",
  Bangladesh: "dhaka,chittagong,chattogram,khulna,rajshahi,sylhet,barisal,barishal,rangpur,mymensingh,comilla,cumilla,gazipur,narayanganj",
  "Sri Lanka": "colombo,kandy,galle,jaffna,negombo,gampaha,kurunegala,matara,anuradhapura,ratnapura,batticaloa,trincomalee,kalutara",
  Bhutan: "thimphu,paro,punakha,phuentsholing",
  Philippines: "manila,metro manila,quezon city,cebu,davao,makati,pasig,taguig,pampanga,cavite,laguna,batangas,bulacan,iloilo,bacolod,cagayan de oro,zamboanga,baguio,pangasinan,rizal",
  Vietnam: "hanoi,ha noi,ho chi minh,ho chi minh city,saigon,da nang,hai phong,can tho,hue,nha trang,dong nai,binh duong,nghe an,thanh hoa,quang ninh",
  China: "beijing,shanghai,guangdong,guangzhou,shenzhen,fujian,zhejiang,jiangsu,sichuan,chengdu,hubei,wuhan,hunan,henan,hebei,shandong,shaanxi,xian,yunnan,liaoning,jilin,heilongjiang,anhui,jiangxi,guangxi,chongqing,tianjin,hainan,gansu,inner mongolia",
  Indonesia: "jakarta,java,jawa,bali,denpasar,surabaya,bandung,medan,sumatra,sulawesi,makassar,yogyakarta,semarang,kalimantan",
  Thailand: "bangkok,chiang mai,phuket,pattaya,khon kaen,nakhon ratchasima,udon thani",
  Colombia: "bogota,bogotá,medellin,medellín,antioquia,cali,valle del cauca,barranquilla,cartagena,cundinamarca,bucaramanga,santander,pereira,manizales",
  Brazil: "sao paulo,são paulo,rio de janeiro,minas gerais,belo horizonte,bahia,salvador,parana,paraná,curitiba,rio grande do sul,porto alegre,pernambuco,recife,ceara,fortaleza,goias,brasilia,brasília,santa catarina,florianopolis",
  Mongolia: "ulaanbaatar,ulan bator",
  Kenya: "nairobi,mombasa,kisumu,nakuru,eldoret",
  Nigeria: "lagos,abuja,kano,ibadan,port harcourt,enugu,kaduna",
  Zimbabwe: "harare,bulawayo",
  "South Korea": "seoul,busan,incheon,daegu,daejeon,gwangju,gyeonggi",
  Japan: "tokyo,osaka,kyoto,yokohama,nagoya,sapporo,fukuoka,kobe,hokkaido",
  Australia: "new south wales,victoria,queensland,south australia,western australia,tasmania,northern territory,australian capital territory,sydney,melbourne,brisbane,perth,adelaide,hobart,darwin,canberra",
};
const COUNTRY_WORDS: Record<string, string> = {
  india: "India", nepal: "Nepal", pakistan: "Pakistan", bangladesh: "Bangladesh", "sri lanka": "Sri Lanka", bhutan: "Bhutan", philippines: "Philippines",
  vietnam: "Vietnam", "viet nam": "Vietnam", china: "China", indonesia: "Indonesia", thailand: "Thailand",
  colombia: "Colombia", brazil: "Brazil", mongolia: "Mongolia", kenya: "Kenya", nigeria: "Nigeria", zimbabwe: "Zimbabwe",
  "republic of korea": "South Korea", "south korea": "South Korea", japan: "Japan", australia: "Australia", "new zealand": "New Zealand",
  "united kingdom": "United Kingdom", uk: "United Kingdom", england: "United Kingdom", scotland: "United Kingdom",
  "united states": "United States of America", usa: "United States of America", "u.s.a.": "United States of America", canada: "Canada",
  malaysia: "Malaysia", singapore: "Singapore", fiji: "Fiji", "hong kong": "Hong Kong", taiwan: "Taiwan", iran: "Iran",
  iraq: "Iraq", afghanistan: "Afghanistan", egypt: "Egypt", ghana: "Ghana", "south africa": "South Africa", peru: "Peru", chile: "Chile",
  mexico: "Mexico", argentina: "Argentina", ecuador: "Ecuador", spain: "Spain", italy: "Italy", france: "France", germany: "Germany",
  ireland: "Ireland", turkey: "Turkey", "united arab emirates": "United Arab Emirates", uae: "United Arab Emirates",
  "saudi arabia": "Saudi Arabia", cambodia: "Cambodia", myanmar: "Myanmar", burma: "Myanmar", laos: "Laos",
};
const normPlace = (s: string) => s.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}. ]+/gu, " ").replace(/\s+/g, " ").trim();
const PLACE_INDEX: Map<string, Set<string>> = (() => {
  const m = new Map<string, Set<string>>();
  for (const [country, list] of Object.entries(PLACES)) for (const p of list.split(",")) {
    const k = normPlace(p);
    const set = m.get(k) ?? new Set<string>();
    set.add(country);
    m.set(k, set);
  }
  return m;
})();

/** The country a passport's place of birth names: a country written in it, else a known state / province / city of exactly one country
 *  (the citizenship breaks a tie). "" when it cannot tell. A plain English name, to be matched to the AVETMISS list (pickPassportCountry). */
export function countryFromPlaceOfBirth(place: string, tieBreak: string[] = []): string {
  const parts = place.split(/[,;/()-]+/).map(normPlace).filter(Boolean);
  if (!parts.length) return "";
  // A country written in the place, last part first ("LONDON, UNITED KINGDOM").
  for (const part of [...parts].reverse()) { const c = COUNTRY_WORDS[part]; if (c) return c; }
  const found = new Set<string>();
  for (const part of parts) {
    const words = part.split(" ");
    // the whole part, then any run of its words ("DIST ANAND GUJARAT")
    for (let len = words.length; len >= 1; len--) for (let i = 0; i + len <= words.length; i++) {
      const hit = PLACE_INDEX.get(words.slice(i, i + len).join(" "));
      if (hit) for (const c of hit) found.add(c);
    }
  }
  if (found.size === 1) return [...found][0];
  if (found.size > 1) {
    const tie = tieBreak.map((t) => t.trim().toLowerCase()).filter(Boolean);
    const pick = [...found].filter((c) => tie.includes(c.toLowerCase()));
    if (pick.length === 1) return pick[0];
  }
  return "";
}
