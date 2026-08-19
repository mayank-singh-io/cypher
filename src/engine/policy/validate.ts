import { ALL_CATEGORIES } from '../types.js';
import type { Category, Severity } from '../types.js';
import { SAMPLE_TEXT } from './sample-text.js';
import {
  POLICY_VERSION,
  type PolicyProblem,
  type PolicyRule,
  type PolicyTerm,
  type ValidatedPolicy,
} from './types.js';

// Derived, not restated: a department could otherwise be silently refused a category
// the engine supports, because this list had drifted from the union.
const CATEGORIES = new Set<Category>(ALL_CATEGORIES);
const SEVERITIES = new Set<Severity>(['high', 'medium', 'low']);

const MAX_PATTERN_LENGTH = 300;

/**
 * Minimum lengths, and why they differ.
 *
 * A `term` is a DETECTION: a codename the department wants redacted. If it is too
 * short or too common the cost is noise, which is bounded and visible, and the
 * department declared it deliberately. Short real codenames exist -- "Setu",
 * "Kite" -- so the floor here is only high enough to stop a single stray
 * character, and the breadth check below does the real work.
 *
 * An `allow` entry is a SUPPRESSION: it removes findings outright. If it is too
 * short the cost is a value silently reaching the provider, which is the failure
 * the product exists to prevent. "PWD" would silence every finding containing
 * those three letters. So the suppression floor is strictly higher than the
 * detection floor, and deliberately so.
 */
const MIN_TERM_LENGTH = 2;
const MIN_ALLOW_LENGTH = 4;

/**
 * And a ceiling, which the floor alone did not provide.
 *
 * An entry this long is not a value, it is a passage, and a passage is how someone
 * disables the product using only permitted settings: paste the prompt in as an
 * allow entry and every value inside it goes quiet. Narrowing the match direction
 * removed most of that, and this removes the rest.
 */
const MAX_ALLOW_LENGTH = 120;

/**
 * Density, not an absolute count, so the threshold means the same thing whatever the
 * sample length. An absolute cap of 60 let "the" through at 24 hits, which was the
 * original failure.
 *
 * The value is a measured coverage choice, not a discovered boundary. `npm run
 * calibrate` shows there is NO clean gap between the two populations: plausible
 * codenames measure exactly 0.00 per KB in the sample, while ordinary words run
 * continuously from 0.34 ("dated") to 16.49 ("the"). So any threshold is a decision
 * about how many ordinary words to catch, and it is recorded as such:
 *
 *   0.5/KB  catches 24 of 30 common words tested   <- shipped
 *   1.0/KB  catches 19 of 30
 *   2.0/KB  catches 12 of 30
 *
 * 0.5 means a literal must occur at least three times in ~6KB of unrelated prose to
 * be refused, so a single coincidental appearance does not disqualify a real
 * codename. The words it still misses are ones occurring only twice in the sample.
 *
 * The structural limit, which no threshold fixes: a literal that is common in the
 * world but absent from this sample cannot be caught here. The check is a net, not a
 * proof, and the four-character allow-list floor is what guards the direction where
 * being wrong actually costs protection.
 */
const MAX_TERM_HITS_PER_KB = 0.5;
/** A department rule runs on every prompt, so its cost is the user's cost. */
const PATTERN_TIME_BUDGET_MS = 15;

const SMOKE = SAMPLE_TEXT;

/**
 * Nested unbounded quantifiers -- (a+)+ , (a*)* , (\d+)+ and friends.
 *
 * Not a proof of safety, which is why the timing smoke test below runs as well.
 * A department cannot be expected to reason about backtracking, so the engine has
 * to refuse the pattern rather than hang the composer on a long paste.
 */
const NESTED_QUANTIFIER = /\([^)]*[+*][^)]*\)\s*[+*]/;

