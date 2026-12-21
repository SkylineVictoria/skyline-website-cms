/**
 * Maps the non-country fields of a document extraction to the exact option or format the application form holds (country fields are
 * handled by countries.ts). A value that cannot be matched is taken out of the fields, because a radio or a date input cannot hold it,
 * and is returned with a note so the agent sees it instead of an empty field.
 */

import { normaliseBirthCountry } from "./countries.ts";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

export const DATE_FIELDS = ["dob", "passport_expiry", "visa_grant_date", "visa_stay_until", "english_date", "oshc_cover_start", "oshc_expiry"] as const;
const FIELD_NAMES: Record<string, string> = {
  gender: "Gender", dob: "Date of birth", passport_expiry: "Passport expiry", visa_grant_date: "Visa grant date", visa_stay_until: "Visa stay until",
  english_date: "English test date", oshc_cover_start: "OSHC start date", oshc_expiry: "OSHC expiry", au_state: "State", holds_visa: "Holds an Australian visa", address_type: "Address type",
};

const AU_STATES: Record<string, string> = {
  nsw: "NSW", "new south wales": "NSW", vic: "VIC", victoria: "VIC", qld: "QLD", queensland: "QLD", sa: "SA", "south australia": "SA",
  wa: "WA", "western australia": "WA", tas: "TAS", tasmania: "TAS", nt: "NT", "northern territory": "NT", act: "ACT", "australian capital territory": "ACT",
};

const key = (value: string): string => value.trim().toLowerCase().replace(/[._-]/g, " ").replace(/\s+/g, " ");

export function normaliseGender(raw: string): string | null {
  const text = key(raw);
  if (["m", "male", "man"].includes(text)) return "Male";
  if (["f", "female", "woman"].includes(text)) return "Female";
  if (text === "prefer not to say") return "Prefer not to say";
  return null;
}

export function normaliseAuState(raw: string): string | null {
  return AU_STATES[key(raw)] ?? null;
}

export function normaliseYesNo(raw: string): string | null {
  const text = key(raw);
  if (["yes", "y", "true"].includes(text)) return "Yes";
  if (["no", "n", "false"].includes(text)) return "No";
  return null;
}

function iso(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** yyyy-mm-dd for a calendar date written as ISO, day-first numeric (Australian order) or with a month name; null when it is not a real date. */
export function normaliseIsoDate(raw: string): string | null {
  const text = raw.trim();
  let match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/) ?? text.match(/^(\d{4})[/.](\d{1,2})[/.](\d{1,2})$/);
  if (match) return iso(Number(match[1]), Number(match[2]), Number(match[3]));
  match = text.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/);
  if (match) return iso(Number(match[3]), Number(match[2]), Number(match[1]));
  match = text.match(/^(\d{1,2})(?:st|nd|rd|th)?[ \-/]([A-Za-z]{3,9})\.?,?[ \-/](\d{4})$/);
  if (match) {
    const month = MONTHS.indexOf(match[2].slice(0, 3).toLowerCase());
    return month >= 0 ? iso(Number(match[3]), month + 1, Number(match[1])) : null;
  }
  return null;
}

export function normaliseFormFields(fields: Record<string, string>): { fields: Record<string, string>; unmatched: Record<string, string>; notes: string[] } {
  const out = { ...fields };
  const unmatched: Record<string, string> = {};
  const notes: string[] = [];
  const apply = (name: string, map: (raw: string) => string | null) => {
    const raw = out[name];
    if (raw === undefined) return;
    const value = map(raw);
    if (value) out[name] = value;
    else {
      delete out[name];
      unmatched[name] = raw;
      notes.push(`${FIELD_NAMES[name] ?? name} "${raw}" was read from the document but does not match the form. Enter it manually.`);
    }
  };
  apply("gender", normaliseGender);
  for (const name of DATE_FIELDS) apply(name, normaliseIsoDate);
  apply("au_state", normaliseAuState);
  apply("holds_visa", normaliseYesNo);
  apply("address_type", (raw) => (key(raw) === "australian address" ? "Australian Address" : key(raw) === "overseas address" ? "Overseas Address" : null));
  return { fields: out, unmatched, notes };
}

