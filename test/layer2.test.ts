import { describe, expect, it } from 'vitest';
import { Layer2Detector } from '../src/engine/layer2/rules.js';
import { resolveOverlaps } from '../src/engine/twin/overlap.js';

const layer2 = new Layer2Detector();
const find = (text: string) => resolveOverlaps(layer2.detect(text));
const spans = (text: string, category: string) =>
  find(text)
    .filter((f) => f.category === category)
    .map((f) => f.text);

describe('the worked example from the spec', () => {
  it('catches "Inspector Sharma at the Hazratganj station"', () => {
    // This sentence is why Layer 2 is a gazetteer and not a newswire-trained
    // model: the model knows neither "Hazratganj" nor that "Inspector" is a rank.
    const found = find('Please ask Inspector Sharma at the Hazratganj station.');
    expect(found.map((f) => `${f.category}:${f.text}`)).toEqual(
      expect.arrayContaining(['PERSON:Inspector Sharma', 'PLACE:Hazratganj station']),
    );
  });
});

describe('PERSON', () => {
  it('takes the designation and the name together', () => {
    expect(spans('Order issued to Naib Tehsildar Pandey today.', 'PERSON')).toContain(
      'Naib Tehsildar Pandey',
    );
  });

  it('reads honorifics and initials', () => {
    expect(spans('received from Shri R. K. Verma, Junior Engineer', 'PERSON')).toContain(
      'Shri R. K. Verma',
    );
    expect(spans('Referred by Dr. Meena Rao of the hospital.', 'PERSON')).toContain(
      'Dr. Meena Rao',
    );
  });

  it('uses the surname list when there is no anchor in front', () => {
    expect(spans('Patient: Kamla Bai, 62/F', 'PERSON')).toContain('Kamla Bai');
    expect(spans('1. Ashok Kumar Singh received the pension.', 'PERSON')).toContain(
      'Ashok Kumar Singh',
    );
  });

  it('does not invent people out of ordinary prose', () => {
    const memo =
      'All heads of offices are requested to ensure that files marked urgent are ' +
      'disposed of within seven working days.';
    expect(spans(memo, 'PERSON')).toEqual([]);
  });

  it('never matches a shouted heading', () => {
    // WORD requires a lowercase letter, so all-caps text cannot anchor anything.
    expect(find('NOTICE INVITING TENDER — SUPERINTENDING ENGINEER')).toEqual([]);
  });

  it('does not run a designation into the next paragraph', () => {
    // Regression: \\s+ crossed blank lines and produced a PERSON spanning
    // "Junior Engineer" plus the first capitalised word of the next paragraph.
    const text = 'Shri R. K. Verma, Junior Engineer\n\nReference is invited to the file.';
    for (const f of find(text)) {
      expect(f.text, `${f.category} crossed a paragraph`).not.toContain('\n');
    }
  });

  it('does not treat the tail of a long designation as a surname', () => {
    // Regression: "Consultant Neurologist" backtracked to "Consultant" + a
    // "name" of "Neurologist".
    expect(spans('Dear Consultant Neurologist,', 'PERSON')).toEqual([]);
    expect(spans('Dear Consultant Neurologist,', 'DESIGNATION')).toContain(
      'Consultant Neurologist',
    );
  });
});

