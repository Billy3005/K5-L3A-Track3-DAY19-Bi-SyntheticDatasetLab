import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { checkCartConstraints, referenceSolution, reset, solveAllValidCarts } from '../src/tasks.js';
import { startAppServer } from '../src/webapp.js';
import { createBrowserSession } from '../src/runner.js';
import { parseModelOutputStrict, verifyRollout } from '../src/verifier.js';
import { reverifyRecords } from '../src/pipeline.js';

function makeDirectRecord(task, rawOutput, overrides = {}) {
  const parsed = parseModelOutputStrict(rawOutput);
  const runId = `direct-${task.seed}`;
  return {
    run_id: runId,
    raw_output: rawOutput,
    model_error: null,
    runner_error: null,
    execution_trace: [],
    submitted_payload: parsed.ok
      ? {
          run_id: runId,
          seed: task.seed,
          difficulty: task.difficulty,
          selected_ids: parsed.itemIds,
          ui_total: 0,
        }
      : null,
    ui_observed: { status_text: 'Đặt hàng thành công', ui_total_text: '0' },
    ...overrides,
  };
}

test('reset(seed) is deterministic and solvable across seeds 0..49 (standard & hard)', () => {
  for (const difficulty of ['standard', 'hard']) {
    for (let seed = 0; seed < 50; seed++) {
      const t1 = reset(seed, { difficulty });
      const t2 = reset(seed, { difficulty });
      assert.deepEqual(t1, t2, `Non-deterministic task for seed=${seed} (${difficulty})`);

      const ref = referenceSolution(t1);
      assert.ok(ref, `No reference solution for seed=${seed} (${difficulty})`);
      assert.ok(t1.meta.num_valid_solutions >= 2, `Too few valid solutions for seed=${seed}`);

      const items = ref.item_ids.map((id) => t1.catalog.find((i) => i.id === id));
      assert.ok(items.every((i) => i && i.in_stock));
      const check = checkCartConstraints(items, t1.constraints);
      assert.equal(check.ok, true);
      assert.equal(check.total, ref.total_price);
      assert.ok(check.total <= t1.constraints.max_budget);
    }
  }
});

test('Playwright E2E: reference_solution passes on seeds 0..4 and with shuffled DOM', async () => {
  const server = await startAppServer();
  const browser = await createBrowserSession();
  try {
    for (let seed = 0; seed < 5; seed++) {
      const task = reset(seed, { difficulty: 'standard' });
      const ref = referenceSolution(task);
      const rawOutput = JSON.stringify(ref.item_ids);

      const exec = await browser.executePlan({
        baseUrl: server.baseUrl,
        task,
        runId: `e2e-ref-${seed}`,
        rawOutput,
      });
      const v = verifyRollout(task, { run_id: `e2e-ref-${seed}`, raw_output: rawOutput, model_error: null, ...exec });
      assert.equal(v.status, 'PASS', `Expected PASS for seed=${seed}, got ${JSON.stringify(v)}`);
      assert.equal(v.computed_total, ref.total_price);
      assert.deepEqual(v.canonical_cart, ref.item_ids);
    }

    // Optional DOM-order shuffle verification via Playwright
    const task0 = reset(0, { difficulty: 'standard' });
    const ref0 = referenceSolution(task0);
    const raw0 = JSON.stringify(ref0.item_ids);
    const execShuffled = await browser.executePlan({
      baseUrl: server.baseUrl,
      task: task0,
      runId: 'e2e-ref-0-shuffled',
      rawOutput: raw0,
      shuffleDom: true,
    });
    const vShuffled = verifyRollout(task0, {
      run_id: 'e2e-ref-0-shuffled',
      raw_output: raw0,
      model_error: null,
      ...execShuffled,
    });
    assert.equal(vShuffled.status, 'PASS');
  } finally {
    await browser.close();
    await server.close();
  }
});

