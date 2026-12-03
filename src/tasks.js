import { createRng, randInt, shuffle } from './prng.js';

export const ENV_VERSION = 'cart-env-v1';

const ITEM_POOL = {
  main: [
    { name: 'Cơm tấm sườn nướng', veg: false, minK: 34, maxK: 56 },
    { name: 'Phở bò tái chín', veg: false, minK: 38, maxK: 58 },
    { name: 'Bún chả Hà Nội', veg: false, minK: 35, maxK: 54 },
    { name: 'Mì xào nấm rau củ', veg: true, minK: 28, maxK: 48 },
    { name: 'Cơm đậu hũ sốt nấm', veg: true, minK: 26, maxK: 46 },
    { name: 'Bánh mì chả lụa chay', veg: true, minK: 20, maxK: 36 },
    { name: 'Bún bò Huế', veg: false, minK: 40, maxK: 60 },
  ],
  side: [
    { name: 'Gỏi cuốn tôm thịt', veg: false, minK: 18, maxK: 32 },
    { name: 'Salad dầu giấm', veg: true, minK: 16, maxK: 30 },
    { name: 'Canh rong biển đậu phụ', veg: true, minK: 15, maxK: 28 },
    { name: 'Chả giò hải sản', veg: false, minK: 22, maxK: 36 },
    { name: 'Khoai tây chiên giòn', veg: true, minK: 18, maxK: 30 },
    { name: 'Trứng ốp la pate', veg: false, minK: 16, maxK: 26 },
  ],
  drink: [
    { name: 'Trà đào cam sả', veg: true, minK: 18, maxK: 34 },
    { name: 'Cà phê sữa đá', veg: true, minK: 16, maxK: 30 },
    { name: 'Nước ép cam tươi', veg: true, minK: 20, maxK: 36 },
    { name: 'Sữa đậu nành lạnh', veg: true, minK: 12, maxK: 22 },
    { name: 'Trà chanh mật ong', veg: true, minK: 14, maxK: 26 },
    { name: 'Sinh tố bơ sữa', veg: true, minK: 24, maxK: 40 },
  ],
  fruit: [
    { name: 'Sữa chua nếp cẩm', veg: true, minK: 16, maxK: 28 },
    { name: 'Chè khúc bạch', veg: true, minK: 20, maxK: 34 },
    { name: 'Dưa hấu cắt sẵn', veg: true, minK: 12, maxK: 24 },
    { name: 'Bánh flan caramel', veg: false, minK: 14, maxK: 26 },
    { name: 'Xoài lắc muối tôm', veg: false, minK: 16, maxK: 28 },
    { name: 'Tàu hũ trân châu', veg: true, minK: 15, maxK: 27 },
  ],
};

function combinations(arr, k) {
  const result = [];
  const current = [];
  function backtrack(start) {
    if (current.length === k) {
      result.push([...current]);
      return;
    }
    for (let i = start; i <= arr.length - (k - current.length); i++) {
      current.push(arr[i]);
      backtrack(i + 1);
      current.pop();
    }
  }
  backtrack(0);
  return result;
}

export function checkCartConstraints(items, constraints) {
  const reasons = [];
  if (items.length !== constraints.exact_count) {
    reasons.push('WRONG_ITEM_COUNT');
  }
  const catCounts = new Map();
  let vegCount = 0;
  let total = 0;
  for (const item of items) {
    catCounts.set(item.category, (catCounts.get(item.category) || 0) + 1);
    if (item.is_vegetarian) vegCount += 1;
    total += item.price;
  }
  for (const reqCat of constraints.required_categories) {
    if ((catCounts.get(reqCat) || 0) < 1) {
      reasons.push('MISSING_REQUIRED_CATEGORY');
      break;
    }
  }
  if (vegCount < constraints.min_vegetarian) {
    reasons.push('INSUFFICIENT_VEGETARIAN');
  }
  if (
    constraints.max_per_category != null &&
    [...catCounts.values()].some((count) => count > constraints.max_per_category)
  ) {
    reasons.push('EXCEEDS_MAX_PER_CATEGORY');
  }
  if (total > constraints.max_budget) {
    reasons.push('OVER_BUDGET');
  }
  return {
    ok: reasons.length === 0,
    reasons,
    total,
    vegCount,
    catCounts: Object.fromEntries(catCounts),
  };
}

