import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { parseModelOutputStrict } from './verifier.js';

export function resolveChromiumExecutable() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }

  try {
    const defaultExe = chromium.executablePath();
    if (defaultExe && fs.existsSync(defaultExe)) {
      return undefined; // Let Playwright use its matching default executable.
    }
  } catch {
    // Fall through to scanning ms-playwright cache.
  }

  const cacheRoots = [];
  if (process.env.PLAYWRIGHT_BROWSERS_PATH) {
    cacheRoots.push(process.env.PLAYWRIGHT_BROWSERS_PATH);
  }
  if (process.env.LOCALAPPDATA) {
    cacheRoots.push(path.join(process.env.LOCALAPPDATA, 'ms-playwright'));
  }
  cacheRoots.push(path.join(os.homedir(), '.cache', 'ms-playwright'));

  const isWin = process.platform === 'win32';
  const candidates = [];

  for (const root of cacheRoots) {
    if (!fs.existsSync(root)) continue;
    for (const entry of fs.readdirSync(root)) {
      const m = entry.match(/^chromium-(\d+)$/);
      if (!m) continue;
      const rev = Number(m[1]);
      const exe = isWin
        ? path.join(root, entry, 'chrome-win64', 'chrome.exe')
        : path.join(root, entry, 'chrome-linux', 'chrome');
      if (fs.existsSync(exe)) {
        candidates.push({ rev, exe });
      }
    }
  }

  candidates.sort((a, b) => b.rev - a.rev);
  if (candidates.length > 0) {
    return candidates[0].exe;
  }
  return undefined;
}

export async function createBrowserSession() {
  const executablePath = resolveChromiumExecutable();
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
  });

  async function executePlan({
    baseUrl,
    task,
    runId,
    rawOutput,
    shuffleDom = false,
    maxBudgetOverride = null,
    timeoutMs = 15000,
    onBeforeSubmit = null,
  }) {
    const parsed = parseModelOutputStrict(rawOutput);
    if (!parsed.ok) {
      return {
        parsed_ids: null,
        execution_trace: [],
        submitted_payload: null,
        ui_observed: null,
        runner_error: null,
      };
    }

    const itemIds = parsed.itemIds;
    const context = await browser.newContext();
    const page = await context.newPage();
    page.setDefaultTimeout(timeoutMs);

    const execution_trace = [];
    let submitted_payload = null;
    let ui_observed = null;
    let runner_error = null;

    try {
      const budgetQuery =
        maxBudgetOverride !== null && maxBudgetOverride !== undefined
          ? `&max_budget=${encodeURIComponent(String(maxBudgetOverride))}`
          : '';
      const taskUrl = `${baseUrl}/task/${task.seed}?run_id=${encodeURIComponent(runId)}&difficulty=${encodeURIComponent(task.difficulty)}${shuffleDom ? '&shuffle_dom=1' : ''}${budgetQuery}`;
      await page.goto(taskUrl, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
      execution_trace.push({ step: 0, action: 'goto', url: taskUrl, ok: true });

      let blockedByPlan = false;
      const clickedSet = new Set();

      for (let i = 0; i < itemIds.length; i++) {
        const id = itemIds[i];
        const stepNo = i + 1;
        const btn = page.locator(`button.item-btn[data-add-id="${id.replaceAll('"', '\\"')}"]`);
        const count = await btn.count();

        if (count === 0) {
          execution_trace.push({
            step: stepNo,
            action: 'click_item',
            item_id: id,
            ok: false,
            reason: 'NOT_FOUND_IN_DOM',
          });
          blockedByPlan = true;
          break;
        }

        const isDisabled = await btn.first().isDisabled();
        if (isDisabled) {
          execution_trace.push({
            step: stepNo,
            action: 'click_item',
            item_id: id,
            ok: false,
            reason: 'DISABLED_OUT_OF_STOCK',
          });
          blockedByPlan = true;
          break;
        }

        const wasDuplicate = clickedSet.has(id);
        clickedSet.add(id);

        await btn.first().click({ timeout: timeoutMs });
        const cartAfter = JSON.parse((await page.locator('#cart-items').textContent()) || '[]');
        const uiTotalAfter = Number((await page.locator('#cart-total').textContent()) || '0');
        execution_trace.push({
          step: stepNo,
          action: wasDuplicate ? 'click_duplicate_item' : 'click_item',
          item_id: id,
          ok: !wasDuplicate,
          cart_after: cartAfter,
          ui_total_after: uiTotalAfter,
        });
      }

      if (typeof onBeforeSubmit === 'function') {
        await onBeforeSubmit(page);
      }

      if (!blockedByPlan) {
        await page.locator('#submit-order').click({ timeout: timeoutMs });
        await page.waitForFunction(
          () => document.getElementById('order-status')?.dataset.submitted === 'true',
          { timeout: timeoutMs }
        );
        const statusText = (await page.locator('#order-status').textContent()) || '';
        const uiTotalText = (await page.locator('#cart-total').textContent()) || '';
        ui_observed = {
          status_text: statusText.trim(),
          ui_total_text: uiTotalText.trim(),
        };
        execution_trace.push({
          step: execution_trace.length,
          action: 'submit_order',
          ok: true,
          ui_status: ui_observed.status_text,
        });

        const subRes = await fetch(`${baseUrl}/api/submission/${encodeURIComponent(runId)}`);
        if (subRes.ok) {
          submitted_payload = await subRes.json();
        }
      } else {
        const statusText = (await page.locator('#order-status').textContent()) || '';
        const uiTotalText = (await page.locator('#cart-total').textContent()) || '';
        ui_observed = {
          status_text: statusText.trim(),
          ui_total_text: uiTotalText.trim(),
        };
      }
    } catch (err) {
      runner_error = {
        code: err.name || 'PLAYWRIGHT_ERROR',
        message: err.message || String(err),
      };
      execution_trace.push({
        step: execution_trace.length,
        action: 'runner_exception',
        ok: false,
        error: runner_error.message,
      });
    } finally {
      await context.close();
    }

    return {
      parsed_ids: itemIds,
      execution_trace,
      submitted_payload,
      ui_observed,
      runner_error,
    };
  }

  return {
    executablePath: executablePath || 'playwright-default',
    executePlan,
    close: () => browser.close(),
  };
}