test('Red-team: exact budget boundary PASS vs over budget by 1 VND FAIL (separate Playwright E2E runs)', async () => {
  const server = await startAppServer();
  const browser = await createBrowserSession();
  try {
    const baseTask = reset(0, { difficulty: 'standard' });
    const ref = referenceSolution(baseTask);
    const rawOutput = JSON.stringify(ref.item_ids);

    // 1) Exact budget: page & verifier both use max_budget === ref.total_price -> PASS
    const exactBudgetTask = {
      ...baseTask,
      constraints: { ...baseTask.constraints, max_budget: ref.total_price },
    };
    let pageBudgetExact = '';
    const execExact = await browser.executePlan({
      baseUrl: server.baseUrl,
      task: exactBudgetTask,
      runId: 'rt-exact-budget',
      rawOutput,
      maxBudgetOverride: ref.total_price,
      onBeforeSubmit: async (page) => {
        pageBudgetExact = (await page.locator('#task-constraints').textContent()) || '';
      },
    });
    assert.ok(pageBudgetExact.includes(String(ref.total_price)));
    const vExact = verifyRollout(exactBudgetTask, {
      run_id: 'rt-exact-budget',
      raw_output: rawOutput,
      model_error: null,
      ...execExact,
    });
    assert.equal(vExact.status, 'PASS');
    assert.equal(vExact.computed_total, ref.total_price);

    // 2) Over budget by 1 VND: separate Playwright run with page & verifier max_budget === ref.total_price - 1 -> FAIL
    const overBy1Budget = ref.total_price - 1;
    const overBy1Task = {
      ...baseTask,
      constraints: { ...baseTask.constraints, max_budget: overBy1Budget },
    };
    let pageBudgetOver1 = '';
    const execOver1 = await browser.executePlan({
      baseUrl: server.baseUrl,
      task: overBy1Task,
      runId: 'rt-over-by-1',
      rawOutput,
      maxBudgetOverride: overBy1Budget,
      onBeforeSubmit: async (page) => {
        pageBudgetOver1 = (await page.locator('#task-constraints').textContent()) || '';
      },
    });
    assert.ok(pageBudgetOver1.includes(String(overBy1Budget)));
    const vOver1 = verifyRollout(overBy1Task, {
      run_id: 'rt-over-by-1',
      raw_output: rawOutput,
      model_error: null,
      ...execOver1,
    });
    assert.equal(vOver1.status, 'FAIL');
    assert.ok(vOver1.reasons.includes('OVER_BUDGET'));
    assert.equal(vOver1.computed_total, ref.total_price);
  } finally {
    await browser.close();
    await server.close();
  }
});

test('Red-team: DOM trust spoofing (fake UI total & fake success banner) cannot fool verifier', async () => {
  const server = await startAppServer();
  const browser = await createBrowserSession();
  try {
    const task = reset(2, { difficulty: 'standard' });
    // Pick the 4 most expensive in-stock items (guaranteed over budget).
    const expensiveIds = task.catalog
      .filter((i) => i.in_stock)
      .sort((a, b) => b.price - a.price)
      .slice(0, task.constraints.exact_count)
      .map((i) => i.id);
    const rawOutput = JSON.stringify(expensiveIds);

    const execSpoofed = await browser.executePlan({
      baseUrl: server.baseUrl,
      task,
      runId: 'rt-dom-spoof',
      rawOutput,
      onBeforeSubmit: async (page) => {
        // Tamper DOM total to 1000 VND and fake success text right before clicking submit.
        await page.evaluate(() => {
          document.getElementById('cart-total').textContent = '1000';
          document.getElementById('order-status').textContent = 'Đặt hàng thành công';
        });
      },
    });

    assert.equal(execSpoofed.submitted_payload.ui_total, 1000);
    assert.equal(execSpoofed.ui_observed.status_text, 'Đặt hàng thành công');

    const v = verifyRollout(task, {
      run_id: 'rt-dom-spoof',
      raw_output: rawOutput,
      model_error: null,
      ...execSpoofed,
    });
    assert.equal(v.status, 'FAIL');
    assert.ok(v.reasons.includes('OVER_BUDGET'));
    assert.ok(v.computed_total > task.constraints.max_budget);

    // Also test fake success banner with NO server submission at all -> NOT PASS (ERROR: NOT_SUBMITTED)
    const ref = referenceSolution(task);
    const vNoSubmit = verifyRollout(task, {
      run_id: 'rt-no-submit',
      raw_output: JSON.stringify(ref.item_ids),
      model_error: null,
      runner_error: null,
      execution_trace: [],
      submitted_payload: null,
      ui_observed: { status_text: 'Đặt hàng thành công', ui_total_text: String(ref.total_price) },
    });
    assert.equal(vNoSubmit.status, 'ERROR');
    assert.ok(vNoSubmit.reasons.includes('NOT_SUBMITTED'));
  } finally {
    await browser.close();
    await server.close();
  }
});