function validatePattern(source: string, ignoreCase: boolean, where: string): PolicyProblem[] {
  const problems: PolicyProblem[] = [];

  if (source.length === 0) {
    problems.push({ where, message: 'pattern is empty' });
    return problems;
  }
  if (source.length > MAX_PATTERN_LENGTH) {
    problems.push({
      where,
      message: `pattern is ${source.length} characters, over the ${MAX_PATTERN_LENGTH} limit`,
    });
    return problems;
  }
  if (NESTED_QUANTIFIER.test(source)) {
    problems.push({
      where,
      message: 'pattern nests one unbounded quantifier inside another, which can hang the browser',
    });
    return problems;
  }

  let re: RegExp;
  try {
    re = new RegExp(source, ignoreCase ? 'gi' : 'g');
  } catch (err) {
    problems.push({ where, message: `pattern does not compile: ${(err as Error).message}` });
    return problems;
  }

  // A pattern that matches nothing at all would loop forever in the scan.
  const empty = new RegExp(`^(?:${source})$`, ignoreCase ? 'i' : '');
  if (empty.test('')) {
    problems.push({ where, message: 'pattern matches the empty string' });
    return problems;
  }

  const started = Date.now();
  let hits = 0;
  re.lastIndex = 0;
  for (let m = re.exec(SMOKE); m !== null && hits < 5000; m = re.exec(SMOKE)) {
    hits++;
    if (m[0].length === 0) re.lastIndex++;
    if (Date.now() - started > PATTERN_TIME_BUDGET_MS) break;
  }
  const elapsed = Date.now() - started;

  if (elapsed > PATTERN_TIME_BUDGET_MS) {
    problems.push({
      where,
      message: `pattern took over ${PATTERN_TIME_BUDGET_MS}ms on ${Math.round(
        SMOKE.length / 1024,
      )}KB of sample text; it would make every prompt slow`,
    });
  }
  // A rule matching a large share of ordinary office text is not a rule.
  if (hits > 400) {
    problems.push({
      where,
      message: `pattern matched ${hits} times in sample office text; it is too broad to be a detection`,
    });
  }

  return problems;
}

/**
 * Breadth check for a literal term.
 *
 * No timing check: a literal with its metacharacters escaped cannot backtrack, so
 * the only way it can be a bad rule is by matching far too much.
 */
function validateLiteralBreadth(
  literal: string,
  ignoreCase: boolean,
  where: string,
): PolicyProblem[] {
  const escaped = literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`\\b${escaped}\\b`, ignoreCase ? 'gi' : 'g');
  const limit = Math.max(1, Math.ceil((SMOKE.length / 1024) * MAX_TERM_HITS_PER_KB));

  let hits = 0;
  re.lastIndex = 0;
  for (let m = re.exec(SMOKE); m !== null && hits <= limit; m = re.exec(SMOKE)) {
    hits++;
    if (m[0].length === 0) re.lastIndex++;
  }
  if (hits > limit) {
    return [
      {
        where,
        message: `literal "${literal}" matched more than ${MAX_TERM_HITS_PER_KB} times per KB of sample office text; it is too common to be a codename`,
      },
    ];
  }
  return [];
}

/**
 * Validate a parsed policy object.
 *
 * Returns what survived AND everything rejected. Callers must surface the
 * problems: silently dropping a department rule leaves someone believing they are
 * protected by a rule that is not running, which is the failure mode the whole
 * self-test exists to prevent, arriving through the config file instead.
 */
