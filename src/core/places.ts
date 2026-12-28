export const CONTINENTS: Record<string, string> = {
  Europe: 'AL AT BA BE BG BY CH CY CZ DE DK EE ES FI FR GB GR HR HU IE IS IT LT LU LV MD ME MK MT NL NO PL PT RO RS RU SE SI SK TR UA XK',
  Asia: 'AE AF AM AZ BD BH BN BT CN GE HK ID IL IN IQ IR JO JP KG KH KP KR KW KZ LA LB LK MM MN MO MV MY NP OM PH PK PS QA SA SG SY TH TJ TL TM TW UZ VN YE',
  'North America': 'BS CA CR CU DO GT HN HT JM MX NI PA PR SV TT US',
  'South America': 'AR BO BR CL CO EC GY PE PY SR UY VE',
  Africa: 'AO BF BJ BW CD CG CI CM DJ DZ EG ET GA GH GM GN KE LR LY MA MG ML MR MU MW MZ NA NE NG RW SD SL SN SO TD TG TN TZ UG ZA ZM ZW',
  Oceania: 'AU FJ NC NZ PG',
};
const OF = new Map(Object.entries(CONTINENTS).flatMap(([k, v]) => v.split(' ').map((c) => [c, k] as const)));
export const continentOf = (iso: string) => OF.get(iso) ?? 'Other';
const dn = new Intl.DisplayNames(['en'], { type: 'region' });
export const countryName = (iso: string) => { try { return dn.of(iso) ?? iso; } catch { return iso; } };
/** Network addresses that would collide with pages of the site. */
export const RESERVED_IDS = ['admin', 'api', 'assets', 'coverage', 'coverage-updates', 'about', 'new'];
