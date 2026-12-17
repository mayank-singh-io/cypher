/**
 * The text a department rule or codename is smoke-tested against.
 *
 * This exists to answer one question: would this rule fire constantly on ordinary
 * work? So it has to *be* ordinary work. The first version was a dense string of
 * reference numbers and codes, which made the breadth check nearly useless --
 * `npm run calibrate` showed that common words like "with", "from" and "that" did
 * not appear in it at all, so a two-character literal matching them looked exactly
 * as innocent as a genuine codename. The check could only catch the handful of
 * words that happened to be present.
 *
 * It is now representative prose at natural word frequencies, plus the punctuation
 * and digit runs a pattern needs to be timed against. The calibration script
 * measures the separation it produces and the shipped threshold is taken from that
 * measurement rather than from taste.
 *
 * The residual limit is real and stated in docs/design.md: a literal that is common in
 * the world but absent from this text cannot be caught here. The check is a net,
 * not a proof.
 */
const PROSE = `
Reference is invited to the letter received from the division on the subject cited
above, in reply to which nothing has been heard so far. The matter has been pursued
at a higher level and a reply is now awaited by return of post. It is requested that
the position may be intimated at an early date so that the file can be closed.

All heads of offices are requested to ensure that files marked urgent are disposed
of within seven working days. Section officers will maintain a movement register and
place it before the undersigned on the first working day of each month. Where a file
has been held for more than a week the reason for the delay is to be recorded on the
noting side, and where the delay is attributable to another office that office is to
be addressed directly with a copy to this branch.

During test check of the vouchers for the quarter it was noticed that the work order
had been issued before technical sanction was obtained. The contractor was paid
against a running bill without measurements having been recorded, and the entry in
the measurement book does not agree with the abstract. The matter is reported for
information and such action as may be considered appropriate.

The chair observed that progress on the two ongoing works is satisfactory and
directed that the remaining stretch should be completed before the onset of the
monsoon. The division was asked to submit a revised bar chart within a week, and it
was further decided that the quality control register would be produced at the next
review. The meeting ended with a vote of thanks to the chair.

On examination the patient was found to have pedal oedema and reduced breath sounds
at the left base. She has been advised an echocardiogram and will be reviewed with
the reports next week. Her treatment has been continued without change and she has
been asked to return earlier if the breathlessness worsens.

On the facts placed before me the period of limitation would begin to run from the
date on which the cause of action arose, and not from the date of knowledge, there
being no allegation of fraud or concealment. The suit as framed therefore appears to
be within time by a narrow margin, and it would be prudent to plead the dates with
precision. I would advise that the documents be paginated before they are filed.

The number of pending cases has been reported to the head of office, and the report
placed on the file shows that the amount sanctioned has not yet been drawn. A revised
statement is to be furnished with the next report so that the figures can be
reconciled against the treasury schedule before the accounts are closed.

The retry wrapper swallows the original error, so a permanent failure cannot be told
apart from a transient one in the logs. Please rethrow after the final attempt. The
cache key omits the tenant identifier, which will leak results across tenants once
this ships to more than one customer, and that is the only blocking comment. Every
other change in this review reads well and can go in as it stands.
`;

/**
 * Reference-shaped noise. Kept as a separate block so a pattern is still timed
 * against long digit runs and dense punctuation, which is where catastrophic
 * backtracking shows itself.
 */
const CODES = `
Reference PWD/LKO/EST/2024/0871 dated 04.03.2026, tender NIT-2026/0114, amounts
41,20,000 and 18,74,500, items 1234567890123456789, aaaaaaaaaaaaaaaaaaaaaaaaaaaa,
codes ABCDE1234F / SBIN0001234 / 27ABCPE1234F1ZB, challan 234567890125, gate pass
567890123459, weighbridge 678901234561, meter 9812345670, receipt 123456789012.
`;

export const SAMPLE_TEXT = (PROSE + CODES).repeat(2);
