import { detectIntent } from "./intent/intent.mjs";

const tests = [
  "Do you have any Snickerdoodles?",
  "What time do you close today?",
  "Do you have 14 chocolate chip cookies?",
  "How much are your cookies?",
  "Can I speak to the owner?",
  "Do you have 7 sugar cookies and 14 peanut butter cookies?",
  "Are you open Sunday, how much are your cookies, do you have 7 sugar cookies left and can I check my gift card balance?",
];

const results = [];

for (const [index, message] of tests.entries()) {
  console.log(`Running test ${index + 1}/${tests.length}`);
  console.log(message);

  const start = performance.now();

  try {
    const result = await detectIntent(message);

    const duration = performance.now() - start;

    results.push({
      message,
      intents: result.intents
        .map((item) => item.intent)
        .join(", "),
      seconds: (duration / 1000).toFixed(2),
    });
  } catch (error) {
    console.error(error.message);
  }
}

console.table(results);

if (results.length > 0) {
  const average =
    results.reduce(
      (sum, item) => sum + Number(item.seconds),
      0
    ) / results.length;

  console.log(`Average response: ${average.toFixed(2)} seconds`);
}