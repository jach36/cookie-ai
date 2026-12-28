export const PHRASES = {
  inventory: {
    available: [
      "I checked {time} and there were {items} left.",
      "When I checked {time}, there were {items} left.",
      "I last checked {time} and there were {items} left.",
    ],

    soldOut: [
      "I checked {time} and {items} were sold out.",
      "Unfortunately, {items} were sold out when I checked {time}.",
      "When I checked {time}, {items} were already sold out.",
    ],

    needsConfirmation: [
      "I'd need to double-check that with the bakery.",
      "I'd have to check with the bakery to be sure.",
      "I don't have a recent count for that one.",
    ],
  },

  clarification: {
    quantity: [
      "About how many were you looking for?",
      "How many did you have in mind?",
      "About how many would you like?",
    ],

    multipleQuantities: [
      "About how many of each were you looking for?",
      "How many of each did you have in mind?",
      "About how many would you like of each?",
    ],

    flavor: [
      "Which flavor were you looking for?",
      "Did you have a particular flavor in mind?",
      "Which flavor would you like me to check?",
    ],
  },

  closingSoon: [
    "Just a heads-up, the bakery closes in {minutes} minutes.",
    "I'd head over soon if you're coming. The bakery closes in {minutes} minutes.",
    "Just so you know, the bakery closes in {minutes} minutes.",
  ],
};

export function selectPhrase(phrases) {
  const index = Math.floor(
    Math.random() * phrases.length
  );

  return phrases[index];
}

export function formatPhrase(phrase, values = {}) {
  return phrase.replace(
    /\{(\w+)\}/g,
    (match, key) => values[key] ?? match
  );
}

export function formatTimeAgo(minutes) {
  if (minutes === 0) {
    return "just a moment ago";
  }

  if (minutes === 1) {
    return "about a minute ago";
  }

  if (minutes === 2) {
    return "a couple of minutes ago";
  }

  return `about ${minutes} minutes ago`;
}

export function formatGroupedTime(items) {
  const minutes = Math.max(
    ...items.map(item => item.minutesAgo)
  );

  return formatTimeAgo(minutes);
}