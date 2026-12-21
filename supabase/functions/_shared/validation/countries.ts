// The country list every application country select uses, and the normaliser that maps what a document or a person wrote
// (ISO alpha-2 / alpha-3 codes, MRZ codes, demonyms, common spellings) to one of those exact option values. Pure: no I/O.

/** [option, ...codes and names it is also known by]. The option text is the exact value the form's selects hold. */
const COUNTRIES: Array<[string, ...string[]]> = [
  ["Australia", "au", "aus", "australian", "commonwealth of australia"],
  ["Afghanistan", "af", "afg", "afghan", "islamic republic of afghanistan"],
  ["Bangladesh", "bd", "bgd", "bangladeshi", "peoples republic of bangladesh"],
  ["Bhutan", "bt", "btn", "bhutanese", "kingdom of bhutan"],
  ["Brazil", "br", "bra", "brazilian", "federative republic of brazil"],
  ["Cambodia", "kh", "khm", "cambodian", "kampuchea", "kingdom of cambodia"],
  ["Canada", "ca", "can", "canadian"],
  ["China", "cn", "chn", "chinese", "peoples republic of china", "prc", "mainland china"],
  ["Colombia", "co", "col", "colombian", "republic of colombia"],
  ["Fiji", "fj", "fji", "fijian", "fiji islands", "republic of fiji"],
  ["France", "fr", "fra", "french", "french republic"],
  ["Germany", "de", "deu", "d", "ger", "german", "deutschland", "federal republic of germany"],
  ["Hong Kong", "hk", "hkg", "hong kong sar", "hong kong special administrative region", "hong konger", "hongkonger", "china hong kong sar"],
  ["India", "in", "ind", "indian", "bharat", "republic of india"],
  ["Indonesia", "id", "idn", "indonesian", "republic of indonesia"],
  ["Ireland", "ie", "irl", "irish", "eire", "republic of ireland"],
  ["Italy", "it", "ita", "italian", "italia", "italian republic"],
  ["Japan", "jp", "jpn", "japanese", "nippon"],
  ["Kenya", "ke", "ken", "kenyan", "republic of kenya"],
  ["Korea, Republic of", "kr", "kor", "korean", "south korean", "south korea", "republic of korea", "korea", "korea south", "korea republic of", "rok"],
  ["Kuwait", "kw", "kwt", "kuwaiti", "state of kuwait"],
  ["Malaysia", "my", "mys", "malaysian"],
  ["Maldives", "mv", "mdv", "maldivian", "republic of maldives", "republic of the maldives"],
  ["Mauritius", "mu", "mus", "mauritian", "republic of mauritius"],
  ["Mexico", "mx", "mex", "mexican", "united mexican states"],
  ["Myanmar", "mm", "mmr", "burmese", "burma", "myanma", "union of myanmar"],
  ["Nepal", "np", "npl", "nepali", "nepalese", "federal democratic republic of nepal"],
  ["Netherlands", "nl", "nld", "nld", "dutch", "holland", "netherlander", "kingdom of the netherlands"],
  ["New Zealand", "nz", "nzl", "new zealander", "kiwi"],
  ["Nigeria", "ng", "nga", "nigerian", "federal republic of nigeria"],
  ["Oman", "om", "omn", "omani", "sultanate of oman"],
  ["Pakistan", "pk", "pak", "pakistani", "islamic republic of pakistan"],
  ["Papua New Guinea", "pg", "png", "papua new guinean", "independent state of papua new guinea"],
  ["Peru", "pe", "per", "peruvian", "republic of peru"],
  ["Philippines", "ph", "phl", "filipino", "filipina", "philippine", "republic of the philippines"],
  ["Poland", "pl", "pol", "polish", "pole", "republic of poland"],
  ["Portugal", "pt", "prt", "portuguese", "portuguese republic"],
  ["Qatar", "qa", "qat", "qatari", "state of qatar"],
  ["Russian Federation", "ru", "rus", "russian", "russia"],
  ["Saudi Arabia", "sa", "sau", "saudi", "saudi arabian", "kingdom of saudi arabia", "ksa"],
  ["Singapore", "sg", "sgp", "singaporean", "republic of singapore"],
  ["South Africa", "za", "zaf", "rsa", "south african", "republic of south africa"],
  ["Spain", "es", "esp", "spanish", "espana", "kingdom of spain"],
  ["Sri Lanka", "lk", "lka", "sri lankan", "ceylon", "democratic socialist republic of sri lanka"],
  ["Sweden", "se", "swe", "swedish", "kingdom of sweden"],
  ["Switzerland", "ch", "che", "swiss", "swiss confederation"],
  ["Taiwan", "tw", "twn", "taiwanese", "chinese taipei", "taiwan province of china", "republic of china taiwan"],
  ["Tanzania, the United Republic of", "tz", "tza", "tanzanian", "tanzania", "united republic of tanzania"],
  ["Thailand", "th", "tha", "thai", "kingdom of thailand"],
  ["Turkey", "tr", "tur", "turkish", "turkiye", "republic of turkey", "republic of turkiye"],
  ["Uganda", "ug", "uga", "ugandan", "republic of uganda"],
  ["Ukraine", "ua", "ukr", "ukrainian"],
  ["United Arab Emirates", "ae", "are", "emirati", "emirian", "uae"],
  ["United Kingdom", "gb", "gbr", "gbd", "gbn", "gbo", "gbp", "gbs", "uk", "british", "great britain", "england", "scottish", "welsh", "northern irish", "united kingdom of great britain and northern ireland"],
  ["United States", "us", "usa", "american", "united states of america", "us citizen", "america"],
  ["Viet Nam", "vn", "vnm", "vietnam", "vietnamese", "socialist republic of viet nam", "socialist republic of vietnam"],
  ["Zimbabwe", "zw", "zwe", "zimbabwean", "republic of zimbabwe"],
];