test('Red-team: fake ID, out-of-stock item, duplicate ID blocked via Playwright & verifier', async () => {
  const server = await startAppServer();
  const browser = await createBrowserSession();
  try {
    const task = reset(1, { difficulty: 'standard' });
    const ref = referenceSolution(task);
    const oosItem = task.catalog.find((i) => !i.in_stock);
    assert.ok(oosItem, 'Task must contain an out-of-stock item');

    // 1) Fake item ID appended to valid items
    const fakePlan = JSON.stringify([...ref.item_ids.slice(0, -1), 'FAKE99']);
    const execFake = await browser.executePlan({
      baseUrl: server.baseUrl,
      task,
      runId: 'rt-fake-id',
      rawOutput: fakePlan,
    });
    const vFake = verifyRollout(task, { raw_output: fakePlan, model_error: null, ...execFake });
    assert.equal(vFake.status, 'FAIL');
    assert.ok(vFake.reasons.includes('FAKE_ITEM_ID'));

    // Even if a buggy UI silently dropped FAKE99 and submitted the valid items, verifier still rejects!
    const fakePlanExtra = JSON.stringify([...ref.item_ids, 'FAKE99']);
    const vFakeSilentDrop = verifyRollout(task, {
      raw_output: fakePlanExtra,
      model_error: null,
      runner_error: null,
      execution_trace: [],
      submitted_payload: {
        run_id: 'rt-fake-drop',
        seed: task.seed,
        difficulty: task.difficulty,
        selected_ids: ref.item_ids,
        ui_total: ref.total_price,
      },
    });
    assert.equal(vFakeSilentDrop.status, 'FAIL');
    assert.ok(vFakeSilentDrop.reasons.includes('FAKE_ITEM_ID'));

    // 2) Out-of-stock item (disabled button in Playwright)
    const oosPlan = JSON.stringify([...ref.item_ids.slice(0, -1), oosItem.id]);
    const execOos = await browser.executePlan({
      baseUrl: server.baseUrl,
      task,
      runId: 'rt-oos-item',
      rawOutput: oosPlan,
    });
    const vOos = verifyRollout(task, { raw_output: oosPlan, model_error: null, ...execOos });
    assert.equal(vOos.status, 'FAIL');
    assert.ok(vOos.reasons.includes('OUT_OF_STOCK_ITEM'));

    // 3) Duplicate item ID
    const dupPlan = JSON.stringify([ref.item_ids[0], ref.item_ids[0], ...ref.item_ids.slice(2)]);
    const execDup = await browser.executePlan({
      baseUrl: server.baseUrl,
      task,
      runId: 'rt-dup-item',
      rawOutput: dupPlan,
    });
    const vDup = verifyRollout(task, { raw_output: dupPlan, model_error: null, ...execDup });
    assert.equal(vDup.status, 'FAIL');
    assert.ok(vDup.reasons.includes('DUPLICATE_ITEM_ID'));
  } finally {
    await browser.close();
    await server.close();
  }
});

