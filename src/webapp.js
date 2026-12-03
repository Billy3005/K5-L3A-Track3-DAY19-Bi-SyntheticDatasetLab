import http from 'node:http';
import { URL } from 'node:url';
import { createRng, shuffle } from './prng.js';
import { reset } from './tasks.js';

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderTaskPage(task, runId, shuffleDom) {
  const displayCatalog = shuffleDom
    ? shuffle(createRng(task.seed * 7919 + 17), task.catalog)
    : task.catalog;

  const rows = displayCatalog
    .map((item) => {
      const disabledAttr = item.in_stock ? '' : 'disabled';
      const stockLabel = item.in_stock ? 'Còn hàng' : 'Hết hàng';
      const vegLabel = item.is_vegetarian ? 'Chay' : 'Mặn';
      return `<tr data-row-id="${escapeHtml(item.id)}" data-in-stock="${item.in_stock}">
        <td class="mono">${escapeHtml(item.id)}</td>
        <td>${escapeHtml(item.name)}</td>
        <td>${escapeHtml(item.category)}</td>
        <td class="mono">${item.price}</td>
        <td>${vegLabel}</td>
        <td>${stockLabel}</td>
        <td>
          <button
            type="button"
            class="item-btn"
            data-add-id="${escapeHtml(item.id)}"
            data-price="${item.price}"
            data-selected="false"
            ${disabledAttr}
          >${item.in_stock ? 'Thêm vào giỏ' : 'Hết hàng'}</button>
        </td>
      </tr>`;
    })
    .join('\n');

  const c = task.constraints;
  const maxPerCatHtml =
    c.max_per_category != null
      ? `<li>Tối đa <b>${c.max_per_category}</b> món mỗi nhóm.</li>`
      : '';

  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>Lab 19 Cart Env · Seed ${task.seed}</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 960px; margin: 24px auto; padding: 0 16px; color: #1f2937; }
    h1 { font-size: 20px; margin-bottom: 8px; }
    .meta { color: #4b5563; font-size: 13px; margin-bottom: 16px; }
    .box { border: 1px solid #d1d5db; border-radius: 8px; padding: 12px 16px; margin-bottom: 16px; background: #f9fafb; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 16px; font-size: 14px; }
    th, td { border-bottom: 1px solid #e5e7eb; padding: 8px; text-align: left; }
    .mono { font-family: ui-monospace, monospace; }
    button { padding: 6px 10px; border-radius: 6px; border: 1px solid #374151; background: #fff; cursor: pointer; }
    button[data-selected="true"] { background: #16a34a; color: #fff; border-color: #15803d; }
    button:disabled { opacity: 0.45; cursor: not-allowed; background: #e5e7eb; }
    #submit-order { background: #2563eb; color: #fff; border-color: #1d4ed8; font-weight: 600; }
    #order-status { margin-top: 12px; font-weight: 600; }
  </style>
</head>
<body>
  <h1>Giỏ hàng có ràng buộc · Seed <span id="task-seed">${task.seed}</span></h1>
  <div class="meta">run_id=<span id="run-id">${escapeHtml(runId)}</span> · difficulty=${escapeHtml(task.difficulty)}</div>

  <div class="box" id="task-constraints">
    <strong>Ràng buộc:</strong>
    <ul>
      <li>Chọn đúng <b>${c.exact_count}</b> món khác nhau (chỉ chọn món còn hàng).</li>
      <li>Có ít nhất 1 món ở mỗi nhóm bắt buộc: <b>${escapeHtml(c.required_categories.join(', '))}</b>.</li>
      <li>Có ít nhất <b>${c.min_vegetarian}</b> món chay.</li>
      <li>Tổng tiền không vượt quá <b>${c.max_budget}</b> VND.</li>
      ${maxPerCatHtml}
    </ul>
  </div>

  <table id="catalog-table">
    <thead>
      <tr>
        <th>Mã</th><th>Tên món</th><th>Nhóm</th><th>Giá (VND)</th><th>Chay/Mặn</th><th>Kho</th><th>Thao tác</th>
      </tr>
    </thead>
    <tbody>
      ${rows}
    </tbody>
  </table>

  <div class="box" id="cart-panel">
    <div>Số món đã chọn: <span id="cart-count">0</span></div>
    <div>Danh sách mã: <span id="cart-items" class="mono">[]</span></div>
    <div>Tổng tiền hiển thị trên UI: <span id="cart-total" class="mono">0</span> VND</div>
    <div style="margin-top: 10px;">
      <button type="button" id="submit-order">Gửi đơn hàng</button>
    </div>
    <div id="order-status" data-submitted="false">Chưa gửi đơn</div>
  </div>

  <script>
    const SEED = ${task.seed};
    const RUN_ID = ${JSON.stringify(runId)};
    const DIFFICULTY = ${JSON.stringify(task.difficulty)};
    const selected = [];
    const priceById = {};
    const clientEvents = [];

    document.querySelectorAll('.item-btn').forEach((btn) => {
      const id = btn.dataset.addId;
      priceById[id] = Number(btn.dataset.price);
      btn.addEventListener('click', () => {
        const idx = selected.indexOf(id);
        if (idx >= 0) {
          selected.splice(idx, 1);
          btn.dataset.selected = 'false';
          btn.textContent = 'Thêm vào giỏ';
          clientEvents.push({ type: 'remove', item_id: id, cart_after: [...selected] });
        } else {
          selected.push(id);
          btn.dataset.selected = 'true';
          btn.textContent = 'Đã chọn';
          clientEvents.push({ type: 'add', item_id: id, cart_after: [...selected] });
        }
        renderCart();
      });
    });

    function renderCart() {
      const total = selected.reduce((acc, id) => acc + (priceById[id] || 0), 0);
      document.getElementById('cart-count').textContent = String(selected.length);
      document.getElementById('cart-items').textContent = JSON.stringify(selected);
      document.getElementById('cart-total').textContent = String(total);
    }

    document.getElementById('submit-order').addEventListener('click', async () => {
      const uiTotal = Number(document.getElementById('cart-total').textContent);
      const res = await fetch('/api/submit', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          run_id: RUN_ID,
          seed: SEED,
          difficulty: DIFFICULTY,
          selected_ids: [...selected],
          ui_total: uiTotal,
          client_events: [...clientEvents],
        }),
      });
      const data = await res.json();
      const statusEl = document.getElementById('order-status');
      statusEl.dataset.submitted = res.ok ? 'true' : 'false';
      statusEl.textContent = res.ok ? 'Đặt hàng thành công' : ('Lỗi gửi đơn: ' + (data.error || 'unknown'));
    });
  </script>
</body>
</html>`;
}

export async function startAppServer() {
  const submissions = new Map();

  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');

    if (req.method === 'GET' && url.pathname.startsWith('/task/')) {
      const seedStr = url.pathname.slice('/task/'.length);
      const seed = Number(seedStr);
      const runId = url.searchParams.get('run_id') || `run-${seed}`;
      const difficulty = url.searchParams.get('difficulty') || 'standard';
      const shuffleDom = url.searchParams.get('shuffle_dom') === '1';
      const maxBudgetParam = url.searchParams.get('max_budget');

      try {
        const baseTask = reset(seed, { difficulty });
        let task = baseTask;
        if (maxBudgetParam !== null) {
          const overrideBudget = Number(maxBudgetParam);
          if (!Number.isSafeInteger(overrideBudget) || overrideBudget < 0) {
            throw new Error(`Invalid max_budget override: ${maxBudgetParam}`);
          }
          task = {
            ...baseTask,
            constraints: { ...baseTask.constraints, max_budget: overrideBudget },
          };
        }
        const html = renderTaskPage(task, runId, shuffleDom);
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(html);
      } catch (err) {
        res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/submit') {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        try {
          const payload = JSON.parse(body || '{}');
          if (
            typeof payload.run_id !== 'string' ||
            payload.run_id.trim().length === 0 ||
            !Number.isInteger(payload.seed) ||
            payload.seed < 0 ||
            typeof payload.difficulty !== 'string' ||
            payload.difficulty.trim().length === 0 ||
            !Array.isArray(payload.selected_ids)
          ) {
            res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
            res.end(
              JSON.stringify({
                error: 'Invalid submission payload: require string run_id, non-negative integer seed, string difficulty, and array selected_ids',
              })
            );
            return;
          }
          const stored = {
            run_id: payload.run_id,
            seed: payload.seed,
            difficulty: payload.difficulty,
            selected_ids: payload.selected_ids.map((x) => String(x)),
            ui_total: Number(payload.ui_total),
            client_events: Array.isArray(payload.client_events) ? payload.client_events : [],
            received_at: new Date().toISOString(),
          };
          submissions.set(stored.run_id, stored);
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, run_id: stored.run_id, count: stored.selected_ids.length }));
        } catch (err) {
          res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: err.message }));
        }
      });
      return;
    }

    if (req.method === 'GET' && url.pathname.startsWith('/api/submission/')) {
      const runId = decodeURIComponent(url.pathname.slice('/api/submission/'.length));
      const record = submissions.get(runId);
      if (!record) {
        res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Submission not found' }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(record));
      return;
    }

    res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    getSubmission: (runId) => submissions.get(runId) || null,
    clearSubmission: (runId) => submissions.delete(runId),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
