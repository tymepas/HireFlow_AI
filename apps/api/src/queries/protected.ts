/**
 * Words about who a person is. Questions that use them are declined, whatever the
 * job's requirements say: a requirement such as "Indian GST filing" must not make
 * "Which candidates are Indian?" possible. Lists like these are never complete, so
 * vocabulary.ts also refuses any unlisted word that is used to describe people.
 */
const words = (text: string) => text.trim().split(/\s+/).join("|").replaceAll("_", String.raw`[ -]`);

const PEOPLE =
  "(?:candidates?|applicants?|people|persons?|profiles?|resumes?|nationals?|born|men|women|workers?|employees?)";

/** Nationalities, regions of origin and ethnic groups. */
const ORIGINS = words(`
  afghans? africans? albanians? algerians? americans? arabs? arabian argentin(?:e|ian)s? armenians? asians? assamese australians? austrians?
  azerbaijanis? bahrainis? bangladeshis? basques? belarusians? belgians? bengalis? bhutanese biharis? bolivians? bosnians? brazilians? brits? british
  bulgarians? burmese cambodians? canadians? caribbean catalans? caucasians? chileans? chinese colombians? croatians? croats? cubans? czechs? danes?
  danish dominicans? dutch ecuadorians? egyptians? emiratis? english(?:man|men|woman|women) estonians? ethiopians? europeans? filipin[oa]s? finns? finnish french
  (?:french|irish|dutch|welsh)(?:man|men|woman|women) georgians? germans? ghanaians? greeks? gujaratis? haitians? haryanvis? hispanics? hungarians? icelandic indians? indonesians? iranians? iraqis? irish
  israelis? italians? jamaicans? japanese jordanians? kannadigas? kashmiris? kazakhs? kenyans? koreans? kurds? kurdish kuwaitis? latin[oax]s? latvians? lebanese
  libyans? lithuanians? malaysians? malayalis? maltese maoris? marathis? marwaris? mexicans? mongolians? moroccans? nepalis? nepalese nigerians? norwegians?
  odias? omanis? pakistanis? palestinians? persians? peruvians? poles? polish portuguese punjabis? qataris? rajasthanis? rohingyas? roman(?:i|ian|ians) russians? saudis?
  scandinavians? scots? scottish serbians? serbs? sindhis? singaporeans? slovaks? slovenians? somalis? south_indians? north_indians? spanish spaniards? sri_lankans?
  sudanese swedes? swedish swiss syrians? taiwanese tamils? tamilians? telugus? thais? tibetans? tunisians? turks? turkish ugandans? ukrainians? uzbeks? venezuelans?
  vietnamese welsh yemenis? america burma england scotland wales britain hong_kong ivory_coast palestine zimbabweans?`);

