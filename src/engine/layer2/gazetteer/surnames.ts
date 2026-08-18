/**
 * Surname gazetteer.
 *
 * Deliberately a list rather than a model. The worked example this product was
 * specified around — "Inspector Sharma at the Hazratganj station" — is exactly
 * where an off-the-shelf NER model trained on newswire is weakest: it misses
 * Indian place names, mistakes designations for given names, and degrades further
 * on transliterated Hindi. A list is small, runs in single-digit milliseconds, and
 * is debuggable line by line.
 *
 * The cost is honest and measured: a list cannot generalise to a surname it has
 * never seen. `npm run corpus` reports those misses rather than hiding them.
 */
export const SURNAMES: readonly string[] = [
  'Agarwal', 'Aggarwal', 'Ahluwalia', 'Ahmad', 'Ahmed', 'Ahuja', 'Aiyar', 'Akhtar',
  'Ali', 'Anand', 'Ansari', 'Arora', 'Aslam', 'Awasthi', 'Bagchi', 'Bai',
  'Bajaj', 'Bakshi', 'Balakrishnan', 'Bandyopadhyay', 'Banerjee', 'Bansal', 'Barman',
  'Basu', 'Batra', 'Begum', 'Behl', 'Bhagat', 'Bhandari', 'Bharadwaj', 'Bhardwaj',
  'Bhat', 'Bhatia', 'Bhatnagar', 'Bhatt', 'Bhattacharya', 'Bhushan', 'Biswas', 'Bose',
  'Chadha', 'Chakraborty', 'Chandra', 'Chatterjee', 'Chaturvedi', 'Chauhan', 'Chawla',
  'Chhabra', 'Chopra', 'Choudhary', 'Chowdhury', 'Dalal', 'Das', 'Dasgupta', 'Datta',
  'Dave', 'Desai', 'Deshmukh', 'Deshpande', 'Devi', 'Dhawan', 'Dixit', 'Dsouza',
  'Dubey', 'Dutta', 'Fernandes', 'Gandhi', 'Ganguly', 'Garg', 'Gaur', 'George',
  'Ghosh', 'Gill', 'Goel', 'Gokhale', 'Gopal', 'Goswami', 'Goyal', 'Grover',
  'Gupta', 'Hegde', 'Hussain', 'Iyengar', 'Iyer', 'Jain', 'Jaiswal', 'Jha',
  'Joshi', 'Kadam', 'Kakkar', 'Kale', 'Kamath', 'Kapoor', 'Kapur', 'Kar',
  'Kaul', 'Kaur', 'Kaushik', 'Khan', 'Khanna', 'Khatoon', 'Kher', 'Khurana',
  'Kohli', 'Krishnan', 'Kulkarni', 'Kumar', 'Kumari', 'Lal', 'Lobo', 'Madan',
  'Mahajan', 'Maheshwari', 'Maity', 'Malhotra', 'Malik', 'Mallick', 'Mandal',
  'Mane', 'Mani', 'Mathur', 'Mehra', 'Mehrotra', 'Mehta', 'Menon', 'Mishra',
  'Misra', 'Mitra', 'Mohan', 'Mohanty', 'Mukherjee', 'Murthy', 'Nadar', 'Nagar',
  'Nair', 'Nanda', 'Narang', 'Narayan', 'Narayanan', 'Nath', 'Nayak', 'Negi',
  'Nigam', 'Oberoi', 'Pai', 'Pal', 'Panda', 'Pandey', 'Pandit', 'Pant',
  'Parekh', 'Parikh', 'Patel', 'Pathak', 'Patil', 'Pereira', 'Pillai', 'Prakash',
  'Prasad', 'Puri', 'Qureshi', 'Radhakrishnan', 'Raghavan', 'Rai', 'Raina', 'Raj',
  'Rajagopalan', 'Raju', 'Ram', 'Raman', 'Ramesh', 'Rana', 'Randhawa', 'Rane',
  'Rao', 'Rastogi', 'Rathore', 'Raut', 'Reddy', 'Rizvi', 'Rodrigues', 'Roy',
  'Sabharwal', 'Sachdeva', 'Sadiq', 'Saha', 'Sahni', 'Saini', 'Saluja', 'Samant',
  'Sandhu', 'Sanghvi', 'Sankaran', 'Sarkar', 'Sastry', 'Sathe', 'Saxena', 'Sen',
  'Sengupta', 'Sequeira', 'Seth', 'Sethi', 'Shah', 'Shanbhag', 'Shankar', 'Sharma',
  'Shastri', 'Sheikh', 'Shenoy', 'Shetty', 'Shukla', 'Siddiqui', 'Singh', 'Sinha',
  'Sivaraman', 'Sobti', 'Sodhi', 'Somani', 'Soni', 'Srinivasan', 'Srivastava',
  'Subramanian', 'Sud', 'Suri', 'Swaminathan', 'Tandon', 'Tewari', 'Thakur',
  'Thapar', 'Tiwari', 'Trehan', 'Trivedi', 'Tyagi', 'Upadhyay', 'Vaidya',
  'Varghese', 'Varma', 'Vasudevan', 'Venkatesan', 'Verma', 'Vijayan', 'Virk',
  'Wadhwa', 'Walia', 'Yadav', 'Zaidi',
  // Apostrophe forms, kept separate so the word-boundary handling is explicit.
  "D'Souza", "D'Silva", "D'Cruz",
];