export const COUNTRY_OPTIONS = COUNTRIES.map(([option]) => option) as readonly string[];

/** Lower case, accents and punctuation removed, "&" read as "and", a leading "the" dropped, words separated by single spaces. */
function key(value: string): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[.'’]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^the /, "");
}

const INDEX = new Map<string, string>();
for (const [option, ...names] of COUNTRIES) for (const name of [option, ...names]) INDEX.set(key(name), option);

/** Words a document adds around the country (a passport reads "REPUBLIC OF INDIA", a form "Indian citizen"). */
const WRAPPERS = [/^(?:the )?(?:republic|kingdom|state|federation|commonwealth|union|sultanate|federal republic|peoples republic|democratic republic|islamic republic) of /, / (?:citizen|national|nationality|passport)$/];

/** The exact country option for a code, demonym or spelling, or null when it is not one of the form's countries. */
export function normaliseCountry(raw: string): string | null {
  let text = key(raw);
  if (!text) return null;
  for (let pass = 0; pass < 3; pass += 1) {
    const found = INDEX.get(text);
    if (found) return found;
    const stripped = WRAPPERS.reduce((current, pattern) => key(current.replace(pattern, "")), text);
    if (stripped === text) return null;
    text = stripped;
  }
  return INDEX.get(text) ?? null;
}