export function validatePolicy(input: unknown): ValidatedPolicy {
  const problems: PolicyProblem[] = [];
  const rules: PolicyRule[] = [];
  const terms: PolicyTerm[] = [];
  const allow: string[] = [];

  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return {
      policy: { version: POLICY_VERSION, department: '' },
      rules,
      terms,
      allow,
      problems: [{ where: 'policy', message: 'policy is not a JSON object' }],
    };
  }

  const p = input as Record<string, unknown>;

  if (p.version !== POLICY_VERSION) {
    problems.push({
      where: 'policy.version',
      message: `expected version ${POLICY_VERSION}, found ${JSON.stringify(p.version)}`,
    });
  }
  const department = typeof p.department === 'string' ? p.department : '';
  if (department.length === 0) {
    problems.push({ where: 'policy.department', message: 'department name is required' });
  }

  const seenIds = new Set<string>();
  const checkId = (id: unknown, where: string): string | null => {
    if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{1,48}$/.test(id)) {
      problems.push({ where, message: 'id must be lower-case letters, digits and hyphens' });
      return null;
    }
    if (seenIds.has(id)) {
      problems.push({ where, message: `duplicate id "${id}"` });
      return null;
    }
    seenIds.add(id);
    return id;
  };

  const checkCategory = (c: unknown, where: string): Category | null => {
    if (typeof c !== 'string' || !CATEGORIES.has(c as Category)) {
      problems.push({
        where,
        message: `category ${JSON.stringify(c)} is not one of ${[...CATEGORIES].join(', ')}`,
      });
      return null;
    }
    return c as Category;
  };

  const checkSeverity = (s: unknown, where: string): Severity | null => {
    if (typeof s !== 'string' || !SEVERITIES.has(s as Severity)) {
      problems.push({ where, message: `severity ${JSON.stringify(s)} is not high, medium or low` });
      return null;
    }
    return s as Severity;
  };

  for (const [i, raw] of (Array.isArray(p.rules) ? p.rules : []).entries()) {
    const where = `policy.rules[${i}]`;
    if (typeof raw !== 'object' || raw === null) {
      problems.push({ where, message: 'rule is not an object' });
      continue;
    }
    const r = raw as Record<string, unknown>;
    const id = checkId(r.id, `${where}.id`);
    const category = checkCategory(r.category, `${where}.category`);
    const severity = checkSeverity(r.severity, `${where}.severity`);
    if (typeof r.pattern !== 'string') {
      problems.push({ where: `${where}.pattern`, message: 'pattern must be a string' });
      continue;
    }
    const ignoreCase = r.ignoreCase === true;
    const patternProblems = validatePattern(r.pattern, ignoreCase, `${where}.pattern`);
    problems.push(...patternProblems);
    if (!id || !category || !severity || patternProblems.length > 0) continue;

    rules.push({
      id,
      category,
      severity,
      pattern: r.pattern,
      ...(ignoreCase ? { ignoreCase } : {}),
      ...(typeof r.description === 'string' ? { description: r.description } : {}),
      ...(typeof r.context === 'object' && r.context !== null
        ? { context: r.context as NonNullable<PolicyRule['context']> }
        : {}),
    });
  }

  for (const [i, raw] of (Array.isArray(p.terms) ? p.terms : []).entries()) {
    const where = `policy.terms[${i}]`;
    if (typeof raw !== 'object' || raw === null) {
      problems.push({ where, message: 'term is not an object' });
      continue;
    }
    const t = raw as Record<string, unknown>;
    const id = checkId(t.id, `${where}.id`);
    const category = checkCategory(t.category, `${where}.category`);
    const severity = checkSeverity(t.severity, `${where}.severity`);
    if (typeof t.literal !== 'string' || t.literal.trim().length < MIN_TERM_LENGTH) {
      problems.push({
        where: `${where}.literal`,
        message: `literal must be at least ${MIN_TERM_LENGTH} characters`,
      });
      continue;
    }
    // A literal is a pattern with the metacharacters escaped, so it gets the same
    // breadth scrutiny a rule does. Without this a two-character ignoreCase term
    // would match ordinary prose everywhere and nothing would refuse it.
    const literalProblems = validateLiteralBreadth(
      t.literal.trim(),
      t.ignoreCase === true,
      `${where}.literal`,
    );
    problems.push(...literalProblems);
    if (!id || !category || !severity || literalProblems.length > 0) continue;
    terms.push({
      id,
      category,
      severity,
      literal: t.literal,
      ...(t.ignoreCase === true ? { ignoreCase: true } : {}),
    });
  }

  for (const [i, raw] of (Array.isArray(p.allow) ? p.allow : []).entries()) {
    const where = `policy.allow[${i}]`;
    if (typeof raw !== 'string') {
      problems.push({ where, message: 'allow entry must be a string' });
      continue;
    }
    const literal = raw.trim();
    // A short allow entry suppresses far more than its author intends: "PWD"
    // would silence every finding containing those three letters.
    if (literal.length < MIN_ALLOW_LENGTH) {
      problems.push({
        where,
        message: `allow entry "${literal}" is under ${MIN_ALLOW_LENGTH} characters; it would suppress far more than intended`,
      });
      continue;
    }
    if (literal.length > MAX_ALLOW_LENGTH) {
      problems.push({
        where,
        message: `allow entry is ${literal.length} characters, over the ${MAX_ALLOW_LENGTH} limit; that is a passage, not a value`,
      });
      continue;
    }
    allow.push(literal);
  }

  return {
    policy: { version: POLICY_VERSION, department, ...(p.rules ? {} : {}) },
    rules,
    terms,
    allow,
    problems,
  };
}
