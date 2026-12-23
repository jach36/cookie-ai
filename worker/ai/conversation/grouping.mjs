export function groupInventoryByTime(items) {
  if (!items.length) return [];

  return [{
    minutesAgo: Math.max(
      ...items.map(item => item.minutesAgo)
    ),
    items,
  }];
}

export function formatFlavor(flavor) {
  const name = flavor.toLowerCase();

  if (name.endsWith("cookies")) {
    return name;
  }

  if (name === "snickerdoodles") {
    return name;
  }

  return `${name} cookies`;
}

const listFormatter = new Intl.ListFormat("en-US", {
  style: "long",
  type: "conjunction",
});

export function formatInventoryList(items) {
  const formatted = items.map(item => {
    const flavor = formatFlavor(item.flavor);

    if (item.lastConfirmedQuantity !== null) {
      return `${item.lastConfirmedQuantity} ${flavor}`;
    }

    if (item.confirmationType === "GREATER_THAN") {
      return `more than ${item.minimumQuantity - 1} ${flavor}`;
    }

    return `at least ${item.minimumQuantity} ${flavor}`;
  });

  return listFormatter.format(formatted);
}