// BIRTH-COUNTRY-FILL (owner 2026-12-21: "Store and validate it as the AVETMISS (SACC) country code, with the readable name shown"): the country
// of birth is kept as the ABS SACC 2016 label that avetmiss_code('country', ...) turns into the code, for ANY SACC country, not only the short
// select list above. The rows are a copy of migration 20261125013754_avetmiss_country_language_codes.sql ("Not stated" left out).
// rule-policy: technical birth-country-fill 2026-12-21 owner (BIRTH-COUNTRY-FILL): a fixed copy of the SACC country list; no configurable value.
const SACC_COUNTRIES: ReadonlyArray<readonly [string, string]> = [
  ["1101", "Australia"], ["1102", "Norfolk Island"], ["1199", "Australian External Territories, nec"], ["1201", "New Zealand"],
  ["1301", "New Caledonia"], ["1302", "Papua New Guinea"], ["1303", "Solomon Islands"], ["1304", "Vanuatu"], ["1401", "Guam"], ["1402", "Kiribati"],
  ["1403", "Marshall Islands"], ["1404", "Micronesia, Federated States of"], ["1405", "Naoero"], ["1406", "Northern Mariana Islands"],
  ["1407", "Palau"], ["1501", "Cook Islands"], ["1502", "Fiji"], ["1503", "French Polynesia"], ["1504", "Niue"], ["1505", "Samoa"],
  ["1506", "Samoa, American"], ["1507", "Tokelau"], ["1508", "Tonga"], ["1511", "Tuvalu"], ["1512", "Wallis and Futuna"], ["1513", "Pitcairn Islands"],
  ["1599", "Polynesia (excludes Hawaii), nec"], ["1601", "Adelie Land (France)"], ["1602", "Argentinian Antarctic Territory"],
  ["1603", "Australian Antarctic Territory"], ["1604", "British Antarctic Territory"], ["1605", "Chilean Antarctic Territory"],
  ["1606", "Queen Maud Land (Norway)"], ["1607", "Ross Dependency (New Zealand)"], ["2102", "England"], ["2103", "Isle of Man"],
  ["2104", "Northern Ireland"], ["2105", "Scotland"], ["2106", "Wales"], ["2107", "Guernsey"], ["2108", "Jersey"], ["2201", "Ireland"],
  ["2301", "Austria"], ["2302", "Belgium"], ["2303", "France"], ["2304", "Germany"], ["2305", "Liechtenstein"], ["2306", "Luxembourg"],
  ["2307", "Monaco"], ["2308", "Netherlands"], ["2311", "Switzerland"], ["2401", "Denmark"], ["2402", "Faroe Islands"], ["2403", "Finland"],
  ["2404", "Greenland"], ["2405", "Iceland"], ["2406", "Norway"], ["2407", "Sweden"], ["2408", "Aland Islands"], ["3101", "Andorra"],
  ["3102", "Gibraltar"], ["3103", "Holy See"], ["3104", "Italy"], ["3105", "Malta"], ["3106", "Portugal"], ["3107", "San Marino"], ["3108", "Spain"],
  ["3201", "Albania"], ["3202", "Bosnia and Herzegovina"], ["3203", "Bulgaria"], ["3204", "Croatia"], ["3205", "Cyprus"], ["3206", "North Macedonia"],
  ["3207", "Greece"], ["3208", "Moldova"], ["3211", "Romania"], ["3212", "Slovenia"], ["3214", "Montenegro"], ["3215", "Serbia"], ["3216", "Kosovo"],
  ["3301", "Belarus"], ["3302", "Czechia"], ["3303", "Estonia"], ["3304", "Hungary"], ["3305", "Latvia"], ["3306", "Lithuania"], ["3307", "Poland"],
  ["3308", "Russian Federation"], ["3311", "Slovakia"], ["3312", "Ukraine"], ["4101", "Algeria"], ["4102", "Egypt"], ["4103", "Libya"],
  ["4104", "Morocco"], ["4105", "Sudan"], ["4106", "Tunisia"], ["4107", "Western Sahara"], ["4108", "Spanish North Africa"], ["4111", "South Sudan"],
  ["4201", "Bahrain"], ["4202", "Palestine"], ["4203", "Iran"], ["4204", "Iraq"], ["4205", "Israel"], ["4206", "Jordan"], ["4207", "Kuwait"],
  ["4208", "Lebanon"], ["4211", "Oman"], ["4212", "Qatar"], ["4213", "Saudi Arabia"], ["4214", "Syria"], ["4215", "Türkiye"],
  ["4216", "United Arab Emirates"], ["4217", "Yemen"], ["5101", "Myanmar"], ["5102", "Cambodia"], ["5103", "Laos"], ["5104", "Thailand"],
  ["5105", "Vietnam"], ["5201", "Brunei Darussalam"], ["5202", "Indonesia"], ["5203", "Malaysia"], ["5204", "Philippines"], ["5205", "Singapore"],
  ["5206", "Timor-Leste"], ["6101", "China (excludes SARs and Taiwan)"], ["6102", "Hong Kong (SAR of China)"], ["6103", "Macau (SAR of China)"],
  ["6104", "Mongolia"], ["6105", "Taiwan"], ["6201", "Japan"], ["6202", "Korea, Democratic People's Republic of (North)"],
  ["6203", "Korea, Republic of (South)"], ["7101", "Bangladesh"], ["7102", "Bhutan"], ["7103", "India"], ["7104", "Maldives"], ["7105", "Nepal"],
  ["7106", "Pakistan"], ["7107", "Sri Lanka"], ["7201", "Afghanistan"], ["7202", "Armenia"], ["7203", "Azerbaijan"], ["7204", "Georgia"],
  ["7205", "Kazakhstan"], ["7206", "Kyrgyzstan"], ["7207", "Tajikistan"], ["7208", "Turkmenistan"], ["7211", "Uzbekistan"], ["8101", "Bermuda"],
  ["8102", "Canada"], ["8103", "St Pierre and Miquelon"], ["8104", "United States of America"], ["8201", "Argentina"], ["8202", "Bolivia"],
  ["8203", "Brazil"], ["8204", "Chile"], ["8205", "Colombia"], ["8206", "Ecuador"], ["8207", "Falkland Islands"], ["8208", "French Guiana"],
  ["8211", "Guyana"], ["8212", "Paraguay"], ["8213", "Peru"], ["8214", "Suriname"], ["8215", "Uruguay"], ["8216", "Venezuela"],
  ["8299", "South America, nec"], ["8301", "Belize"], ["8302", "Costa Rica"], ["8303", "El Salvador"], ["8304", "Guatemala"], ["8305", "Honduras"],
  ["8306", "Mexico"], ["8307", "Nicaragua"], ["8308", "Panama"], ["8401", "Anguilla"], ["8402", "Antigua and Barbuda"], ["8403", "Aruba"],
  ["8404", "Bahamas"], ["8405", "Barbados"], ["8406", "Cayman Islands"], ["8407", "Cuba"], ["8408", "Dominica"], ["8411", "Dominican Republic"],
  ["8412", "Grenada"], ["8413", "Guadeloupe"], ["8414", "Haiti"], ["8415", "Jamaica"], ["8416", "Martinique"], ["8417", "Montserrat"],
  ["8421", "Puerto Rico"], ["8422", "St Kitts and Nevis"], ["8423", "St Lucia"], ["8424", "St Vincent and the Grenadines"],
  ["8425", "Trinidad and Tobago"], ["8426", "Turks and Caicos Islands"], ["8427", "Virgin Islands, British"],
  ["8428", "Virgin Islands, United States"], ["8431", "St Barthelemy"], ["8432", "St Martin (French part)"],
  ["8433", "Bonaire, Sint Eustatius and Saba"], ["8434", "Curacao"], ["8435", "Sint Maarten (Dutch part)"], ["9101", "Benin"],
  ["9102", "Burkina Faso"], ["9103", "Cameroon"], ["9104", "Cabo Verde"], ["9105", "Central African Republic"], ["9106", "Chad"],
  ["9107", "Congo, Republic of"], ["9108", "Congo, Democratic Republic of"], ["9111", "Cote d'Ivoire"], ["9112", "Equatorial Guinea"],
  ["9113", "Gabon"], ["9114", "Gambia"], ["9115", "Ghana"], ["9116", "Guinea"], ["9117", "Guinea-Bissau"], ["9118", "Liberia"], ["9121", "Mali"],
  ["9122", "Mauritania"], ["9123", "Niger"], ["9124", "Nigeria"], ["9125", "Sao Tome and Principe"], ["9126", "Senegal"], ["9127", "Sierra Leone"],
  ["9128", "Togo"], ["9201", "Angola"], ["9202", "Botswana"], ["9203", "Burundi"], ["9204", "Comoros"], ["9205", "Djibouti"], ["9206", "Eritrea"],
  ["9207", "Ethiopia"], ["9208", "Kenya"], ["9211", "Lesotho"], ["9212", "Madagascar"], ["9213", "Malawi"], ["9214", "Mauritius"], ["9215", "Mayotte"],
  ["9216", "Mozambique"], ["9217", "Namibia"], ["9218", "Reunion"], ["9221", "Rwanda"], ["9222", "St Helena"], ["9223", "Seychelles"],
  ["9224", "Somalia"], ["9225", "South Africa"], ["9226", "Eswatini"], ["9227", "Tanzania"], ["9228", "Uganda"], ["9231", "Zambia"],
  ["9232", "Zimbabwe"], ["9299", "Southern and East Africa, nec"],
];