export function solveAllValidCarts(task) {
  const inStock = task.catalog.filter((item) => item.in_stock);
  const combos = combinations(inStock, task.constraints.exact_count);
  const valid = [];
  for (const combo of combos) {
    const check = checkCartConstraints(combo, task.constraints);
    if (check.ok) {
      const item_ids = combo.map((i) => i.id).sort();
      valid.push({ item_ids, total_price: check.total });
    }
  }
  valid.sort(
    (a, b) =>
      a.total_price - b.total_price ||
      a.item_ids.join(',').localeCompare(b.item_ids.join(','))
  );
  return valid;
}

export function referenceSolution(task) {
  const valid = solveAllValidCarts(task);
  if (valid.length === 0) return null;
  return valid[0];
}

function buildCandidateTask(seed, difficulty, attempt) {
  const derivedSeed = ((Number(seed) + 1) * 2654435761 + attempt * 1013904223) >>> 0;
  const rng = createRng(derivedSeed);

  const isHard = difficulty === 'hard';
  const perCategory = isHard
    ? { main: 4, side: 4, drink: 3, fruit: 3 }
    : { main: 3, side: 3, drink: 2, fruit: 2 };

  const rawItems = [];
  for (const [category, count] of Object.entries(perCategory)) {
    const picked = shuffle(rng, ITEM_POOL[category]).slice(0, count);
    for (const tpl of picked) {
      const baseK = randInt(rng, tpl.minK, tpl.maxK);
      const subHundred = isHard ? randInt(rng, 1, 9) * 100 : 0;
      const price = baseK * 1000 + subHundred;
      rawItems.push({
        name: tpl.name,
        category,
        price,
        is_vegetarian: tpl.veg,
        in_stock: true,
      });
    }
  }

  const shuffledItems = shuffle(rng, rawItems);
  const catalog = shuffledItems.map((item, idx) => ({
    id: `P${String(idx + 1).padStart(2, '0')}`,
    ...item,
  }));

  // Mark 2 items (standard) or 3 items (hard) out of stock, ensuring at least 1-2 items remain in stock per category.
  const outOfStockTarget = isHard ? 3 : 2;
  const minInStockPerCat = isHard ? 2 : 1;
  const byPriceAsc = [...catalog].sort((a, b) => a.price - b.price);
  let marked = 0;
  const catInStockCount = new Map();
  for (const item of catalog) {
    catInStockCount.set(item.category, (catInStockCount.get(item.category) || 0) + 1);
  }
  // Prefer marking some cheaper items out-of-stock to create realistic UI traps.
  for (const candidate of shuffle(rng, byPriceAsc.slice(0, 6))) {
    if (marked >= outOfStockTarget) break;
    if ((catInStockCount.get(candidate.category) || 0) <= minInStockPerCat) continue;
    candidate.in_stock = false;
    catInStockCount.set(candidate.category, catInStockCount.get(candidate.category) - 1);
    marked += 1;
  }

  const exact_count = isHard ? 4 : 3;
  const required_categories = isHard
    ? ['main', 'side', 'drink', 'fruit']
    : ['main', 'drink'];

  // Drinks are vegetarian, so min_vegetarian = 2 (standard) or 3 (hard) requires a vegetarian food item too.
  const min_vegetarian = isHard ? 3 : 2;
  const max_per_category = isHard ? 1 : null;

  const baseConstraints = {
    exact_count,
    required_categories,
    min_vegetarian,
    max_per_category,
    max_budget: Number.MAX_SAFE_INTEGER,
  };

  const inStock = catalog.filter((i) => i.in_stock);
  const eligible = combinations(inStock, exact_count)
    .map((combo) => ({
      combo,
      check: checkCartConstraints(combo, baseConstraints),
    }))
    .filter((entry) => entry.check.ok)
    .sort((a, b) => a.check.total - b.check.total);

  if (eligible.length < 4) return null;

  // Choose budget so multiple valid carts exist while >40% of eligible combos still exceed budget.
  const targetIdx = isHard
    ? Math.min(eligible.length - 1, Math.max(1, Math.floor(eligible.length * 0.12)))
    : Math.min(eligible.length - 1, Math.max(2, Math.floor(eligible.length * 0.45)));
  const max_budget = eligible[targetIdx].check.total;

  // Ensure budget actually filters out a meaningful share of eligible combinations.
  const validWithinBudget = eligible.filter((e) => e.check.total <= max_budget);
  const maxAllowedRatio = isHard ? 0.55 : 0.65;
  if (validWithinBudget.length < 2 || validWithinBudget.length > Math.floor(eligible.length * maxAllowedRatio)) {
    return null;
  }

  const task = {
    env_version: ENV_VERSION,
    seed: Number(seed),
    difficulty,
    catalog,
    constraints: {
      exact_count,
      required_categories,
      min_vegetarian,
      max_per_category,
      max_budget,
    },
  };

  const allValid = solveAllValidCarts(task);
  if (allValid.length < 2) return null;

  return {
    ...task,
    meta: {
      total_in_stock: inStock.length,
      total_out_of_stock: catalog.length - inStock.length,
      num_valid_solutions: allValid.length,
      cheapest_valid_total: allValid[0].total_price,
      reference_solution: allValid[0].item_ids,
    },
  };
}

