/**
 * Place gazetteer, weighted towards Uttar Pradesh district administration because
 * that is the primary user. "Hazratganj" is the worked example in the spec and is
 * precisely the kind of name a newswire-trained model has never seen.
 */
export const PLACES: readonly string[] = [
  'Agra', 'Ahmedabad', 'Ajmer', 'Alambagh', 'Aliganj', 'Aligarh', 'Allahabad',
  'Aminabad', 'Amritsar', 'Ayodhya', 'Azamgarh', 'Bahraich', 'Balrampur', 'Banda',
  'Bangalore', 'Barabanki', 'Bareilly', 'Basti', 'Bengaluru', 'Bhopal', 'Bhubaneswar',
  'Bijnor', 'Chandausi', 'Chandigarh', 'Charbagh', 'Chennai', 'Chinhat', 'Chowk',
  'Coimbatore', 'Cuttack', 'Dehradun', 'Delhi', 'Deoria', 'Etawah', 'Faizabad',
  'Faridabad', 'Fatehpur', 'Firozabad', 'Ghaziabad', 'Gomti Nagar', 'Gonda',
  'Gorakhpur', 'Gurugram', 'Guwahati', 'Gwalior', 'Hardoi', 'Haridwar', 'Hazratganj',
  'Hyderabad', 'Indira Nagar', 'Indore', 'Jabalpur', 'Jaipur', 'Jaunpur', 'Jhansi',
  'Jodhpur', 'Kakori', 'Kanpur', 'Kochi', 'Kolkata', 'Kozhikode', 'Lucknow',
  'Ludhiana', 'Madurai', 'Mahanagar', 'Malihabad', 'Mathura', 'Meerut', 'Mirzapur',
  'Mohanlalganj', 'Moradabad', 'Mumbai', 'Muzaffarnagar', 'Mysuru', 'Nagpur',
  'Nashik', 'Noida', 'Patna', 'Prayagraj', 'Pune', 'Raebareli', 'Raipur',
  'Rajajipuram', 'Rampur', 'Ranchi', 'Rohtak', 'Saharanpur', 'Shahjahanpur',
  'Shimla', 'Sitapur', 'Sitapur Road', 'Sultanpur', 'Surat', 'Thakurganj',
  'Thiruvananthapuram', 'Trichy', 'Udaipur', 'Unnao', 'Varanasi', 'Vijayawada',
  'Visakhapatnam',
];

/**
 * Administrative words that turn a preceding capitalised token into a place.
 * "Mall block" and "Kakori block" are places; "Mall" and "Kakori" alone are not
 * safely distinguishable from ordinary nouns.
 */
export const PLACE_SUFFIXES: readonly string[] = [
  'block', 'tehsil', 'district', 'circle', 'ward', 'station', 'chowki', 'thana',
  'colony', 'crossing', 'mandal', 'panchayat',
];