/** Everyday and official names that differ from the SACC label (the avetmiss_code_aliases rows, and long names printed on documents). */
const SACC_ALIASES: Record<string, string> = {
  // rule-policy: technical birth-country-fill 2026-12-21 owner (BIRTH-COUNTRY-FILL): fixed SACC country names; no configurable value.
  china: "6101", "peoples republic of china": "6101", prc: "6101", "mainland china": "6101", "hong kong": "6102", "hong kong sar": "6102", "hong kong special administrative region": "6102",
  macau: "6103", macao: "6103", "south korea": "6203", korea: "6203", "republic of korea": "6203", "korea south": "6203", "north korea": "6202", "democratic peoples republic of korea": "6202",
  usa: "8104", us: "8104", "united states": "8104", america: "8104", "united states of america": "8104",
  uk: "2102", "united kingdom": "2102", "great britain": "2102", britain: "2102", "united kingdom of great britain and northern ireland": "2102",
  turkey: "4215", turkiye: "4215", "republic of turkiye": "4215", macedonia: "3206", "czech republic": "3302", russia: "3308", nauru: "1405", swaziland: "9226",
  "cape verde": "9104", "east timor": "5206", burma: "5101", vatican: "3103", "vatican city": "3103", brunei: "5201", "ivory coast": "9111", uae: "4216", nz: "1201", aus: "1101",
  "viet nam": "5105", "socialist republic of viet nam": "5105", "socialist republic of vietnam": "5105", "united republic of tanzania": "9227", "tanzania the united republic of": "9227",
  "lao peoples democratic republic": "5103", "lao pdr": "5103", "syrian arab republic": "4214", "islamic republic of iran": "4203", "iran islamic republic of": "4203",
  "taiwan province of china": "6105", "chinese taipei": "6105", "democratic republic of the congo": "9108", "dr congo": "9108", "republic of the congo": "9107",
  "state of palestine": "4202", "plurinational state of bolivia": "8202", "bolivarian republic of venezuela": "8216", "republic of moldova": "3208",
};

