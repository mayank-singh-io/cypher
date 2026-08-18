import type { Detector, Finding, Severity } from '../types.js';
import { DESIGNATIONS, HONORIFICS, ORG_TAILS, ORGS } from './gazetteer/designations.js';
import { PLACES, PLACE_SUFFIXES } from './gazetteer/places.js';
import { SURNAMES } from './gazetteer/surnames.js';

/**
 * Layer 2 — the things with no fixed format: people, organisations, places,
 * designations.
 *
 * Rules and gazetteers rather than a bundled model. Two reasons, one measured and
 * one structural. Measured: this domain is transliterated Hindi and Indian place
 * names, which is where a newswire-trained NER model is weakest, and the corpus
 * report says whether that judgement was right. Structural: this whole file sits
 * behind the Detector interface, so it is removable in one line, and a model can
 * later be added as a second stage without touching anything upstream.
 *
 * The approach is anchor-first. A capitalised word on its own is not evidence of
 * anything — half a government noting is capitalised. What is evidence is a
 * closed-vocabulary anchor next to it: an honorific, a designation, a known
 * surname, an organisation tail, an administrative suffix. No anchor, no finding.
 * That is why this reports misses rather than noise.
 */

/**
 * A single capitalised token.
 *
 * Two alternatives, because the simple form cannot match "D'Souza": it needs a
 * lowercase letter straight after the capital, and that name has an apostrophe
 * there. The corpus caught this as a missed PERSON.
 *
 * Both alternatives require a lowercase letter somewhere, so SHOUTED HEADINGS and
 * acronyms like PWD never match.
 *
 * Wrapped in a non-capturing group, because it is interpolated into larger
 * patterns and a bare top-level `|` splits whatever encloses it.
 */
const WORD = String.raw`(?:[A-Z][a-z]*(?:['’-][A-Z]?[a-z]+)+|[A-Z][a-z]+)`;
const INITIAL = String.raw`[A-Z]\.`;
const NAME = String.raw`(?:${INITIAL}\s*){0,3}${WORD}(?:\s+(?:${INITIAL}\s*)?${WORD}){0,3}`;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const byLengthDesc = (list: readonly string[]) => [...list].sort((a, b) => b.length - a.length);

/**
 * Same-line separator between an anchor and the name it vouches for.
 *
 * Plain \s+ crosses blank lines, which turned "…, Junior Engineer\n\nReference
 * is invited…" into a single PERSON spanning the designation and the first word
 * of the next paragraph.
 */
const GAP = String.raw`[ \t]+`;
const alt = (list: readonly string[]) => byLengthDesc(list).map(escape).join('|');

const DESIGNATION_ALT = alt(DESIGNATIONS);
/**
 * Words that lead an office name rather than follow it. "Tehsil Sadar" and
 * "Thana Hazratganj" are organisations whose type word comes first, which the
 * tail-based rule structurally cannot see.
 */
const ORG_HEAD_ALT = alt(['Tehsil', 'Thana', 'Chowki', 'Circle', 'Zone', 'Mandal', 'Nagar Nigam']);
const HONORIFIC_ALT = alt(HONORIFICS);
const ORG_TAIL_ALT = alt(ORG_TAILS);
const ORG_ALT = alt(ORGS);
const PLACE_ALT = alt(PLACES);
// Both capitalisations spelled out, rather than an /i/ flag on the whole rule.
// With /i/ the capitalised-word capture matched lowercase prose, so "recommended
// by the Block Development Officer" yielded a PLACE of "by the".
const PLACE_SUFFIX_ALT = alt(
  PLACE_SUFFIXES.flatMap((w) => [w, w[0]!.toUpperCase() + w.slice(1)]),
);
const SURNAME_SET = new Set(SURNAMES.map((s) => s.toLowerCase()));
const PLACE_SET = new Set(PLACES.map((s) => s.toLowerCase()));

/** Every word appearing anywhere in the designation vocabulary. */
const DESIGNATION_WORDS = new Set(
  DESIGNATIONS.flatMap((d) => d.split(/\s+/)).map((w) => w.toLowerCase()),
);

const isAllDesignationWords = (span: string): boolean => {
  const words = span.trim().split(/\s+/).filter(Boolean);
  return words.length > 0 && words.every((w) => DESIGNATION_WORDS.has(w.toLowerCase()));
};

interface Rule {
  id: string;
  re: RegExp;
  /** Which capture group carries the span to redact. 0 means the whole match. */
  group: number;
  category: Finding['category'];
  severity: Severity;
  /** Extra confirmation beyond the regex. */
  confirm?: (match: RegExpExecArray) => boolean;
}

const lastWordOf = (s: string) => s.trim().split(/\s+/).pop() ?? '';