export function reset(seed, options = {}) {
  const difficulty = options.difficulty || 'standard';
  if (!Number.isInteger(Number(seed)) || Number(seed) < 0) {
    throw new Error(`Seed must be a non-negative integer, got: ${seed}`);
  }
  for (let attempt = 0; attempt < 50; attempt++) {
    const task = buildCandidateTask(Number(seed), difficulty, attempt);
    if (task) return task;
  }
  throw new Error(`Failed to generate solvable task for seed=${seed}, difficulty=${difficulty}`);
}

export function formatPrompt(task) {
  const c = task.constraints;
  const catMap = {
    main: 'main',
    side: 'side',
    drink: 'drink',
    fruit: 'fruit',
  };
  const catalogLines = task.catalog.map(
    (item) =>
      `- ${item.id} | ${item.name} | category=${catMap[item.category]} | price=${item.price} VND | vegetarian=${item.is_vegetarian ? 'yes' : 'no'} | in_stock=${item.in_stock ? 'yes' : 'no'}`
  );

  const rules = [
    `1. Select EXACTLY ${c.exact_count} distinct items.`,
    `2. Every selected item MUST have in_stock=yes.`,
    `3. Include at least 1 item from EACH required category: ${c.required_categories.join(', ')}.`,
    `4. Include at least ${c.min_vegetarian} vegetarian items (vegetarian=yes).`,
    `5. Total price must be <= ${c.max_budget} VND.`,
  ];
  if (c.max_per_category != null) {
    rules.push(`6. At most ${c.max_per_category} item per category.`);
  }

  const exampleIds = Array.from({ length: c.exact_count }, (_, i) => `P${String(i * 2 + 1).padStart(2, '0')}`);

  return [
    'You are selecting items for a shopping cart under strict constraints.',
    '',
    'Constraints:',
    ...rules,
    '',
    'Catalog:',
    ...catalogLines,
    '',
    'Output format (STRICT):',
    `Return ONLY a single JSON array of ${c.exact_count} item IDs (strings), e.g. ${JSON.stringify(exampleIds)}.`,
    'Do NOT write explanations, calculations, or multiple arrays.',
  ].join('\n');
}