// BIRTH-COUNTRY-FROM-PLACE (owner, 2026-12-08: "we have place of birth, so from it can't we get the country?") and BIRTH-COUNTRY-FILL (owner,
// 2026-12-21: "map it to a country only when the place clearly belongs to one"): passports print the place of birth as town / state
// ("AHMEDABAD, GUJARAT"), rarely the country. A fixed list of states, provinces and large cities names the country; a country written in the
// place itself wins. Shared by the document reader (server) and the application forms (browser). No outside service.
// rule-policy: technical birth-country-from-place 2026-12-08 owner (BIRTH-COUNTRY-FROM-PLACE): a fixed place-name list; no configurable value.
const PLACES: Record<string, string> = {
  India: "andhra pradesh,arunachal pradesh,assam,bihar,chhattisgarh,goa,gujarat,haryana,himachal pradesh,jharkhand,karnataka,kerala,madhya pradesh,maharashtra,manipur,meghalaya,mizoram,nagaland,odisha,orissa,punjab,rajasthan,sikkim,tamil nadu,telangana,tripura,uttar pradesh,uttarakhand,uttaranchal,west bengal,delhi,new delhi,jammu,kashmir,jammu and kashmir,ladakh,puducherry,pondicherry,chandigarh,andaman,lakshadweep,dadra,daman,mumbai,bombay,kolkata,calcutta,chennai,madras,bengaluru,bangalore,hyderabad,ahmedabad,surat,vadodara,baroda,rajkot,anand,gandhinagar,bhavnagar,jamnagar,mehsana,navsari,valsad,bharuch,nadiad,pune,nagpur,nashik,thane,jaipur,lucknow,kanpur,indore,bhopal,patna,ludhiana,amritsar,jalandhar,mohali,ambala,karnal,kurukshetra,panipat,gurgaon,gurugram,faridabad,coimbatore,madurai,kochi,cochin,ernakulam,thiruvananthapuram,trivandrum,kottayam,thrissur,kozhikode,calicut,visakhapatnam,vijayawada,guntur,mangalore,mysore,mysuru,dehradun,agra,varanasi,noida,ghaziabad,meerut,ranchi,raipur,bhubaneswar,guwahati,shimla,jodhpur,udaipur,kota",
  Nepal: "kathmandu,lalitpur,bhaktapur,pokhara,kaski,chitwan,bharatpur,biratnagar,morang,birgunj,parsa,butwal,rupandehi,dharan,sunsari,jhapa,nepalgunj,banke,dhangadhi,kailali,hetauda,makwanpur,janakpur,dhanusha,syangja,palpa,gorkha,tanahun,nawalparasi,dang,koshi,madhesh,bagmati,gandaki,lumbini,karnali,sudurpashchim",
  Pakistan: "punjab,sindh,khyber pakhtunkhwa,balochistan,baluchistan,islamabad,karachi,lahore,faisalabad,rawalpindi,multan,peshawar,quetta,gujranwala,sialkot,sargodha,bahawalpur,sahiwal",
  Bangladesh: "dhaka,chittagong,chattogram,khulna,rajshahi,sylhet,barisal,barishal,rangpur,mymensingh,comilla,cumilla,gazipur,narayanganj",
  "Sri Lanka": "colombo,kandy,galle,jaffna,negombo,gampaha,kurunegala,matara,anuradhapura,ratnapura,batticaloa,trincomalee,kalutara",
  Bhutan: "thimphu,paro,punakha,phuentsholing",
  Philippines: "manila,metro manila,quezon city,cebu,cebu city,davao,davao city,makati,pasig,taguig,pampanga,cavite,laguna,batangas,bulacan,iloilo,bacolod,cagayan de oro,zamboanga,baguio,pangasinan,rizal",
  // rule-policy: technical birth-country-fill 2026-12-21 owner (BIRTH-COUNTRY-FILL): fixed place names for the country of birth; no configurable value.
  Vietnam: "hanoi,ha noi,ho chi minh,ho chi minh city,saigon,da nang,hai phong,can tho,hue,nha trang,dong nai,binh duong,nghe an,thanh hoa,quang ninh",
  China: "beijing,shanghai,guangdong,guangzhou,shenzhen,fujian,zhejiang,jiangsu,sichuan,chengdu,hubei,wuhan,hunan,henan,hebei,shandong,shaanxi,xian,yunnan,liaoning,jilin,heilongjiang,anhui,jiangxi,guangxi,chongqing,tianjin,hainan,gansu,inner mongolia",
  Indonesia: "jakarta,java,jawa,bali,denpasar,surabaya,bandung,medan,sumatra,sulawesi,makassar,yogyakarta,semarang,kalimantan",
  Thailand: "bangkok,chiang mai,phuket,pattaya,khon kaen,nakhon ratchasima,udon thani",
  Colombia: "bogota,bogotá,medellin,medellín,antioquia,cali,valle del cauca,barranquilla,cartagena,cundinamarca,bucaramanga,santander,pereira,manizales",
  // rule-policy: technical birth-country-fill 2026-12-21 owner (BIRTH-COUNTRY-FILL): fixed place names for the country of birth; no configurable value.
  Brazil: "sao paulo,são paulo,rio de janeiro,minas gerais,belo horizonte,bahia,salvador,parana,paraná,curitiba,rio grande do sul,porto alegre,pernambuco,recife,ceara,fortaleza,goias,brasilia,brasília,santa catarina,florianopolis",
  Mongolia: "ulaanbaatar,ulan bator",
  Kenya: "nairobi,mombasa,kisumu,nakuru,eldoret",
  Nigeria: "lagos,abuja,kano,ibadan,port harcourt,enugu,kaduna",
  Zimbabwe: "harare,bulawayo",
  "South Korea": "seoul,busan,incheon,daegu,daejeon,gwangju,gyeonggi",
  Japan: "tokyo,osaka,kyoto,yokohama,nagoya,sapporo,fukuoka,kobe,hokkaido",
  Australia: "new south wales,victoria,queensland,south australia,western australia,tasmania,northern territory,australian capital territory,sydney,melbourne,brisbane,perth,adelaide,hobart,darwin,canberra",
  // rule-policy: technical birth-country-fill 2026-12-21 owner (BIRTH-COUNTRY-FILL): fixed place names for the country of birth; no configurable value.
  England: "london,manchester,birmingham,liverpool,leeds,leicester,bristol,sheffield",
  Scotland: "glasgow,edinburgh,aberdeen,dundee",
  "United States of America": "new york,los angeles,chicago,houston,san francisco,boston",
  Canada: "toronto,vancouver,montreal,ontario,british columbia,quebec,alberta",
  "New Zealand": "auckland,wellington,christchurch",
  Malaysia: "kuala lumpur,penang,johor,selangor,sabah,sarawak",
  Ghana: "accra,kumasi",
  "South Africa": "johannesburg,cape town,durban,pretoria",
  Egypt: "cairo,alexandria",
  Iran: "tehran,mashhad,isfahan",
  Afghanistan: "kabul,kandahar,herat",
  France: "paris", Germany: "berlin,munich,hamburg", Spain: "madrid,barcelona", Italy: "rome,milan",
  "United Arab Emirates": "dubai,abu dhabi,sharjah", "Saudi Arabia": "riyadh,jeddah", Turkey: "istanbul,ankara",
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
/** Places found in more than one country (London, Ontario; Perth, Scotland; Victoria, Canada; Hyderabad, Pakistan): used only when they are in the passport's issuing country. */
// rule-policy: technical birth-country-fill 2026-12-21 owner (BIRTH-COUNTRY-FILL): fixed place names for the country of birth; no configurable value.
const AMBIGUOUS_PLACES = new Set(["london", "birmingham", "manchester", "boston", "perth", "melbourne", "sydney", "victoria", "darwin", "hyderabad", "punjab", "paris", "rome", "cairo", "alexandria", "madrid", "salvador", "santander", "cartagena", "kota", "georgia"]);
/** Country names that are also states or towns elsewhere (Georgia, USA): read as the country only when it is the passport's issuing country. */
const AMBIGUOUS_COUNTRY_WORDS = new Set(["georgia", "jersey", "lebanon", "jordan", "chad"]);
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
const placeParts = (place: string) => String(place ?? "").split(/[,;/()-]+/).map(normPlace).filter(Boolean);

/** The known places in each part of a printed place of birth: whole parts ("GUJARAT") and runs of words inside a part ("DIST ANAND GUJARAT"). */
function knownPlaces(parts: string[]): { whole: Array<[string, Set<string>]>; runs: Array<[string, Set<string>]> } {
  const whole: Array<[string, Set<string>]> = [];
  const runs: Array<[string, Set<string>]> = [];
  for (const part of parts) {
    const hit = PLACE_INDEX.get(part);
    if (hit) { whole.push([part, hit]); continue; }
    const words = part.split(" ");
    for (let len = words.length - 1; len >= 1; len--) for (let i = 0; i + len <= words.length; i++) {
      const run = words.slice(i, i + len).join(" ");
      const found = PLACE_INDEX.get(run);
      if (found) runs.push([run, found]);
    }
  }
  return { whole, runs };
}

/** The country a place of birth names: a country written in it, else a known state / province / city of exactly one country (the citizenship
 *  breaks a tie). "" when it cannot tell. A plain English name (the browser matches it to the country list). */
export function countryFromPlaceOfBirth(place: string, tieBreak: string[] = []): string {
  const parts = placeParts(place);
  if (!parts.length) return "";
  // A country written in the place, last part first ("LONDON, UNITED KINGDOM").
  for (const part of [...parts].reverse()) { const c = COUNTRY_WORDS[part]; if (c) return c; }
  const { whole, runs } = knownPlaces(parts);
  const found = new Set<string>();
  for (const [, countries] of [...whole, ...runs]) for (const c of countries) found.add(c);
  if (found.size === 1) return [...found][0];
  if (found.size > 1) {
    const tie = tieBreak.map((t) => t.trim().toLowerCase()).filter(Boolean);
    const pick = [...found].filter((c) => tie.includes(c.toLowerCase()));
    if (pick.length === 1) return pick[0];
  }
  return "";
}

/**
 * BIRTH-COUNTRY-FILL (owner, 2026-12-21): the SACC country of birth a printed place of birth clearly belongs to, or null. Accepted: a country
 * written in the place; a known place in the passport's issuing country; or a known state / city found in one country only and not shared with
 * another (London, Perth and Hyderabad are only taken when they are in the issuing country). A word inside a longer place ("DIST ANAND") counts
 * only for the issuing country. An unknown place gives null. The value is always shown as "From passport – please check".
 */
export function birthCountryFromPlace(place: string, issuingCountry = "", tieBreak: string[] = []): string | null {
  const parts = placeParts(place);
  if (!parts.length) return null;
  const issuing = issuingCountry.trim() ? normaliseBirthCountry(issuingCountry) : null;
  for (const part of [...parts].reverse()) {
    const word = COUNTRY_WORDS[part];
    const named = word ? normaliseBirthCountry(word) : part.length >= 3 ? normaliseBirthCountry(part) : null;
    if (!named) continue;
    if (AMBIGUOUS_COUNTRY_WORDS.has(part) && named !== issuing) continue;
    return named;
  }
  const { whole, runs } = knownPlaces(parts);
  const labels = (set: Set<string>) => [...set].map((c) => normaliseBirthCountry(c)).filter((c): c is string => Boolean(c));
  if (issuing && [...whole, ...runs].some(([, set]) => labels(set).includes(issuing))) return issuing;
  if (!whole.length || whole.some(([name]) => AMBIGUOUS_PLACES.has(name))) return null;
  const found = new Set(whole.flatMap(([, set]) => labels(set)));
  if (found.size === 1) return [...found][0];
  const tie = tieBreak.map((t) => normaliseBirthCountry(t)).filter((c): c is string => Boolean(c));
  const pick = [...found].filter((c) => tie.includes(c));
  return pick.length === 1 ? pick[0] : null;
}
