// names.js — Random name pool utility. Generates unique human-sounding names per batch.

const FIRST_NAMES = [
  "Alex", "Jordan", "Morgan", "Taylor", "Casey", "Riley", "Jamie", "Avery",
  "Quinn", "Cameron", "Drew", "Skyler", "Reese", "Parker", "Hayden", "Rowan",
  "Sasha", "Devon", "Emerson", "Finley", "Harper", "Kendall", "Logan", "Marlow",
  "Nico", "Priya", "Rohan", "Mei", "Diego", "Aisha",
];

const LAST_NAMES = [
  "Patel", "Chen", "Smith", "Garcia", "Kim", "Nguyen", "Johnson", "Lopez",
  "Singh", "Khan", "Brown", "Martinez", "Davis", "Rossi", "Hassan", "Müller",
  "Okafor", "Silva", "Tanaka", "Cohen",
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
