export { createKeywordBackend } from "./keyword.js";
export { createVectorBackend, type EmbedFn, type VectorBackendOptions } from "./vector.js";

import { knowledgeChunks } from "../knowledge.js";
import { createKeywordBackend } from "./keyword.js";
import type { Registry } from "../registry.js";
import type { SearchBackend } from "../types.js";

/** Convenience: a keyword backend over every registered pack's knowledge. */
export function defaultKeywordBackend(registry: Registry): SearchBackend {
  return createKeywordBackend(knowledgeChunks(registry));
}