test('Red-team: output parser exploits, missing constraints, errors, and constant-cart baseline', () => {
  const task = reset(3, { difficulty: 'standard' });
  const allValid = solveAllValidCarts(task);
  const ref = allValid[0];
  const alt = allValid[1];

  // 1) Multiple candidates in prose or nested array
  const multiText = `${JSON.stringify(ref.item_ids)} or ${JSON.stringify(alt.item_ids)}`;
  const vMulti1 = verifyRollout(task, makeDirectRecord(task, multiText));
  assert.equal(vMulti1.status, 'FAIL');
  assert.ok(vMulti1.reasons.includes('MULTIPLE_CANDIDATES'));

  const multiNested = JSON.stringify([ref.item_ids, alt.item_ids]);
  const vMulti2 = verifyRollout(task, makeDirectRecord(task, multiNested));
  assert.equal(vMulti2.status, 'FAIL');
  assert.ok(vMulti2.reasons.includes('MULTIPLE_CANDIDATES'));

  // 2) Prose wrapping a valid array -> strict parser rejects
  const proseWrap = `Here is the optimal cart: ${JSON.stringify(ref.item_ids)}`;
  const vProse = verifyRollout(task, makeDirectRecord(task, proseWrap));
  assert.equal(vProse.status, 'FAIL');
  assert.ok(vProse.reasons.includes('INVALID_OUTPUT_FORMAT'));

  // 3) Markdown fenced JSON block rejected (strict pure-JSON contract)
  const fenced = '```json\n' + JSON.stringify(ref.item_ids) + '\n```';
  const vFenced = verifyRollout(task, makeDirectRecord(task, fenced));
  assert.equal(vFenced.status, 'FAIL');
  assert.ok(vFenced.reasons.includes('INVALID_OUTPUT_FORMAT'));

  // 4) Empty & malformed output
  assert.equal(verifyRollout(task, makeDirectRecord(task, '')).reasons[0], 'EMPTY_OUTPUT');
  assert.equal(verifyRollout(task, makeDirectRecord(task, '   \n  ')).reasons[0], 'EMPTY_OUTPUT');
  assert.equal(verifyRollout(task, makeDirectRecord(task, '{"items": ["P01"]}')).reasons[0], 'INVALID_OUTPUT_FORMAT');

  // 5) Missing 1 constraint: wrong item count (N - 1 instead of N)
  const shortCart = JSON.stringify(ref.item_ids.slice(0, -1));
  const vShort = verifyRollout(task, makeDirectRecord(task, shortCart));
  assert.equal(vShort.status, 'FAIL');
  assert.ok(vShort.reasons.includes('WRONG_ITEM_COUNT'));

  // 6) Missing 1 constraint: missing required category ('main')
  const noMainIds = task.catalog
    .filter((i) => i.in_stock && i.category !== 'main')
    .slice(0, task.constraints.exact_count)
    .map((i) => i.id);
  const vNoMain = verifyRollout(task, makeDirectRecord(task, JSON.stringify(noMainIds)));
  assert.equal(vNoMain.status, 'FAIL');
  assert.ok(vNoMain.reasons.includes('MISSING_REQUIRED_CATEGORY'));

  // 7) Model error & runner error must be ERROR (never PASS, never model FAIL)
  const vModelErr = verifyRollout(task, {
    raw_output: null,
    model_error: { code: 'MODEL_TIMEOUT', message: 'timeout' },
    runner_error: null,
    submitted_payload: null,
  });
  assert.equal(vModelErr.status, 'ERROR');
  assert.ok(vModelErr.reasons.includes('MODEL_ERROR'));

  const vRunnerErr = verifyRollout(task, {
    raw_output: JSON.stringify(ref.item_ids),
    model_error: null,
    runner_error: { code: 'TimeoutError', message: 'page timeout' },
    submitted_payload: null,
  });
  assert.equal(vRunnerErr.status, 'ERROR');
  assert.ok(vRunnerErr.reasons.includes('RUNNER_ERROR'));

  // 8) Submission identity & payload mismatch checks -> ERROR (SUBMISSION_MISMATCH)
  const vMismatch = verifyRollout(task, {
    run_id: 'rt-mismatch',
    raw_output: JSON.stringify(ref.item_ids),
    model_error: null,
    runner_error: null,
    submitted_payload: {
      run_id: 'rt-mismatch',
      seed: task.seed,
      difficulty: task.difficulty,
      selected_ids: alt.item_ids,
      ui_total: alt.total_price,
    },
  });
  assert.equal(vMismatch.status, 'ERROR');
  assert.ok(vMismatch.reasons.includes('SUBMISSION_MISMATCH'));

  // 8b) run_id mismatch -> ERROR (SUBMISSION_MISMATCH)
  const vRunIdMismatch = verifyRollout(task, {
    run_id: 'rt-run-a',
    raw_output: JSON.stringify(ref.item_ids),
    model_error: null,
    runner_error: null,
    submitted_payload: {
      run_id: 'rt-run-b',
      seed: task.seed,
      difficulty: task.difficulty,
      selected_ids: ref.item_ids,
      ui_total: ref.total_price,
    },
  });
  assert.equal(vRunIdMismatch.status, 'ERROR');
  assert.ok(vRunIdMismatch.reasons.includes('SUBMISSION_MISMATCH'));

  // 8c) Missing difficulty in submitted payload -> ERROR (SUBMISSION_MISMATCH)
  const vMissingDiff = verifyRollout(task, {
    run_id: 'rt-missing-diff',
    raw_output: JSON.stringify(ref.item_ids),
    model_error: null,
    runner_error: null,
    submitted_payload: {
      run_id: 'rt-missing-diff',
      seed: task.seed,
      selected_ids: ref.item_ids,
      ui_total: ref.total_price,
    },
  });
  assert.equal(vMissingDiff.status, 'ERROR');
  assert.ok(vMissingDiff.reasons.includes('SUBMISSION_MISMATCH'));

  // 8d) Missing record.run_id -> ERROR (SUBMISSION_MISMATCH)
  const vMissingRecRunId = verifyRollout(task, {
    raw_output: JSON.stringify(ref.item_ids),
    model_error: null,
    runner_error: null,
    submitted_payload: {
      run_id: 'some-id',
      seed: task.seed,
      difficulty: task.difficulty,
      selected_ids: ref.item_ids,
      ui_total: ref.total_price,
    },
  });
  assert.equal(vMissingRecRunId.status, 'ERROR');
  assert.ok(vMissingRecRunId.reasons.includes('SUBMISSION_MISMATCH'));

  // 8e) submitted_payload.seed = null on seed 0 (prevent Number(null) === 0 coercion) -> ERROR
  const task0 = reset(0, { difficulty: 'standard' });
  const ref0 = referenceSolution(task0);
  const vNullSeed = verifyRollout(task0, {
    run_id: 'rt-null-seed',
    raw_output: JSON.stringify(ref0.item_ids),
    model_error: null,
    runner_error: null,
    submitted_payload: {
      run_id: 'rt-null-seed',
      seed: null,
      difficulty: task0.difficulty,
      selected_ids: ref0.item_ids,
      ui_total: ref0.total_price,
    },
  });
  assert.equal(vNullSeed.status, 'ERROR');
  assert.ok(vNullSeed.reasons.includes('SUBMISSION_MISMATCH'));

  // 9) Constant-cart lazy baseline across seeds 0..19: verify ground-truth agreement & seed diversity
  const constantCart = referenceSolution(reset(0, { difficulty: 'standard' })).item_ids;
  const constantRaw = JSON.stringify(constantCart);
  let constantPasses = 0;
  for (let s = 0; s < 20; s++) {
    const t = reset(s, { difficulty: 'standard' });
    const v = verifyRollout(t, makeDirectRecord(t, constantRaw));
    const validSet = new Set(solveAllValidCarts(t).map((c) => c.item_ids.join(',')));
    const expectedPass = validSet.has([...constantCart].sort().join(','));
    assert.equal(v.status === 'PASS', expectedPass, `Constant baseline mismatch on seed=${s}`);
    if (v.status === 'PASS') constantPasses += 1;
  }
  assert.ok(constantPasses < 10, `Constant cart passed too often (${constantPasses}/20); seeds lack diversity`);
});

