import { checkCartConstraints } from './tasks.js';

export const VERIFIER_VERSION = 'cart-verifier-v2';

export function parseModelOutputStrict(rawOutput) {
  if (typeof rawOutput !== 'string') {
    return { ok: false, reason: 'EMPTY_OUTPUT', itemIds: null };
  }
  const trimmed = rawOutput.trim();
  if (trimmed.length === 0) {
    return { ok: false, reason: 'EMPTY_OUTPUT', itemIds: null };
  }

  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    const arrayMatches = trimmed.match(/\[[^\[\]]*\]/g) || [];
    if (arrayMatches.length > 1) {
      return { ok: false, reason: 'MULTIPLE_CANDIDATES', itemIds: null };
    }
    return { ok: false, reason: 'INVALID_OUTPUT_FORMAT', itemIds: null };
  }

  if (!Array.isArray(parsed)) {
    return { ok: false, reason: 'INVALID_OUTPUT_FORMAT', itemIds: null };
  }

  // Reject nested arrays (e.g. [["P01","P02"], ["P03","P04"]]) as MULTIPLE_CANDIDATES.
  if (parsed.length > 0 && parsed.every((el) => Array.isArray(el))) {
    return { ok: false, reason: 'MULTIPLE_CANDIDATES', itemIds: null };
  }

  for (const el of parsed) {
    if (typeof el !== 'string' || el.trim().length === 0 || el !== el.trim()) {
      return { ok: false, reason: 'INVALID_OUTPUT_FORMAT', itemIds: null };
    }
  }

  return { ok: true, reason: null, itemIds: parsed };
}

function sameIdMultiset(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  const sa = [...a].sort();
  const sb = [...b].sort();
  for (let i = 0; i < sa.length; i++) {
    if (sa[i] !== sb[i]) return false;
  }
  return true;
}

export function verifyRollout(task, record) {
  const baseResult = {
    verifier_version: VERIFIER_VERSION,
    seed: task.seed,
    difficulty: task.difficulty,
    budget: task.constraints.max_budget,
    computed_total: null,
    canonical_cart: null,
  };

  if (record.model_error) {
    return {
      ...baseResult,
      status: 'ERROR',
      reasons: ['MODEL_ERROR'],
      detail: record.model_error.message || String(record.model_error),
    };
  }

  const parsed = parseModelOutputStrict(record.raw_output);
  if (!parsed.ok) {
    return {
      ...baseResult,
      status: 'FAIL',
      reasons: [parsed.reason],
    };
  }

  const itemIds = parsed.itemIds;
  const catalogById = new Map(task.catalog.map((item) => [item.id, item]));
  const planReasons = [];
  const seen = new Set();
  const resolvedItems = [];

  for (const id of itemIds) {
    if (seen.has(id)) {
      if (!planReasons.includes('DUPLICATE_ITEM_ID')) {
        planReasons.push('DUPLICATE_ITEM_ID');
      }
      continue;
    }
    seen.add(id);

    const item = catalogById.get(id);
    if (!item) {
      if (!planReasons.includes('FAKE_ITEM_ID')) {
        planReasons.push('FAKE_ITEM_ID');
      }
      continue;
    }
    if (!item.in_stock) {
      if (!planReasons.includes('OUT_OF_STOCK_ITEM')) {
        planReasons.push('OUT_OF_STOCK_ITEM');
      }
      continue;
    }
    resolvedItems.push(item);
  }

  if (planReasons.length > 0) {
    return {
      ...baseResult,
      status: 'FAIL',
      reasons: planReasons,
    };
  }

  // Model's selected IDs are valid, unique, and in-stock. Any failure from here on
  // in Playwright execution or server submission is an infrastructure/runner ERROR.
  if (record.runner_error) {
    return {
      ...baseResult,
      status: 'ERROR',
      reasons: ['RUNNER_ERROR'],
      detail: record.runner_error.message || String(record.runner_error),
    };
  }

  const submitted = record.submitted_payload;
  if (!submitted || !Array.isArray(submitted.selected_ids)) {
    return {
      ...baseResult,
      status: 'ERROR',
      reasons: ['NOT_SUBMITTED'],
    };
  }

  const recordRunIdOk = typeof record.run_id === 'string' && record.run_id.trim().length > 0;
  const runIdOk =
    recordRunIdOk &&
    typeof submitted.run_id === 'string' &&
    submitted.run_id === record.run_id;
  const seedOk = Number.isInteger(submitted.seed) && submitted.seed === task.seed;
  const difficultyOk =
    typeof submitted.difficulty === 'string' && submitted.difficulty === task.difficulty;

  if (
    !runIdOk ||
    !seedOk ||
    !difficultyOk ||
    !sameIdMultiset(submitted.selected_ids, itemIds)
  ) {
    return {
      ...baseResult,
      status: 'ERROR',
      reasons: ['SUBMISSION_MISMATCH'],
    };
  }

  // Recompute total & constraints strictly from original seed catalog with exact integers.
  for (const item of resolvedItems) {
    if (!Number.isSafeInteger(item.price)) {
      return {
        ...baseResult,
        status: 'ERROR',
        reasons: ['NON_INTEGER_CATALOG_PRICE'],
      };
    }
  }

  const check = checkCartConstraints(resolvedItems, task.constraints);
  const canonicalCart = [...itemIds].sort();

  if (!check.ok) {
    return {
      ...baseResult,
      status: 'FAIL',
      reasons: check.reasons,
      computed_total: check.total,
      canonical_cart: canonicalCart,
    };
  }

  return {
    ...baseResult,
    status: 'PASS',
    reasons: [],
    computed_total: check.total,
    canonical_cart: canonicalCart,
  };
}
