// Re-export from open-sse with localDb integration
import { getModelAliases, getComboByName, getProviderNodes, getProviderConnections } from "@/lib/localDb";
import { parseModel as parseModelCore, resolveModelAliasFromMap, getModelInfoCore } from "open-sse/services/model.js";
import { LOCAL_PROVIDER_ALIASES, isReservedProviderPrefix } from "@/shared/utils/providerPrefix.js";
import { FREE_PROVIDERS } from "@/shared/constants/providers.js";

// How many studio names one request may chain through before it looks like a loop.
const MAX_STUDIO_HOPS = 3;

export function parseModel(modelStr) {
  const parsed = parseModelCore(modelStr);
  if (parsed?.providerAlias && LOCAL_PROVIDER_ALIASES[parsed.providerAlias]) {
    return { ...parsed, provider: LOCAL_PROVIDER_ALIASES[parsed.providerAlias] };
  }
  return parsed;
}

const NODE_TYPES_WITH_PREFIX = new Set(["openai-compatible", "anthropic-compatible", "custom-embedding"]);

/**
 * A built-in provider alias outranks a custom node prefix, so a node created
 * before the registry claimed its prefix (say `th`, now an alias of
 * tokenharbor) would answer "No credentials" even though its models are
 * listed as `th/...` and its own test passes. The node serves the prefix only
 * when the built-in provider has no active connection to answer with and the
 * node has one, so a node can never take traffic away from a working built-in.
 */
async function findNodeServingReservedPrefix(parsed) {
  if (!parsed?.provider || FREE_PROVIDERS[parsed.provider]?.noAuth) return null;
  // Rescue path only: a failed lookup leaves the built-in routing as it was.
  try {
    const nodes = await getProviderNodes();
    const matches = nodes.filter((node) => NODE_TYPES_WITH_PREFIX.has(node.type) && node.prefix === parsed.providerAlias);
    if (matches.length === 0) return null;
    const builtIn = await getProviderConnections({ provider: parsed.provider, isActive: true });
    if (builtIn.length > 0) return null;
    for (const node of matches) {
      const connections = await getProviderConnections({ provider: node.id, isActive: true });
      if (connections.length > 0) return node;
    }
  } catch { /* fail open */ }
  return null;
}

/**
 * Resolve model alias from localDb
 */
export async function resolveModelAlias(alias) {
  const aliases = await getModelAliases();
  return resolveModelAliasFromMap(alias, aliases);
}

/**
 * Get full model info (parse or resolve)
 */
export async function getModelInfo(modelStr, studioHops = 0) {
  const requested = String(modelStr ?? "").trim();

  // A studio name may carry its own prefix (`anthropic/claude-opus-5`), which
  // parseModel would read as a provider route. An exact studio match wins, so a
  // prefix is only a label until the operator names a studio after it.
  if (requested.includes("/") && studioHops < MAX_STUDIO_HOPS) {
    try {
      const { getStudioModel } = await import("@/lib/db/repos/modelEditorRepo.js");
      const prefixedStudio = await getStudioModel(requested);
      if (prefixedStudio?.targetModel) {
        const next = String(prefixedStudio.targetModel).trim();
        if (prefixedStudio.isComboTarget) return { provider: null, model: next };
        return await getModelInfo(next, studioHops + 1);
      }
    } catch { /* fall through to normal parsing */ }
  }

  const parsed = parseModel(modelStr);

  if (!parsed.isAlias) {
    // Provider-node prefixes are user-defined. They must not override built-in
    // provider ids/aliases such as `cf`, `cloudflare-ai`, `openai`, or `hf`.
    if (!isReservedProviderPrefix(parsed.providerAlias)) {
      const openaiNodes = await getProviderNodes({ type: "openai-compatible" });
      const matchedOpenAI = openaiNodes.find((node) => node.prefix === parsed.providerAlias);
      if (matchedOpenAI) {
        return { provider: matchedOpenAI.id, model: parsed.model };
      }

      const anthropicNodes = await getProviderNodes({ type: "anthropic-compatible" });
      const matchedAnthropic = anthropicNodes.find((node) => node.prefix === parsed.providerAlias);
      if (matchedAnthropic) {
        return { provider: matchedAnthropic.id, model: parsed.model };
      }

      const embeddingNodes = await getProviderNodes({ type: "custom-embedding" });
      const matchedEmbedding = embeddingNodes.find((node) => node.prefix === parsed.providerAlias);
      if (matchedEmbedding) {
        return { provider: matchedEmbedding.id, model: parsed.model };
      }
    } else {
      const shadowed = await findNodeServingReservedPrefix(parsed);
      if (shadowed) return { provider: shadowed.id, model: parsed.model };
    }
    return {
      provider: parsed.provider,
      model: parsed.model
    };
  }

  // Check if this is a combo name before resolving as alias
  // This prevents combo names from being incorrectly routed to providers
  const combo = await getComboByName(parsed.model);
  if (combo) {
    // Return null provider to signal this should be handled as combo
    // The caller (handleChat) will detect this and handle it as combo
    return { provider: null, model: parsed.model };
  }

  // Check studio models
  try {
   const { getStudioModel } = await import("@/lib/db/repos/modelEditorRepo.js");
   const studio = studioHops < MAX_STUDIO_HOPS ? await getStudioModel(parsed.model) : null;
   if (studio?.isComboTarget) {
    // The studio name points at a combo: answer the combo name itself so the
    // caller handles it as a combo (fallback, fusion, rotation).
    return { provider: null, model: studio.targetModel };
   }
   if (studio?.targetModel?.includes("/")) {
   // The target is a model string too, and it may carry a custom node prefix
   // (`kr/gpt-oss-120b`). parseModel would hand back `kr` as the provider and
   // match no credentials, so resolve it the way any other call gets resolved.
   return await getModelInfo(studio.targetModel, studioHops + 1);
   }
  } catch { /* fall through */ }

  return getModelInfoCore(modelStr, getModelAliases);
}

/**
 * Check if model is a combo and get models list
 * @returns {Promise<string[]|null>} Array of models or null if not a combo
 */
export async function getComboModels(modelStr) {
  // Only check if it's not in provider/model format
  if (modelStr.includes("/")) return null;

  const combo = await getComboByName(modelStr);
  if (combo && combo.models && combo.models.length > 0) {
    return combo.models;
  }
  return null;
}
