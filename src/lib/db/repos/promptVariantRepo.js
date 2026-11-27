// Prompt Injection variants.
//
// A variant is a custom callable name that serves ONE provider/model together with a prompt. Calling the
// variant serves the model WITH the prompt; calling the raw model serves it WITHOUT, so the original model
// name is never disturbed.
//
// Routing is not rebuilt here. A variant is a Model Studio model (callName -> target) plus an injection kept
// under the same name, so listing in /v1/models, name collisions, per-key model lists and the router all
// keep using the code that already handles Model Studio names. This file keeps the two halves together:
// it never writes one without the other, and it reads the Model Studio side as the source of truth for
// where the name points.
import { getPromptInjectionConfig, readVariantMap, writeVariantMap } from "./promptInjectionRepo.js";
import { getStudioModels, setStudioModel, deleteStudioModel } from "./modelEditorRepo.js";
import { getCombos } from "./combosRepo.js";
import { getModelAliases } from "./aliasRepo.js";
import { reconcileAllowedModels } from "./apiKeysRepo.js";
import { normalizeTarget } from "../../modelTargetNormalize.js";
import {
  MAX_VARIANTS,
  cleanBackingModel,
  cleanVariant,
  cleanVariantName,
  isReservedVariantName,
} from "../../promptInjection/normalize.js";

const OWNED_BY = "variant";
const NAME_HINT = "Use letters, numbers, dot, dash or underscore (no slash or spaces), up to 64 characters.";

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj || {}, key);

/** Every variant, with where its name really points and whether it can be called right now. */
export async function listVariants() {
  const [config, studio] = await Promise.all([getPromptInjectionConfig(), getStudioModels().catch(() => [])]);
  const byName = new Map(studio.map((m) => [m.callName, m]));
  return Object.entries(config.byVariant)
    .map(([name, record]) => {
      const model = byName.get(name);
      return {
        ...record,
        name,
        // Model Studio decides where the name goes, so show that, not a stale copy.
        model: model?.targetModel || record.model,
        // False when the Model Studio entry was removed: the prompt is stored but the name serves nothing.
        routable: !!model && !model.isComboTarget,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Why `name` cannot be used for a variant, or null when it is free. A name that is already one of our
 * variants is fine (that is an update); its own Model Studio entry and alias are not a clash.
 */
export async function nameProblem(name, { variants = null, studio = null, combos = null, aliases = null } = {}) {
  if (isReservedVariantName(name)) return `"${name}" is reserved. Pick another name.`;
  if (!cleanVariantName(name)) return `That is not a usable name. ${NAME_HINT}`;
  const [vs, studios, cs, as] = await Promise.all([
    variants || readVariantMap(),
    studio || getStudioModels().catch(() => []),
    combos || getCombos().catch(() => []),
    aliases || getModelAliases().catch(() => ({})),
  ]);
  const own = hasOwn(vs, name);
  if (!own && studios.some((m) => m.callName === name)) return `"${name}" is already a Model Studio model. Pick another name.`;
  if (cs.some((c) => c.name === name)) return `"${name}" is already used by a combo. Pick another name.`;
  if (!own && hasOwn(as, name)) return `"${name}" is already used by a model alias. Pick another name.`;
  return null;
}

/**
 * Create or update a variant.
 * @param {object} input  { name, previousName?, model, mode, content?, turns?, position?, enabled?, sampling? }
 *   `previousName` renames: the old name stops working and the keys that listed it follow the new one.
 */
export async function saveVariant(input = {}) {
  const name = cleanVariantName(input.name);
  if (!name) {
    const typed = typeof input.name === "string" ? input.name.trim() : "";
    if (!typed) return { ok: false, error: `Give the variant a name. ${NAME_HINT}` };
    if (isReservedVariantName(typed)) return { ok: false, error: `"${typed}" is reserved. Pick another name.` };
    return { ok: false, error: `That is not a usable name. ${NAME_HINT}` };
  }
  const previousName = typeof input.previousName === "string" && input.previousName.trim() && input.previousName.trim() !== name ? input.previousName.trim() : null;

  const backing = cleanBackingModel(input.model);
  if (!backing) return { ok: false, error: "Pick the model this variant should serve (provider/model)." };
  const target = await normalizeTarget(backing);
  if (!target.includes("/")) return { ok: false, error: "A variant serves one model, not a combo. Pick a provider/model." };

  const record = cleanVariant({ ...input, model: target, updatedAt: new Date().toISOString() }, name);
  if (!record) return { ok: false, error: "A variant needs a prompt, or at least one turn." };

  const variants = await readVariantMap();
  if (previousName && !hasOwn(variants, previousName)) return { ok: false, error: `Variant "${previousName}" was not found.` };
  // Renaming onto another variant would silently replace it, so refuse that.
  if (previousName && hasOwn(variants, name)) return { ok: false, error: `"${name}" is already a variant. Pick another name.` };
  const problem = await nameProblem(name, { variants });
  if (problem) return { ok: false, error: problem };
  if (!hasOwn(variants, name) && Object.keys(variants).length >= MAX_VARIANTS) {
    return { ok: false, error: `There are already ${MAX_VARIANTS} variants.` };
  }

  // Keep what was tuned on the Model Studio side (context window, multipliers, label) when updating or renaming.
  const studio = await getStudioModels().catch(() => []);
  const carry = studio.find((m) => m.callName === (previousName || name));
  await setStudioModel({
    callName: name,
    targetModel: target,
    targetLabel: backing,
    displayName: carry?.displayName && carry.displayName !== (previousName || name) ? carry.displayName : name,
    ownedBy: carry?.ownedBy || OWNED_BY,
    contextWindow: carry?.contextWindow,
    systemPrompt: carry?.systemPrompt,
    inputMultiplier: carry?.inputMultiplier,
    outputMultiplier: carry?.outputMultiplier,
    antiProbe: carry?.antiProbe,
  });

  const next = { ...variants, [name]: record };
  if (previousName) delete next[previousName];
  await writeVariantMap(next);

  if (previousName) {
    await deleteStudioModel(previousName);
    await reconcileAllowedModels({ renamed: { [previousName.toLowerCase()]: name } });
  }
  return { ok: true, variant: { ...record, name, routable: true } };
}

/** Remove a variant: its prompt AND its callable name. Returns the keys left with no model, for review. */
export async function deleteVariant(name) {
  const key = typeof name === "string" ? name.trim() : "";
  const variants = await readVariantMap();
  if (!key || !hasOwn(variants, key)) return { ok: false };
  const next = { ...variants };
  delete next[key];
  await writeVariantMap(next);
  await deleteStudioModel(key);
  const { emptied } = await reconcileAllowedModels({ removed: [key] });
  return { ok: true, keysLeftForReview: emptied || [] };
}
