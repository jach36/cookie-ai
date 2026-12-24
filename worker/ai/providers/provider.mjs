import {
  generate as generateOllama
} from "./ollama.mjs";

const providers = {
  ollama: generateOllama
};

export function getProvider(name = "ollama") {
  const provider = providers[name];

  if (!provider) {
    throw new Error(
      `Unsupported AI provider: ${name}`
    );
  }

  return provider;
}

