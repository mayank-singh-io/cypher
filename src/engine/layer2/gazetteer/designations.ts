/**
 * Designations and honorifics.
 *
 * These do double duty. On their own they are a DESIGNATION finding. Immediately
 * before a name they are the strongest anchor Layer 2 has — the whole reason
 * "Inspector Sharma" is findable without a model is that "Inspector" is a closed
 * vocabulary and "Sharma" only has to be plausible once something has vouched for
 * the position it sits in.
 *
 * Ordered longest-first at use, so "Naib Tehsildar" wins over "Tehsildar" and
 * "Sub Inspector" over "Inspector".
 */
export const DESIGNATIONS: readonly string[] = [
  // Revenue and district administration
  'District Magistrate', 'Additional District Magistrate', 'Sub Divisional Magistrate',
  'City Magistrate', 'Collector', 'Additional Collector', 'Naib Tehsildar',
  'Tehsildar', 'Kanungo', 'Lekhpal', 'Block Development Officer',
  'District Development Officer', 'District Social Welfare Officer',
  'Chief Development Officer', 'Commissioner', 'Divisional Commissioner',
  // Police
  'Senior Superintendent of Police', 'Superintendent of Police',
  'Additional Superintendent of Police', 'Deputy Superintendent of Police',
  'Circle Officer', 'Station House Officer', 'Sub Inspector', 'Head Constable',
  'Inspector', 'Constable',
  // Engineering
  'Chief Engineer', 'Superintending Engineer', 'Executive Engineer',
  'Assistant Engineer', 'Junior Engineer', 'Site Engineer',
  // Secretariat and audit
  'Principal Secretary', 'Additional Secretary', 'Joint Secretary',
  'Deputy Secretary', 'Under Secretary', 'Section Officer', 'Head Clerk',
  'Principal Accountant General', 'Accountant General', 'Chief Audit Officer',
  'First Appellate Authority', 'Public Information Officer', 'Appellate Authority',
  // Clinical
  'Chief Medical Officer', 'Chief Medical Superintendent', 'Medical Superintendent',
  'Senior Resident', 'Junior Resident', 'Consultant Neurologist',
  'Consultant Cardiologist', 'Cardiology consultant', 'Consultant Physician',
  'Consultant Surgeon', 'Consultant', 'Registrar', 'Staff Nurse', 'Matron',
  // Legal
  'District Judge', 'Additional District Judge', 'Civil Judge', 'Chief Judicial Magistrate',
  'Judicial Magistrate', 'Government Advocate', 'Standing Counsel', 'Advocate',
  'Notary', 'Oath Commissioner',
  // Generic office
  'Chairman', 'Chairperson', 'Managing Director', 'Director', 'Deputy Director',
  'Assistant Director', 'Principal', 'Headmaster', 'Registrar of Societies',
];

/** Titles that vouch for a following name but are not themselves a designation. */
export const HONORIFICS: readonly string[] = [
  'Shri', 'Sri', 'Smt', 'Smt.', 'Shrimati', 'Kum', 'Kum.', 'Kumari',
  'Dr', 'Dr.', 'Prof', 'Prof.', 'Mr', 'Mr.', 'Mrs', 'Mrs.', 'Ms', 'Ms.',
  'Mohd', 'Mohd.', 'Md', 'Md.', 'Master', 'Late',
];

/** Words that turn a preceding capitalised run into an organisation. */
export const ORG_TAILS: readonly string[] = [
  'Hospital', 'Nursing Home', 'Clinic', 'Dispensary', 'Medical College',
  'Bank', 'Cooperative Bank', 'Constructions', 'Construction', 'Infra Works',
  'Infrastructure', 'Traders', 'Trading Company', 'Enterprises', 'Industries',
  'Works', 'Mills', 'Corporation', 'Limited', 'Ltd', 'Ltd.', 'Private Limited',
  'Pvt Ltd', 'Society', 'Trust', 'Foundation', 'Association', 'Federation',
  'Department', 'Directorate', 'Division', 'Sub Division', 'Circle Office',
  'Secretariat', 'Nigam', 'Parishad', 'Sabha', 'Board', 'Authority',
  'University', 'College', 'School', 'Institute', 'Academy',
];

/** Organisations and acronyms worth knowing outright. */
export const ORGS: readonly string[] = [
  'PWD', 'NHAI', 'UPPCL', 'UPSRTC', 'BSNL', 'MTNL', 'LIC', 'SBI', 'RBI',
  'UIDAI', 'NIC', 'CBDT', 'CBIC', 'UPSC', 'UPPSC', 'AIIMS', 'KGMU',
  'Balrampur Hospital', 'District Hospital', 'Civil Hospital',
  'State Bank of India', 'Punjab National Bank', 'HDFC Bank', 'ICICI Bank',
  'Bank of Baroda', 'Canara Bank', 'Union Bank of India', 'Axis Bank',
];