const RULES: Rule[] = [
  // "Inspector Sharma", "Naib Tehsildar Pandey" — the designation is part of the
  // person as written, and redacting the pair together is what a reader expects.
  {
    id: 'person-by-designation',
    re: new RegExp(String.raw`\b(?:${DESIGNATION_ALT})${GAP}(${NAME})`, 'g'),
    group: 0,
    category: 'PERSON',
    severity: 'high',
    // (B) A long designation degrades into short-designation + name: the engine
    // tries "Consultant Neurologist", fails to find a name after it, backtracks
    // to "Consultant", and claims "Neurologist" is a surname. So the name part
    // must not be built purely out of designation vocabulary.
    confirm: (m) => !isAllDesignationWords(m[1] ?? ''),
  },
  // "Shri R. K. Verma", "Dr. Meena Rao", "Smt. Anita Joshi"
  {
    id: 'person-by-honorific',
    re: new RegExp(String.raw`\b(?:${HONORIFIC_ALT})${GAP}(${NAME})`, 'g'),
    group: 0,
    category: 'PERSON',
    severity: 'high',
  },
  // "Kamla Bai", "Ashok Kumar Singh" — no anchor in front, so the surname itself
  // has to vouch for it.
  {
    id: 'person-by-surname',
    re: new RegExp(String.raw`\b(${NAME})`, 'g'),
    group: 1,
    category: 'PERSON',
    severity: 'medium',
    confirm: (m) => {
      const span = (m[1] ?? '').trim();
      const words = span.split(/\s+/);
      if (words.length < 2) return false;
      if (!SURNAME_SET.has(lastWordOf(span).toLowerCase())) return false;
      // "Nagar" is a surname and also half the place names in the district.
      // When a span is a known place, it is a place.
      return !PLACE_SET.has(span.toLowerCase());
    },
  },
  // "Balrampur Hospital", "Shreeji Constructions", "PWD Division II"
  {
    id: 'org-by-tail',
    re: new RegExp(String.raw`\b((?:${WORD}|${ORG_ALT})(?:\s+${WORD})*\s+(?:${ORG_TAIL_ALT})(?:\s+[IVX]+)?)`, 'g'),
    group: 1,
    category: 'ORG',
    severity: 'medium',
  },
  // "Tehsil Sadar", "Thana Hazratganj" — type word first.
  {
    id: 'org-by-head',
    re: new RegExp(String.raw`\b((?:${ORG_HEAD_ALT})${GAP}(?:${WORD}))`, 'g'),
    group: 1,
    category: 'ORG',
    severity: 'medium',
  },
  {
    id: 'org-known',
    re: new RegExp(String.raw`\b(${ORG_ALT})\b`, 'g'),
    group: 1,
    category: 'ORG',
    severity: 'medium',
  },
  // "Kakori block", "Hazratganj police station". The suffix is part of the span:
  // redacting "Kakori" and leaving "block" behind reads as a half-done job, and
  // the corpus scored it as under-covered, which is the correct complaint.
  {
    id: 'place-by-suffix',
    re: new RegExp(
      String.raw`\b((?:${WORD})(?:\s+(?:${WORD}))?${GAP}(?:police${GAP})?(?:${PLACE_SUFFIX_ALT}))\b`,
      'g',
    ),
    group: 1,
    category: 'PLACE',
    severity: 'medium',
  },
  {
    id: 'place-known',
    re: new RegExp(String.raw`\b(${PLACE_ALT})\b`, 'g'),
    group: 1,
    category: 'PLACE',
    severity: 'medium',
  },
  // A designation with no name after it is still a designation.
  {
    id: 'designation',
    re: new RegExp(String.raw`\b(${DESIGNATION_ALT})\b`, 'g'),
    group: 1,
    category: 'DESIGNATION',
    severity: 'low',
  },
];

export class Layer2Detector implements Detector {
  readonly name = 'layer2';

  constructor(private readonly rules: Rule[] = RULES) {}

  detect(text: string): Finding[] {
    const out: Finding[] = [];

    for (const rule of this.rules) {
      rule.re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = rule.re.exec(text)) !== null) {
        if (m[0].length === 0) {
          rule.re.lastIndex++;
          continue;
        }
        if (rule.confirm && !rule.confirm(m)) continue;

        const captured = rule.group === 0 ? m[0] : m[rule.group];
        if (!captured) continue;

        // Offsets must point at the captured group, not the whole match.
        const offset = rule.group === 0 ? 0 : m[0].indexOf(captured);
        if (offset < 0) continue;

        out.push({
          start: m.index + offset,
          end: m.index + offset + captured.length,
          text: captured,
          category: rule.category,
          severity: rule.severity,
          detector: `${this.name}:${rule.id}`,
        });
      }
    }

    return out;
  }
}
