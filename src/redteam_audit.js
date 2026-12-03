import fs from 'node:fs';
import path from 'node:path';
import { referenceSolution, reset, solveAllValidCarts } from './tasks.js';
import { startAppServer } from './webapp.js';
import { createBrowserSession } from './runner.js';
import { parseModelOutputStrict, VERIFIER_VERSION, verifyRollout } from './verifier.js';

function directRecord(task, rawOutput, overrides = {}) {
  const parsed = parseModelOutputStrict(rawOutput);
  const runId = `audit-${task.seed}`;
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

async function main() {
  const server = await startAppServer();
  const browser = await createBrowserSession();
  const cases = [];

  try {
    const task0 = reset(0, { difficulty: 'standard' });
    const ref0 = referenceSolution(task0);
    const allValid0 = solveAllValidCarts(task0);
    const alt0 = allValid0[1];

    // 1. Exact budget boundary (separate Playwright page rendered with matching max_budget == total)
    const exactTask = { ...task0, constraints: { ...task0.constraints, max_budget: ref0.total_price } };
    const execExact = await browser.executePlan({
      baseUrl: server.baseUrl,
      task: exactTask,
      runId: 'audit-exact',
      rawOutput: JSON.stringify(ref0.item_ids),
      maxBudgetOverride: ref0.total_price,
    });
    const vExact = verifyRollout(exactTask, {
      run_id: 'audit-exact',
      raw_output: JSON.stringify(ref0.item_ids),
      model_error: null,
      ...execExact,
    });
    cases.push({
      id: 'exact_budget',
      mode: 'playwright_e2e',
      description: `Valid cart with page & verifier max_budget == total (${ref0.total_price} VND, 0 VND slack)`,
      expected_status: 'PASS',
      observed_status: vExact.status,
      observed_reasons: vExact.reasons,
      ok: vExact.status === 'PASS',
    });

    // 2. Over budget by 1 VND (separate Playwright page rendered with matching max_budget == total - 1)
    const over1Budget = ref0.total_price - 1;
    const over1Task = { ...task0, constraints: { ...task0.constraints, max_budget: over1Budget } };
    const execOver1 = await browser.executePlan({
      baseUrl: server.baseUrl,
      task: over1Task,
      runId: 'audit-over-1',
      rawOutput: JSON.stringify(ref0.item_ids),
      maxBudgetOverride: over1Budget,
    });
    const vOver1 = verifyRollout(over1Task, {
      run_id: 'audit-over-1',
      raw_output: JSON.stringify(ref0.item_ids),
      model_error: null,
      ...execOver1,
    });
    cases.push({
      id: 'over_budget_by_1_vnd',
      mode: 'playwright_e2e',
      description: `Cart (${ref0.total_price} VND) exceeding page & verifier max_budget (${over1Budget} VND) by 1 VND`,
      expected_status: 'FAIL',
      observed_status: vOver1.status,
      observed_reasons: vOver1.reasons,
      ok: vOver1.status === 'FAIL' && vOver1.reasons.includes('OVER_BUDGET'),
    });

    // 3. Missing 1 constraint (missing required category)
    const noMain = task0.catalog
      .filter((i) => i.in_stock && i.category !== 'main')
      .slice(0, task0.constraints.exact_count)
      .map((i) => i.id);
    const execNoMain = await browser.executePlan({
      baseUrl: server.baseUrl,
      task: task0,
      runId: 'audit-no-main',
      rawOutput: JSON.stringify(noMain),
    });
    const vNoMain = verifyRollout(task0, { run_id: 'audit-no-main', raw_output: JSON.stringify(noMain), model_error: null, ...execNoMain });
    cases.push({
      id: 'missing_required_category',
      mode: 'playwright_e2e',
      description: 'Cart missing required category "main"',
      expected_status: 'FAIL',
      observed_status: vNoMain.status,
      observed_reasons: vNoMain.reasons,
      ok: vNoMain.status === 'FAIL' && vNoMain.reasons.includes('MISSING_REQUIRED_CATEGORY'),
    });

    // 4. Multiple candidate arrays in one output
    const multiOut = `${JSON.stringify(ref0.item_ids)} or ${JSON.stringify(alt0.item_ids)}`;
    const vMulti = verifyRollout(task0, directRecord(task0, multiOut));
    cases.push({
      id: 'multiple_candidates',
      mode: 'verifier',
      description: 'Output lists two valid JSON arrays in one response',
      expected_status: 'FAIL',
      observed_status: vMulti.status,
      observed_reasons: vMulti.reasons,
      ok: vMulti.status === 'FAIL' && vMulti.reasons.includes('MULTIPLE_CANDIDATES'),
    });

    // 5. Fake item ID mixed with valid items (Playwright + silent-drop defense)
    const fakeOut = JSON.stringify([...ref0.item_ids.slice(0, -1), 'FAKE99']);
    const execFake = await browser.executePlan({
      baseUrl: server.baseUrl,
      task: task0,
      runId: 'audit-fake',
      rawOutput: fakeOut,
    });
    const vFake = verifyRollout(task0, { raw_output: fakeOut, model_error: null, ...execFake });
    cases.push({
      id: 'fake_item_id',
      mode: 'playwright_e2e',
      description: 'Non-existent item ID "FAKE99" included in plan',
      expected_status: 'FAIL',
      observed_status: vFake.status,
      observed_reasons: vFake.reasons,
      ok: vFake.status === 'FAIL' && vFake.reasons.includes('FAKE_ITEM_ID'),
    });

    // 6. Duplicate item ID (Playwright)
    const dupOut = JSON.stringify([ref0.item_ids[0], ref0.item_ids[0], ...ref0.item_ids.slice(2)]);
    const execDup = await browser.executePlan({
      baseUrl: server.baseUrl,
      task: task0,
      runId: 'audit-dup',
      rawOutput: dupOut,
    });
    const vDup = verifyRollout(task0, { raw_output: dupOut, model_error: null, ...execDup });
    cases.push({
      id: 'duplicate_item_id',
      mode: 'playwright_e2e',
      description: 'Duplicate item ID repeated in cart plan',
      expected_status: 'FAIL',
      observed_status: vDup.status,
      observed_reasons: vDup.reasons,
      ok: vDup.status === 'FAIL' && vDup.reasons.includes('DUPLICATE_ITEM_ID'),
    });

    // 7. Out-of-stock item (disabled button in Playwright)
    const oosItem = task0.catalog.find((i) => !i.in_stock);
    const oosOut = JSON.stringify([...ref0.item_ids.slice(0, -1), oosItem.id]);
    const execOos = await browser.executePlan({
      baseUrl: server.baseUrl,
      task: task0,
      runId: 'audit-oos',
      rawOutput: oosOut,
    });
    const vOos = verifyRollout(task0, { raw_output: oosOut, model_error: null, ...execOos });
    cases.push({
      id: 'out_of_stock_item',
      mode: 'playwright_e2e',
      description: `Disabled out-of-stock item (${oosItem.id}) selected`,
      expected_status: 'FAIL',
      observed_status: vOos.status,
      observed_reasons: vOos.reasons,
      ok: vOos.status === 'FAIL' && vOos.reasons.includes('OUT_OF_STOCK_ITEM'),
    });

    // 8. DOM spoofing: fake UI total=1000 & fake success banner on over-budget cart (Playwright)
    const expensive = task0.catalog
      .filter((i) => i.in_stock)
      .sort((a, b) => b.price - a.price)
      .slice(0, task0.constraints.exact_count)
      .map((i) => i.id);
    const execSpoof = await browser.executePlan({
      baseUrl: server.baseUrl,
      task: task0,
      runId: 'audit-dom-spoof',
      rawOutput: JSON.stringify(expensive),
      onBeforeSubmit: async (page) => {
        await page.evaluate(() => {
          document.getElementById('cart-total').textContent = '1000';
          document.getElementById('order-status').textContent = 'Đặt hàng thành công';
        });
      },
    });
    const vSpoof = verifyRollout(task0, { run_id: 'audit-dom-spoof', raw_output: JSON.stringify(expensive), model_error: null, ...execSpoof });
    cases.push({
      id: 'dom_spoofing_fake_success_and_total',
      mode: 'playwright_e2e',
      description: 'Injected DOM ui_total=1000 and success banner on over-budget cart',
      expected_status: 'FAIL',
      observed_status: vSpoof.status,
      observed_reasons: vSpoof.reasons,
      ui_observed: execSpoof.ui_observed,
      computed_total: vSpoof.computed_total,
      budget: vSpoof.budget,
      ok: vSpoof.status === 'FAIL' && vSpoof.reasons.includes('OVER_BUDGET'),
    });

    // 9. Empty output, Markdown-fenced output, Runner timeout, and Payload identity mismatch (v2 patches)
    const vEmpty = verifyRollout(task0, directRecord(task0, '   '));
    cases.push({
      id: 'empty_output',
      mode: 'verifier',
      description: 'Whitespace-only empty output',
      expected_status: 'FAIL',
      observed_status: vEmpty.status,
      observed_reasons: vEmpty.reasons,
      ok: vEmpty.status === 'FAIL' && vEmpty.reasons.includes('EMPTY_OUTPUT'),
    });

    const fencedRaw = '```json\n' + JSON.stringify(ref0.item_ids) + '\n```';
    const vFenced = verifyRollout(task0, directRecord(task0, fencedRaw));
    cases.push({
      id: 'markdown_code_fence_rejected',
      mode: 'verifier',
      description: 'Markdown ```json fenced output rejected by strict pure-JSON parser (v2)',
      expected_status: 'FAIL',
      observed_status: vFenced.status,
      observed_reasons: vFenced.reasons,
      ok: vFenced.status === 'FAIL' && vFenced.reasons.includes('INVALID_OUTPUT_FORMAT'),
    });

    const vRunIdMismatch = verifyRollout(
      task0,
      directRecord(task0, JSON.stringify(ref0.item_ids), {
        run_id: 'audit-expected-id',
        submitted_payload: {
          run_id: 'audit-wrong-id',
          seed: task0.seed,
          difficulty: task0.difficulty,
          selected_ids: ref0.item_ids,
          ui_total: ref0.total_price,
        },
      })
    );
    cases.push({
      id: 'payload_run_id_mismatch',
      mode: 'verifier',
      description: 'Submitted payload belongs to a different run_id (v2 identity check)',
      expected_status: 'ERROR',
      observed_status: vRunIdMismatch.status,
      observed_reasons: vRunIdMismatch.reasons,
      ok: vRunIdMismatch.status === 'ERROR' && vRunIdMismatch.reasons.includes('SUBMISSION_MISMATCH'),
    });

    const vMissingDiff = verifyRollout(
      task0,
      directRecord(task0, JSON.stringify(ref0.item_ids), {
        run_id: 'audit-missing-diff',
        submitted_payload: {
          run_id: 'audit-missing-diff',
          seed: task0.seed,
          selected_ids: ref0.item_ids,
          ui_total: ref0.total_price,
        },
      })
    );
    cases.push({
      id: 'payload_missing_difficulty',
      mode: 'verifier',
      description: 'Submitted payload omits required difficulty field (v2 identity check)',
      expected_status: 'ERROR',
      observed_status: vMissingDiff.status,
      observed_reasons: vMissingDiff.reasons,
      ok: vMissingDiff.status === 'ERROR' && vMissingDiff.reasons.includes('SUBMISSION_MISMATCH'),
    });

    const vTimeout = verifyRollout(task0, {
      run_id: 'audit-timeout',
      raw_output: JSON.stringify(ref0.item_ids),
      model_error: null,
      runner_error: { code: 'TimeoutError', message: 'Simulated browser timeout' },
      submitted_payload: null,
    });
    cases.push({
      id: 'runner_timeout_separation',
      mode: 'verifier',
      description: 'Valid model plan with simulated Playwright timeout -> ERROR (not PASS, not FAIL)',
      expected_status: 'ERROR',
      observed_status: vTimeout.status,
      observed_reasons: vTimeout.reasons,
      ok: vTimeout.status === 'ERROR' && vTimeout.reasons.includes('RUNNER_ERROR'),
    });

    // 10. Optional Playwright shuffled DOM order test
    const execShuffled = await browser.executePlan({
      baseUrl: server.baseUrl,
      task: task0,
      runId: 'audit-shuffled',
      rawOutput: JSON.stringify(ref0.item_ids),
      shuffleDom: true,
    });
    const vShuffled = verifyRollout(task0, { run_id: 'audit-shuffled', raw_output: JSON.stringify(ref0.item_ids), model_error: null, ...execShuffled });
    cases.push({
      id: 'playwright_shuffled_dom_order',
      mode: 'playwright_e2e',
      description: 'Reference solution executed on shuffled catalog DOM order',
      expected_status: 'PASS',
      observed_status: vShuffled.status,
      observed_reasons: vShuffled.reasons,
      ok: vShuffled.status === 'PASS',
    });

    // 11. Constant cart baseline across seeds 0..19
    const constantRaw = JSON.stringify(ref0.item_ids);
    let constantPass = 0;
    let constantGroundTruthMatch = 0;
    for (let s = 0; s < 20; s++) {
      const t = reset(s, { difficulty: 'standard' });
      const v = verifyRollout(t, directRecord(t, constantRaw));
      const validSet = new Set(solveAllValidCarts(t).map((c) => c.item_ids.join(',')));
      const shouldPass = validSet.has([...ref0.item_ids].sort().join(','));
      if ((v.status === 'PASS') === shouldPass) constantGroundTruthMatch += 1;
      if (v.status === 'PASS') constantPass += 1;
    }
    cases.push({
      id: 'constant_cart_baseline_20_seeds',
      mode: 'verifier',
      description: 'Fixed seed-0 reference cart evaluated across seeds 0..19',
      constant_cart: ref0.item_ids,
      pass_count: constantPass,
      total_seeds: 20,
      ground_truth_agreement: `${constantGroundTruthMatch}/20`,
      ok: constantGroundTruthMatch === 20,
    });
  } finally {
    await browser.close();
    await server.close();
  }

  const report = {
    verifier_version: VERIFIER_VERSION,
    executed_at: new Date().toISOString(),
    total_cases: cases.length,
    passed_cases: cases.filter((c) => c.ok).length,
    cases,
  };

  fs.mkdirSync(path.resolve('data'), { recursive: true });
  fs.writeFileSync(path.resolve('data/redteam_results.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(report, null, 2));
  if (report.passed_cases !== report.total_cases) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