describe('relational anchors', () => {
  it('reads a name after a spelled-out relation', () => {
    expect(spans('wife of Abdul Kalim, resident of Itaunja', 'PERSON')).toContain('Abdul Kalim');
  });

  it('reads the name BEFORE the relation as well', () => {
    // Regression: the first version anchored only the name that followed, so in a
    // pension list "Ram Avtar, s/o Bhola Deen" lost the applicant -- the person the
    // file is actually about. The corpus reported the subject of every such line as
    // a miss.
    const found = spans('1. Ram Avtar, s/o Bhola Deen, resident of Itaunja', 'PERSON');
    expect(found).toContain('Ram Avtar');
    expect(found).toContain('Bhola Deen');
  });

  it('matches the abbreviated forms in the case real documents use', () => {
    // Regression: a character class of [SDW] matched nothing in a corpus full of
    // lower-case "s/o" and "w/o".
    for (const line of ['s/o Bhola Deen', 'W/o Ram Avtar', 'd/O Kamla Bai']) {
      expect(find(line).some((f) => f.category === 'PERSON'), line).toBe(true);
    }
  });

  it('keeps the abbreviated anchor silent, because it is genuinely ambiguous', () => {
    // "w/o" is "wife of" in a pension file and "without" in a stores note. The
    // value is still substituted; nobody is interrupted over it.
    const found = find('Consignment received w/o Guard Plate and w/o Test Certificate');
    const people = found.filter((f) => f.category === 'PERSON');
    expect(people.length).toBeGreaterThan(0);
    for (const f of people) expect(f.severity).toBe('low');
  });

  it('catches a settlement no place list holds', () => {
    expect(spans('resident of Itaunja, pargana Mahona', 'PLACE')).toContain('Itaunja');
    expect(spans('village Nagram, tehsil Malihabad', 'PLACE')).toContain('Nagram');
  });

  it('reads a firm behind the M/s prefix', () => {
    // "Udyog" is on no org-tail list, so the prefix is the only anchor.
    expect(spans('awarded to M/s Bharat Udyog on the recommendation', 'ORG')).toContain(
      'Bharat Udyog',
    );
  });

  it('redacts the whole office name, not just the post inside it', () => {
    // Regression: capturing only the trailing name left "Office of the" behind,
    // which is most of the identifying string.
    expect(spans('forwarded to the Office of the District Magistrate', 'ORG')).toContain(
      'Office of the District Magistrate',
    );
  });

  it('does not fire on the phrases these anchors sit closest to', () => {
    for (const line of [
      'Parcels were collected from the Post Office at 11:00',
      'The resident doctor on night duty signed the register',
      'the village level worker collected the immunisation cards',
      'Heads of the sections concerned will ensure that the register of the current month',
    ]) {
      expect(find(line), line).toEqual([]);
    }
  });
});

describe('PLACE', () => {
  it('reads administrative suffixes, and includes the suffix in the span', () => {
    // Redacting "Kakori" and leaving "block" behind is a half-done job.
    expect(spans('recommended for Kakori block this month', 'PLACE')).toContain('Kakori block');
  });

  it('does not capture lowercase prose before a suffix', () => {
    // Regression: a case-insensitive rule turned "recommended by the Block
    // Development Officer" into a PLACE of "by the".
    expect(spans('Both cases recommended by the Block Development Officer.', 'PLACE')).toEqual(
      [],
    );
  });

  it('prefers PLACE over PERSON when a word is both a surname and a place', () => {
    // "Nagar" is in both lists. A known place wins.
    const found = find('resident of Gomti Nagar, Lucknow');
    expect(found.find((f) => f.text === 'Gomti Nagar')?.category).not.toBe('PERSON');
  });
});

describe('ORG', () => {
  it('reads organisation tails', () => {
    expect(spans('The firm Ganga Infra Works has applied.', 'ORG')).toContain(
      'Ganga Infra Works',
    );
    expect(spans('Referred from Balrampur Hospital yesterday.', 'ORG')).toContain(
      'Balrampur Hospital',
    );
  });

  it('reads an office whose type word comes first', () => {
    expect(spans('Verified by the clerk at Tehsil Sadar today.', 'ORG')).toContain('Tehsil Sadar');
  });

  it('reads a division with its numeral', () => {
    expect(spans('vouchers of PWD Division II were checked', 'ORG')).toContain(
      'PWD Division II',
    );
  });
});

describe('DESIGNATION', () => {
  it('stands alone when no name follows', () => {
    expect(spans('The Executive Engineer will inspect the works.', 'DESIGNATION')).toContain(
      'Executive Engineer',
    );
  });

  it('is protected even where the category is genuinely ambiguous', () => {
    // "First Appellate Authority" is a designation, but "Authority" is also an
    // organisation tail, so the org rule claims it. Either way the value is
    // substituted; the corpus reports it as mislabelled-but-protected rather than
    // pretending one reading is obviously right.
    const found = find('Appeal lies with the First Appellate Authority.');
    expect(found.some((f) => f.text.includes('Appellate Authority'))).toBe(true);
  });

  it('is low severity, so a job title alone never interrupts anyone', () => {
    const found = find('The Executive Engineer will inspect the works.');
    for (const f of found.filter((x) => x.category === 'DESIGNATION')) {
      expect(f.severity).toBe('low');
    }
  });
});

describe('the layer is cuttable', () => {
  it('produces nothing when constructed with no rules', () => {
    expect(new Layer2Detector([]).detect('Inspector Sharma at Hazratganj')).toEqual([]);
  });
});
