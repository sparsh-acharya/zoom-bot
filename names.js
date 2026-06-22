// names.js — Random name pool utility. Generates unique human-sounding names per batch.

const FIRST_NAMES = [
  "Aarav", "Vivaan", "Aditya", "Arjun", "Reyansh", "Karan", "Rohan", "Ishaan",
  "Kabir", "Aryan", "Dhruv", "Krishna", "Rahul", "Siddharth", "Aniket", "Nikhil",
  "Priya", "Ananya", "Diya", "Aanya", "Saanvi", "Ishita", "Kavya", "Riya",
  "Meera", "Pooja", "Sneha", "Neha", "Aisha", "Tara",
];

const LAST_NAMES = [
  "Sharma", "Verma", "Patel", "Gupta", "Singh", "Kumar", "Reddy", "Nair",
  "Iyer", "Menon", "Rao", "Joshi", "Desai", "Mehta", "Chopra", "Malhotra",
  "Bose", "Banerjee", "Chatterjee", "Pillai", "Kapoor", "Agarwal", "Mishra", "Naidu",
];

// Returns a random "FirstName LastName" string.
function randomName() {
  const first = FIRST_NAMES[Math.floor(Math.random() * FIRST_NAMES.length)];
  const last = LAST_NAMES[Math.floor(Math.random() * LAST_NAMES.length)];
  return `${first} ${last}`;
}

// Returns an array of `count` unique "FirstName LastName" strings.
// The pool of unique combinations is FIRST_NAMES.length * LAST_NAMES.length,
// which comfortably exceeds the 20-bot maximum, so this never hangs.
function uniqueNames(count) {
  const names = new Set();
  while (names.size < count) {
    names.add(randomName());
  }
  return [...names];
}

module.exports = { randomName, uniqueNames };