const SACC_LABEL = new Map<string, string>(SACC_COUNTRIES.map(([code, label]) => [code, label]));
const SACC_INDEX = new Map<string, string>();
{
  const add = (name: string, code: string) => { const k = key(name); if (k && !SACC_INDEX.has(k)) SACC_INDEX.set(k, code); };
  for (const [code, label] of SACC_COUNTRIES) add(label, code);
  // "Korea, Republic of (South)" is also found as "Korea, Republic of" and "Republic of Korea"; "Samoa, American" as "American Samoa".
  for (const [code, label] of SACC_COUNTRIES) {
    if (/,\s*(nec|nfd)$/i.test(label)) continue;
    const plain = label.replace(/\s*\([^)]*\)/g, "").trim();
    add(plain, code);
    const comma = plain.match(/^([^,]+),\s*(.+)$/);
    if (comma) add(`${comma[2]} ${comma[1]}`, code);
  }
  for (const [alias, code] of Object.entries(SACC_ALIASES)) SACC_INDEX.set(key(alias), code);
}

/** Every SACC country label (what the country of birth holds), in the list's order. */
export const SACC_COUNTRY_LABELS = SACC_COUNTRIES.map(([, label]) => label) as readonly string[];

/**
 * BIRTH-COUNTRY-FILL: the exact SACC label for a country of birth as a document or a person wrote it: the label itself, an everyday or
 * official name ("Viet Nam", "People's Republic of China", "South Korea"), or a code / demonym the form's country list knows ("IND",
 * "Indian"). Null when it names no SACC country (the agent then picks it from the searchable list).
 */
export function normaliseBirthCountry(raw: string): string | null {
  const exact = SACC_INDEX.get(key(raw));
  if (exact) return SACC_LABEL.get(exact) ?? null;
  let text = key(String(raw ?? "").replace(/\s*\([^)]*\)/g, " "));
  if (!text) return null;
  for (let pass = 0; pass < 3; pass += 1) {
    const code = SACC_INDEX.get(text);
    if (code) return SACC_LABEL.get(code) ?? null;
    const stripped = WRAPPERS.reduce((current, pattern) => key(current.replace(pattern, "")), text);
    if (stripped === text) break;
    text = stripped;
  }
  const option = normaliseCountry(raw);
  const code = option ? SACC_INDEX.get(key(option)) : undefined;
  return code ? SACC_LABEL.get(code) ?? null : null;
}

/** The fields of an extraction that hold a country the form selects from the list. */
export const COUNTRY_SELECT_FIELDS = ["nationality", "citizenship", "issuing_country", "birth_country", "au_country", "ov_country"] as const;

const FIELD_NAMES: Record<string, string> = { nationality: "Nationality", citizenship: "Citizenship", issuing_country: "Issuing country", birth_country: "Country of birth", au_country: "Country", ov_country: "Country" };

/**
 * Maps the country fields of an extraction to exact option values. A value that matches no option is taken out of the fields
 * (a select cannot hold it) and returned with a note, so it is shown for the agent to enter rather than silently lost.
 */
export function normaliseCountryFields(fields: Record<string, string>): { fields: Record<string, string>; unmatched: Record<string, string>; notes: string[] } {
  const out = { ...fields };
  const unmatched: Record<string, string> = {};
  const notes: string[] = [];
  for (const name of COUNTRY_SELECT_FIELDS) {
    const raw = out[name];
    if (raw === undefined) continue;
    // BIRTH-COUNTRY-FILL: the country of birth is any SACC country, kept as its SACC label (the searchable country list's value).
    const option = name === "birth_country" ? normaliseBirthCountry(raw) : normaliseCountry(raw);
    if (option) out[name] = option;
    else {
      delete out[name];
      unmatched[name] = raw;
      notes.push(`${FIELD_NAMES[name]} "${raw}" was read from the document but is not in the country list. Choose it manually.`);
    }
  }
  return { fields: out, unmatched, notes };
}
