// Strips honorifics, titles and degree post-nominals from author names for public display.
//
// Bylines in scholarly publishing (Crossref, JATS, Google Scholar) carry names only:
// titles such as "Dr", "Prof." or "Rev. Sr." and degrees such as "PhD" are not part
// of the name. Authors often type them in anyway, so every public output passes names
// through cleanAuthorName(). The stored data stays exactly as the author entered it.
//
// The rules are kept conservative so real names are never damaged:
//  - Prefixes are removed only from the start of the name (or of a "Surname, Given" part).
//  - Words that are also common names (Justice, Prince, Elder, Imam, Sen) are not treated as titles,
//    or only with a full stop ("Imam." but not "Imam").
//  - Degrees that look like initials (MA, BA, MD, RN, "M.A.") are never removed.
//  - If cleaning would leave nothing, the original name is returned.
//
// Keep in sync with: ijsds-scholarly-forge/src/lib/authorNames.ts and
// ijsds-scholarly-forge/api/article/[slug].ts (the Vercel function has no shared imports).

// Prefix titles. Matched case-insensitively, with or without a trailing full stop.
const PREFIX_TITLES = [
  // Academic and professional
  'Dr', 'Doctor', 'Prof', 'Professor', 'Assoc Prof', 'Associate Professor', 'Asst Prof',
  'Assistant Professor', 'Emeritus Professor', 'Engr', 'Barr', 'Barrister', 'Pharm', 'Arc',
  'Tpl', 'Surv', 'Sw', 'Nurse', 'Lect', 'Lecturer',
  // Courtesy
  'Mr', 'Mrs', 'Ms', 'Miss', 'Mx', 'Mister', 'Madam', 'Mdm', 'Sir', 'Dame',
  // Religious
  'Rev', 'Revd', 'Reverend', 'Very Rev', 'Rt Rev', 'Most Rev', 'Fr', 'Father', 'Sr', 'Sister',
  'Br', 'Bro', 'Brother', 'Pastor', 'Pst', 'Apostle', 'Bishop', 'Archbishop', 'Evang',
  'Evangelist', 'Deacon', 'Deaconess', 'Dcn', 'Ustaz', 'Ustadh', 'Rabbi',
  'Venerable', 'Ven', 'Prophet', 'Prophetess',
  // Traditional, civic and military
  'Chief', 'Alhaji', 'Alh', 'Alhaja', 'Hajia', 'Hajiya', 'Mallam', 'Malam', 'Hon',
  'Honourable', 'Honorable', 'HRH', 'HRM', 'Senator', 'Amb', 'Ambassador',
  'Comrade', 'Comr', 'Capt', 'Col', 'Gen', 'Lt', 'Sgt', 'Cdr', 'Cmdr', 'Brig', 'Maj Gen',
];

// Titles that need a trailing full stop to count, because without one they could be part of a name.
// (Sen, Imam, Sheikh and Haji are also surnames; Justice, Prince, Major, Elder and Lady are given names.)
const DOTTED_ONLY = ['Eng', 'Arch', 'Maj', 'Sis', 'Dn', 'Pr', 'Sen', 'Imam', 'Sheikh', 'Haji', 'HE'];

// Degrees and post-nominals that can safely be removed anywhere after the name.
const SAFE_POSTNOMINALS = [
  'PhD', 'Ph D', 'DPhil', 'D Phil', 'MPhil', 'M Phil', 'EdD', 'Ed D', 'DSc', 'D Sc', 'DLitt',
  'PharmD', 'Pharm D', 'DBA', 'MBBS', 'MBChB', 'MSc', 'M Sc', 'BSc', 'B Sc', 'MEd', 'M Ed',
  'BEd', 'B Ed', 'MBA', 'MPA', 'MPH', 'MSW', 'BSW', 'LLB', 'LL B', 'LLM', 'LL M', 'BTech',
  'B Tech', 'MTech', 'M Tech', 'BEng', 'B Eng', 'MEng', 'M Eng', 'HND', 'OND', 'PGD', 'PGDE',
  'Esq', 'FWACS', 'FWACP', 'FMCPH', 'FMCP', 'FRCS', 'FRCP', 'FNIM', 'MNIM', 'FCA', 'ACA',
  'ACCA', 'FCCA', 'CPA', 'CNA', 'FCIB', 'FNSE', 'MNSE', 'FCIPM', 'MCIPM', 'mni', 'RSW',
  'FNASW', 'MNASW', 'FHEA', 'SFHEA',
];

// Bare trailing degrees (no comma or brackets) are removed only when they cannot be initials.
const SAFE_TRAILING = [
  'PhD', 'Ph D', 'DPhil', 'MPhil', 'EdD', 'DSc', 'PharmD', 'MSc', 'BSc', 'MEd', 'BEd', 'Esq', 'mni',
  'MBBS', 'LLB', 'LLM', 'MBA', 'MPH', 'MSW', 'FWACS', 'FMCPH', 'FNIM', 'MNIM', 'FNSE', 'MNSE',
];

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Case-insensitive letters without the regex "i" flag: "Dr" -> "[Dd][Rr]".
const anyCase = (s) =>
  escapeRe(s).replace(/[A-Za-z]/g, (c) => `[${c.toUpperCase()}${c.toLowerCase()}]`);

