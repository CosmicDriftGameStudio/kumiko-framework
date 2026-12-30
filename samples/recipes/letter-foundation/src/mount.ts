import { createLetterFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/letter-foundation";
import { createLetterProviderInMemoryFeature } from "@cosmicdrift/kumiko-bundled-features/letter-provider-inmemory";
import { createLetterProviderLetterXpressFeature } from "@cosmicdrift/kumiko-bundled-features/letter-provider-letterxpress";

export const letterFeatures = [
  createLetterFoundationFeature(),
  createLetterProviderInMemoryFeature(), // the simulator
  createLetterProviderLetterXpressFeature(), // production
];