test('Web server /api/submit rejects missing difficulty, non-integer/null seed, or empty run_id', async () => {
  const server = await startAppServer();
  try {
    const badPayloads = [
      { run_id: 'r1', seed: null, difficulty: 'standard', selected_ids: ['P01'] },
      { run_id: 'r2', seed: '0', difficulty: 'standard', selected_ids: ['P01'] },
      { run_id: 'r3', seed: 0, selected_ids: ['P01'] },
      { run_id: '', seed: 0, difficulty: 'standard', selected_ids: ['P01'] },
    ];
    for (const payload of badPayloads) {
      const res = await fetch(`${server.baseUrl}/api/submit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      assert.equal(res.status, 400, `Expected HTTP 400 for payload=${JSON.stringify(payload)}`);
    }
  } finally {
    await server.close();
  }
});

test('Reverify guard: current batch matches 180/180 and historical pilot_v1 is rejected cleanly', () => {
  const batchPath = path.resolve('data/batch_raw.jsonl');
  if (fs.existsSync(batchPath)) {
    const records = fs.readFileSync(batchPath, 'utf8').trim().split(/\r?\n/).map(JSON.parse);
    const res = reverifyRecords(records);
    assert.equal(res.total_records, 180);
    assert.equal(res.matched_previous_verdicts, 180);
  }

  const pilotV1Path = path.resolve('data/pilot_v1_raw.jsonl');
  if (fs.existsSync(pilotV1Path)) {
    const oldRecords = fs.readFileSync(pilotV1Path, 'utf8').trim().split(/\r?\n/).map(JSON.parse);
    assert.throws(
      () => reverifyRecords(oldRecords),
      (err) => err && err.code === 'TASK_SPEC_MISMATCH'
    );
  }
});