// Degrees written in mixed case ("PhD", "MSc") match in any case ("PHD", "Msc").
// All-capital ones ("MBA", "LLB") must be capitals, so names such as "Mba" are safe.
const degreePart = (part) => (/[a-z]/.test(part) ? anyCase(part) : escapeRe(part));

// "Ph D" matches "PhD", "Ph.D", "Ph. D.", "Ph.D." and so on.
const degreePattern = (t) => t.split(' ').map(degreePart).join('\\.?\\s*') + '\\.?';

const byLength = (list) => [...list].sort((a, b) => b.length - a.length);

const PREFIX_ALT = [
  ...byLength(PREFIX_TITLES).map((t) => t.split(' ').map(anyCase).join('\\.?\\s+') + '\\.?'),
  ...DOTTED_ONLY.map((t) => anyCase(t) + '\\.'),
].join('|');

// A title must be followed by a space, a bracket or the end, or end in a full stop
// directly before a capital ("Dr.Ade"). This keeps names such as "Drake" or "Miss." safe.
const PREFIX_END = '(?:(?<=\\.)(?=[A-Z\\u00C0-\\u00DE])|(?=[\\s(]|$))';

// A prefix, or a bracketed one, at the start: "Dr. ", "(Mrs.) ", "Rev. Sr. ".
const LEADING_PREFIX_RE = new RegExp(`^(?:(?:${PREFIX_ALT})${PREFIX_END}\\s*|\\((?:${PREFIX_ALT})\\)\\s*)`);
const POSTNOMINAL_ALT = byLength(SAFE_POSTNOMINALS).map(degreePattern).join('|');
const POST_TOKEN = `(?:${POSTNOMINAL_ALT})`;
// Brackets holding only titles or degrees: "(PhD)", "(Ph.D, FNIM)", "(Mrs)".
const BRACKET_ITEM = `(?:${POSTNOMINAL_ALT}|${PREFIX_ALT})`;
const BRACKET_RE = new RegExp(`\\s*\\(\\s*${BRACKET_ITEM}(?:\\s*[,;/&]\\s*${BRACKET_ITEM})*\\s*\\)`, 'g');
// Comma-separated run of degrees: ", PhD", ", Ph.D., FCA" (followed by another comma or the end).
const COMMA_POST_RE = new RegExp(`,\\s*${POST_TOKEN}(?:\\s*[,;]?\\s*${POST_TOKEN})*(?=\\s*(?:,|$))`, 'g');
// Bare trailing degree: "Adeoti A. B. PhD".
const TRAILING_RE = new RegExp(`\\s+(?:${byLength(SAFE_TRAILING).map(degreePattern).join('|')})$`);

const tidy = (s) =>
  s
    .replace(/\s+/g, ' ')
    .replace(/\s+,/g, ',')
    .replace(/,{2,}/g, ',')
    .replace(/^[\s,;.]+|[\s,;]+$/g, '')
    .trim();

const hasLetters = (s) => /[A-Za-z\u00C0-\uFFFF]/.test(s);

const stripLeading = (s) => {
  let out = s;
  for (let i = 0; i < 6; i += 1) {
    const next = out.replace(LEADING_PREFIX_RE, '');
    if (next === out) break;
    out = next;
  }
  return out;
};

/**
 * Returns the author's name without honorifics or degrees.
 * "Dr. Mackintosh, Chinyere Linda (Ph.D)" -> "Mackintosh, Chinyere Linda"
 * "PROFESSOR CHINWE NWANNA" -> "CHINWE NWANNA"
 */
export function cleanAuthorName(name) {
  if (name === null || name === undefined) return '';
  const original = String(name).replace(/\s+/g, ' ').trim();
  if (!original) return '';

  let s = original.replace(BRACKET_RE, '');
  for (let i = 0; i < 3; i += 1) {
    const before = s;
    s = s.replace(COMMA_POST_RE, '');
    s = tidy(s).replace(TRAILING_RE, '');
    if (s === before) break;
  }
  // Titles at the start of the name, and after a comma ("Surname, Dr. Given" or a trailing ", Dr").
  // A part that is only a title is dropped, except the first part, which may be a surname such as "Bishop".
  s = s
    .split(',')
    .map((part, i) => {
      const cleaned = stripLeading(part.trim());
      if (hasLetters(cleaned)) return cleaned;
      return i === 0 ? part.trim() : '';
    })
    .filter(Boolean)
    .join(', ');
  s = tidy(s).replace(TRAILING_RE, '');
  s = tidy(s);

  return hasLetters(s) ? s : original;
}

/** Returns a copy of an authors array with each `name` cleaned. Other fields are untouched. */
export function cleanAuthors(authors) {
  if (!Array.isArray(authors)) return authors;
  return authors.map((a) => {
    if (typeof a === 'string') return cleanAuthorName(a);
    if (a && typeof a === 'object' && typeof a.name === 'string') return { ...a, name: cleanAuthorName(a.name) };
    return a;
  });
}