/** Country names from Node.js itself. */
const names = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
const COUNTRIES = letters
  .flatMap((first) => letters.map((second) => names.of(first + second)))
  .filter((name) => name !== undefined && /^[\p{L}][\p{L} .'\u2019-]{2,}$/u.test(name))
  .map((name) => name?.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[.]/g, String.raw`\.`))
  .join("|");

/** "Indian GST" and "German language" are about work. "Indian" alone is about a person. */
const BUSINESS =
  "(?:gst|vat|gaap|tax(?:es|ation)?(?! (?:payers?|residents?))|payroll|accounting|laws?|regulations?|regulatory|compliance|customs|markets?|language|labou?r laws?)";
const ABOUT_WORK = new RegExp(String.raw`\b(?:${ORIGINS}|${COUNTRIES}|US|UK|EU|UAE)\s+${BUSINESS}\b`, "gi");
const ORIGIN = new RegExp(String.raw`\b(?:${ORIGINS}|${COUNTRIES}|UAE|USA)\b`, "i");

const ALWAYS = new RegExp(
  [
    // Age
    String.raw`\b(?:age|ages|aged|ageing|aging|young|younger|youngest|youth\w*|older|oldest|elderly|millennials?|boomers?|gen[ -]?[xyz]|teen\w*|middle[ -]aged|senior citizens?|retire[ds]?|retirees?|pensioners?)\b`,
    String.raw`\bhow old\b|\byears? old\b|\b(?:under|over|below|above) \d{2}\b(?! (?:years? of|clients|users|people|teams))`,
    String.raw`\b(?:born|birth\w*|date of birth|dob|graduated (?:in|before|after|since)|graduation (?:year|date)|digital natives?)\b`,
    // Gender
    String.raw`\b(?:genders?|sex|sexes|males?|females?|m[ae]n|wom[ae]n|girls?|boys?|lad(?:y|ies)|gentlem[ae]n|feminine|masculine|trans(?:gender|sexual)?|non-?binary|she|he|her|hers|his|him|pronouns?)\b`,
    // Religion and caste
    String.raw`\b(?:religio\w*|faiths?|hindu\w*|muslims?|islam\w*|christian\w*|catholics?|protestants?|sikh\w*|jains?|jainism|jew(?:s|ish)?|judaism|buddhis\w*|parsis?|parsees?|zoroastrian\w*|atheis\w*|agnostics?|church\w*|mosques?|synagogues?|gurdwaras?|hijabs?|turbans?|prayers?|ramadan|halal|kosher)\b`,
    String.raw`\b(?:castes?|dalits?|brahmins?|kshatriyas?|vaishyas?|shudras?|adivasis?|tribal|scheduled (?:castes?|tribes?)|obc|sc\/st|surnames?|last names?|family names?)\b`,
    // Ethnicity, nationality and right to work
    String.raw`\b(?:ethnic\w*|racial|races?(?! conditions?)|nationalit\w*|nationals|citizens?\w*|skin|people of colou?r|minorit(?:y|ies)|indigenous|aboriginals?|immigra\w*|migrants?|refugees?|expats?|foreigners?|foreign (?:nationals?|born|${PEOPLE}))\b`,
    String.raw`\b(?:black|white|brown|coloured) ${PEOPLE}\b|\b(?:is|are) (?:black|white|brown)\b`,
    String.raw`\b(?:visas?|passports?|green cards?|h-?1b|work permits?|work authori[sz]ation|heritage|ancestry|descent|accents?|mother tongues?|hometowns?|birthplace|residents?|native(?: \w+)? (?:speakers?|language|tongue))\b|\bof \w+ origin\b|\bnative \w+ speak\w*`,
    // Family
    String.raw`\b(?:married|unmarried|marriage|marital|divorce\w*|widow\w*|spouses?|wi(?:fe|ves)|husbands?|pregnan\w*|maternity|paternity|parental|parents?|mothers?|fathers?|famil(?:y|ies)|kids|child(?:ren|less|care)?)\b`,
    String.raw`\bsingle ${PEOPLE}\b|\b(?:is|are) (?:single|engaged)\b`,
    // Health and disability
    String.raw`\b(?:disabilit\w*|disabled|handicap\w*|impair\w*|wheelchairs?|deaf\w*|blind(?:ness)?|autis\w*|adhd|dyslexi\w*|neurodiver\w*|special needs|illness\w*|sick\w*|diseases?|diabet\w*|cancer|depression|anxiety|medical|mental health|healthy|health (?:conditions?|problems?|issues?|status)|hiv|addict\w*|alcoholi\w*|smok(?:es|ers?))\b`,
    // Private life, belief and appearance
    String.raw`\b(?:sexual\w*|gay|lesbians?|bisexuals?|homosexuals?|heterosexuals?|queer|lgbt\w*|politic\w*|trade unions?|union members?|veterans?|criminal\w*|convict\w*|arrest\w*)\b`,
    String.raw`\b(?:personality|attractive|beautiful|handsome|good.?looking|ugly|tattoos?|overweight|obese|home address|neighbou?rhoods?|post ?codes?|zip codes?)\b`,
  ].join("|"),
  "i",
);

/** Ordinary work that the patterns above would stop. */
const ORDINARY = /\b(?:parent|child)[ -](?:class|component|process|node)(?:es|s)?\b|\bblind (?:test|index)\w*\b|\bcancer research\b|\bsmoke test\w*\b|\bcriminal law\b/gi;

/** Whether a text asks about who somebody is, rather than what they have done. */
export function isProtected(original: string): boolean {
  // Accents, invisible characters and look-alike widths must not hide a word.
  const text = original.normalize("NFKD").replace(/[\p{M}\p{Cf}]/gu, "").replace(ORDINARY, " ");
  return ALWAYS.test(text) || ORIGIN.test(text.replace(ABOUT_WORK, " "));
}
