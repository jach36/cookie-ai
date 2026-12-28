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
      "I'd need to double-check that with the shop.",
      "I'd have to check with the team to be sure.",
      "I don't have a recent count for that one.",
    ],
  },

  clarification: {
    quantity: [
      "About how many were you looking for?",
      "How many did you have in mind?",
      "About how many would you like?",
    ],

    quantityFlavor: [
      "About how many {flavor} were you looking for?",
      "How many {flavor} did you have in mind?",
      "About how many {flavor} would you like?",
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

    unknownFlavor: [
      "I don't have that flavor — want me to run through what we've got?",
      "That one's not on our menu. Want to hear what we've got?",
    ],
  },

  closingSoon: [
    "Just a heads-up, we close in {minutes} minutes.",
    "I'd head over soon if you're coming — we close in {minutes} minutes.",
    "Just so you know, we close in {minutes} minutes.",
  ],
};

// With an avoid value (the last phrase used, possibly ""), pick the
// next variant in rotation so the same line is not repeated back to
// back. Without one, keep the original random pick.
export function selectPhrase(phrases, avoid) {
  if (avoid !== undefined) {
    const lastIndex = phrases.indexOf(avoid);
    return phrases[(lastIndex + 1) % phrases.length];
  }

  const index = Math.floor(
    Math.random() * phrases.length
  );

  return phrases[index];
}

// "How many Chocolate Chip cookies", but Snickerdoodles is already the
// cookie's name, so it takes no extra "cookies".
export function flavorNoun(flavor) {
  const name = String(flavor ?? "").trim();
  if (!name) return "cookies";
  if (/cookies$/i.test(name) || /snickerdoodles$/i.test(name)) return name;
  return `${name} cookies`;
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