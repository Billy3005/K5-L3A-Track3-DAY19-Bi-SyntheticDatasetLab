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

const CATEGORY_META = {
  main: { label: 'Món chính', tone: 'cat-main' },
  side: { label: 'Món phụ', tone: 'cat-side' },
  drink: { label: 'Đồ uống', tone: 'cat-drink' },
  fruit: { label: 'Tráng miệng', tone: 'cat-fruit' },
};

function formatVndPretty(amount) {
  return Number(amount).toLocaleString('vi-VN');
}

function renderTaskPage(task, runId, shuffleDom) {
  const displayCatalog = shuffleDom
    ? shuffle(createRng(task.seed * 7919 + 17), task.catalog)
    : task.catalog;

  const c = task.constraints;
  const reqCatLabels = c.required_categories.map(
    (cat) => `${CATEGORY_META[cat]?.label || cat} (${cat})`
  );

  const rows = displayCatalog
    .map((item) => {
      const disabledAttr = item.in_stock ? '' : 'disabled';
      const catInfo = CATEGORY_META[item.category] || { label: item.category, tone: '' };
      const vegBadge = item.is_vegetarian
        ? '<span class="tag tag-veg">Chay</span>'
        : '<span class="tag tag-meat">Mặn</span>';
      const stockBadge = item.in_stock
        ? '<span class="stock-dot stock-in">Còn hàng</span>'
        : '<span class="stock-dot stock-out">Hết hàng</span>';

      return `<tr
        class="menu-row${item.in_stock ? '' : ' is-oos'}"
        data-row-id="${escapeHtml(item.id)}"
        data-category="${escapeHtml(item.category)}"
        data-in-stock="${item.in_stock}"
        data-selected="false"
      >
        <td class="col-id"><span class="dish-code">${escapeHtml(item.id)}</span></td>
        <td class="col-name">
          <div class="dish-title">${escapeHtml(item.name)}</div>
          <div class="dish-sub">${escapeHtml(catInfo.label)}</div>
        </td>
        <td class="col-cat"><span class="tag ${catInfo.tone}">${escapeHtml(catInfo.label)}</span></td>
        <td class="col-diet">${vegBadge}</td>
        <td class="col-stock">${stockBadge}</td>
        <td class="col-price">
          <span class="price-val">${formatVndPretty(item.price)}</span><span class="price-unit"> đ</span>
        </td>
        <td class="col-act">
          <button
            type="button"
            class="item-btn"
            data-add-id="${escapeHtml(item.id)}"
            data-name="${escapeHtml(item.name)}"
            data-category="${escapeHtml(item.category)}"
            data-veg="${item.is_vegetarian}"
            data-price="${item.price}"
            data-selected="false"
            ${disabledAttr}
          >${item.in_stock ? 'Thêm vào giỏ' : 'Hết hàng'}</button>
        </td>
      </tr>`;
    })
    .join('\n');

  const maxPerCatHtml =
    c.max_per_category != null
      ? `<li class="rule-item" data-rule="max-per-cat"><span class="rule-check" aria-hidden="true"></span><span>Tối đa <strong>${c.max_per_category}</strong> món cho mỗi nhóm.</span></li>`
      : '';

  const prevSeed = Math.max(0, task.seed - 1);
  const nextSeed = task.seed + 1;
  const altDiff = task.difficulty === 'hard' ? 'standard' : 'hard';
  const toggleShuffle = shuffleDom ? '0' : '1';
  const catalogJson = JSON.stringify(
    task.catalog.map((i) => ({
      id: i.id,
      name: i.name,
      category: i.category,
      price: i.price,
      is_vegetarian: i.is_vegetarian,
      in_stock: i.in_stock,
    }))
  );

  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Lab 19 Cart Env · Seed ${task.seed}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;500;600;700&display=swap" rel="stylesheet" />
  <style>
    :root {
      --surface: #F6FAF8;
      --paper: #FFFFFF;
      --jade: #14533C;
      --jade-deep: #0E3B2A;
      --jade-soft: #E5F2EC;
      --turmeric: #B4690E;
      --turmeric-soft: #FEF5E7;
      --lacquer: #B42318;
      --lacquer-soft: #FDECEB;
      --ink: #16211C;
      --ink-muted: #4E5F56;
      --line: #D4E1DA;
      --line-strong: #B6C9BF;
      --radius-sm: 6px;
      --radius-md: 10px;
      --radius-lg: 14px;
    }

    *, *::before, *::after { box-sizing: border-box; }

    body {
      margin: 0;
      background: var(--surface);
      color: var(--ink);
      font-family: 'Be Vietnam Pro', 'Segoe UI', system-ui, -apple-system, sans-serif;
      font-size: 15px;
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }

    button, a {
      font-family: inherit;
    }

    button:focus-visible, a:focus-visible {
      outline: 2px solid var(--jade);
      outline-offset: 2px;
    }

    /* Top kitchen counter header */
    .topbar {
      background: var(--paper);
      border-bottom: 1px solid var(--line);
    }

    .topbar-inner {
      max-width: 1180px;
      margin: 0 auto;
      padding: 18px 24px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
    }

    .brand {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .brand h1 {
      margin: 0;
      font-size: 24px;
      font-weight: 700;
      letter-spacing: -0.02em;
      line-height: 1.2;
      color: var(--ink);
    }

    .brand-meta {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      font-size: 13px;
      color: var(--ink-muted);
      font-variant-numeric: tabular-nums;
    }

    .brand-meta span {
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }

    .toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    .nav-pill {
      display: inline-flex;
      align-items: center;
      padding: 7px 12px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--line-strong);
      background: var(--paper);
      color: var(--ink);
      font-size: 13px;
      font-weight: 500;
      text-decoration: none;
      transition: background 140ms ease, border-color 140ms ease;
    }

    .nav-pill:hover {
      background: var(--jade-soft);
      border-color: var(--jade);
      color: var(--jade-deep);
    }

    .nav-pill.is-active {
      background: var(--jade);
      border-color: var(--jade);
      color: #FFFFFF;
    }

    /* Main two-column workspace */
    .shell {
      max-width: 1180px;
      margin: 0 auto;
      padding: 24px 24px 48px;
      display: grid;
      grid-template-columns: minmax(0, 1fr) 340px;
      gap: 24px;
      align-items: start;
    }

    .main-col {
      display: flex;
      flex-direction: column;
      gap: 18px;
      min-width: 0;
    }

    /* Constraints strip */
    .rules-panel {
      position: relative;
      background: var(--paper);
      border: 1px solid var(--line);
      border-radius: var(--radius-md);
      padding: 16px 20px 16px 24px;
      overflow: hidden;
    }

    .rules-panel::before {
      content: '';
      position: absolute;
      left: 0;
      top: 0;
      bottom: 0;
      width: 4px;
      background: var(--jade);
    }

    .rules-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 10px;
    }

    .rules-head h2 {
      margin: 0;
      font-size: 16px;
      font-weight: 700;
      color: var(--ink);
    }

    .rules-progress {
      font-size: 13px;
      font-weight: 600;
      color: var(--ink-muted);
      font-variant-numeric: tabular-nums;
    }

    .rules-list {
      list-style: none;
      margin: 0;
      padding: 0;
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px 16px;
    }

    .rule-item {
      display: flex;
      align-items: flex-start;
      gap: 9px;
      font-size: 14px;
      color: var(--ink);
      padding: 6px 8px;
      border-radius: var(--radius-sm);
      transition: background 160ms ease, color 160ms ease;
    }

    .rule-item.is-met {
      background: var(--jade-soft);
      color: var(--jade-deep);
    }

    .rule-item.is-bad {
      background: var(--lacquer-soft);
      color: var(--lacquer);
    }

    .rule-check {
      flex: 0 0 18px;
      height: 18px;
      margin-top: 2px;
      border-radius: 50%;
      border: 1.5px solid var(--line-strong);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 11px;
      font-weight: 700;
      background: var(--paper);
    }

    .rule-item.is-met .rule-check {
      background: var(--jade);
      border-color: var(--jade);
      color: #FFFFFF;
    }

    .rule-item.is-met .rule-check::after {
      content: '✓';
    }

    .rule-item.is-bad .rule-check {
      background: var(--lacquer);
      border-color: var(--lacquer);
      color: #FFFFFF;
    }

    .rule-item.is-bad .rule-check::after {
      content: '!';
    }

    /* Filter bar */
    .filter-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }

    .filter-tabs {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }

    .filter-tab {
      padding: 6px 12px;
      border-radius: 999px;
      border: 1px solid var(--line);
      background: var(--paper);
      color: var(--ink-muted);
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      transition: background 140ms ease, color 140ms ease, border-color 140ms ease;
    }

    .filter-tab:hover {
      border-color: var(--jade);
      color: var(--jade);
    }

    .filter-tab.is-active {
      background: var(--jade);
      border-color: var(--jade);
      color: #FFFFFF;
    }

    .catalog-note {
      font-size: 13px;
      color: var(--ink-muted);
      font-variant-numeric: tabular-nums;
    }

    /* Menu table */
    .table-wrap {
      background: var(--paper);
      border: 1px solid var(--line);
      border-radius: var(--radius-md);
      overflow-x: auto;
    }

    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 14px;
    }

    thead th {
      background: #EFF5F1;
      color: var(--ink-muted);
      font-size: 12px;
      font-weight: 600;
      text-align: left;
      padding: 10px 9px;
      border-bottom: 1px solid var(--line);
      white-space: nowrap;
    }

    thead th.col-price, tbody td.col-price {
      text-align: right;
      white-space: nowrap;
    }

    thead th.col-act, tbody td.col-act {
      text-align: right;
      white-space: nowrap;
      width: 116px;
    }

    tbody td.col-id, tbody td.col-cat, tbody td.col-diet, tbody td.col-stock {
      white-space: nowrap;
    }

    tbody td.col-name {
      min-width: 140px;
    }

    tbody tr.menu-row {
      border-bottom: 1px solid #E9F0EC;
      transition: background 120ms ease;
    }

    tbody tr.menu-row:last-child {
      border-bottom: 0;
    }

    tbody tr.menu-row:hover:not(.is-oos) {
      background: #F9FCFA;
    }

    tbody tr.menu-row[data-selected="true"] {
      background: var(--jade-soft);
    }

    tbody tr.menu-row.is-oos {
      background: #FAFAFA;
      color: #829189;
    }

    tbody tr.menu-row.is-hidden {
      display: none;
    }

    td {
      padding: 10px 9px;
      vertical-align: middle;
    }

    .dish-code {
      display: inline-block;
      padding: 2px 7px;
      border-radius: 5px;
      background: #EDF3F0;
      color: var(--ink);
      font-size: 12px;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
    }

    tr[data-selected="true"] .dish-code {
      background: var(--jade);
      color: #FFFFFF;
    }

    .dish-title {
      font-weight: 600;
      color: var(--ink);
    }

    tr.is-oos .dish-title {
      text-decoration: line-through;
      color: #829189;
    }

    .dish-sub {
      display: none;
      font-size: 12px;
      color: var(--ink-muted);
    }

    .tag {
      display: inline-flex;
      align-items: center;
      padding: 3px 9px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 500;
      white-space: nowrap;
    }

    .cat-main { background: #EEF2F7; color: #27405E; }
    .cat-side { background: #F4EFE7; color: #6B4B1F; }
    .cat-drink { background: #E9F4F7; color: #195668; }
    .cat-fruit { background: #F7EDF2; color: #753052; }

    .tag-veg { background: #E3F3EA; color: #14533C; font-weight: 600; }
    .tag-meat { background: #F2F4F3; color: #4E5F56; }

    .stock-dot {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 13px;
      white-space: nowrap;
    }

    .stock-dot::before {
      content: '';
      width: 7px;
      height: 7px;
      border-radius: 50%;
    }

    .stock-in { color: var(--jade); }
    .stock-in::before { background: var(--jade); }
    .stock-out { color: var(--lacquer); font-weight: 500; }
    .stock-out::before { background: var(--lacquer); }

    .price-val {
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      color: var(--ink);
    }

    tr.is-oos .price-val { color: #829189; }

    .price-unit {
      font-size: 12px;
      color: var(--ink-muted);
    }

    .item-btn {
      padding: 7px 13px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--jade);
      background: var(--paper);
      color: var(--jade);
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      transition: background 140ms ease, color 140ms ease, transform 100ms ease;
    }

    .item-btn:hover:not(:disabled) {
      background: var(--jade-soft);
    }

    .item-btn:active:not(:disabled) {
      transform: scale(0.97);
    }

    .item-btn[data-selected="true"] {
      background: var(--jade);
      border-color: var(--jade);
      color: #FFFFFF;
    }

    .item-btn[data-selected="true"]:hover:not(:disabled) {
      background: var(--jade-deep);
      border-color: var(--jade-deep);
      color: #FFFFFF;
    }

    .item-btn:disabled {
      border-color: #D5DDD8;
      background: #F1F4F2;
      color: #8B9A92;
      cursor: not-allowed;
    }

    /* Signature element: Sticky Order Ticket */
    .ticket {
      position: sticky;
      top: 20px;
      background: var(--paper);
      border: 1px solid var(--line-strong);
      border-radius: var(--radius-lg);
      overflow: hidden;
      box-shadow: 0 12px 28px -18px rgba(20, 83, 60, 0.25);
    }

    .ticket-head {
      background: var(--jade);
      color: #FFFFFF;
      padding: 16px 20px;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }

    .ticket-head h2 {
      margin: 0;
      font-size: 17px;
      font-weight: 700;
      letter-spacing: -0.01em;
    }

    .ticket-badge {
      background: rgba(255, 255, 255, 0.16);
      padding: 3px 10px;
      border-radius: 999px;
      font-size: 13px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }

    .ticket-body {
      padding: 18px 20px 20px;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }

    /* Live budget gauge */
    .budget-box {
      display: flex;
      flex-direction: column;
      gap: 7px;
    }

    .budget-row {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      font-size: 13px;
      color: var(--ink-muted);
      font-variant-numeric: tabular-nums;
    }

    .budget-row strong {
      font-size: 18px;
      color: var(--ink);
      font-weight: 700;
    }

    .budget-row strong.is-over {
      color: var(--lacquer);
    }

    .budget-track {
      height: 8px;
      border-radius: 999px;
      background: #E6EEEA;
      overflow: hidden;
    }

    .budget-fill {
      height: 100%;
      width: 0%;
      background: var(--jade);
      border-radius: 999px;
      transition: width 200ms ease, background 200ms ease;
    }

    .budget-fill.is-warn { background: var(--turmeric); }
    .budget-fill.is-over { background: var(--lacquer); }

    .budget-hint {
      font-size: 12px;
      color: var(--ink-muted);
      font-variant-numeric: tabular-nums;
    }

    .budget-hint.is-over {
      color: var(--lacquer);
      font-weight: 600;
    }

    /* Selected items list inside ticket */
    .ticket-items {
      border-top: 1px dashed var(--line-strong);
      border-bottom: 1px dashed var(--line-strong);
      padding: 12px 0;
      min-height: 92px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .ticket-empty {
      color: var(--ink-muted);
      font-size: 13px;
      text-align: center;
      padding: 18px 8px;
    }

    .ticket-line {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 13px;
    }

    .ticket-line-left {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }

    .ticket-line-name {
      font-weight: 500;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .ticket-line-price {
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }

    /* Raw machine-readable state strip */
    .state-strip {
      background: #F4F8F6;
      border-radius: var(--radius-sm);
      padding: 10px 12px;
      font-size: 12px;
      color: var(--ink-muted);
      display: flex;
      flex-direction: column;
      gap: 4px;
      font-variant-numeric: tabular-nums;
    }

    .state-strip .raw-val {
      color: var(--ink);
      font-weight: 600;
      word-break: break-all;
    }

    .ticket-actions {
      display: flex;
      gap: 8px;
    }

    #submit-order {
      flex: 1;
      padding: 11px 16px;
      border-radius: var(--radius-sm);
      border: 0;
      background: var(--jade);
      color: #FFFFFF;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      transition: background 140ms ease, transform 100ms ease;
    }

    #submit-order:hover {
      background: var(--jade-deep);
    }

    #submit-order:active {
      transform: scale(0.98);
    }

    .clear-btn {
      padding: 11px 12px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--line-strong);
      background: var(--paper);
      color: var(--ink-muted);
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
    }

    .clear-btn:hover {
      border-color: var(--lacquer);
      color: var(--lacquer);
    }

    #order-status {
      padding: 10px 12px;
      border-radius: var(--radius-sm);
      background: #F1F5F3;
      color: var(--ink-muted);
      font-size: 13px;
      font-weight: 600;
      text-align: center;
    }

    #order-status[data-submitted="true"] {
      background: var(--jade-soft);
      color: var(--jade-deep);
      border: 1px solid #A8D4BE;
    }

    @media (max-width: 920px) {
      .shell {
        grid-template-columns: 1fr;
      }
      .ticket {
        position: static;
      }
      .rules-list {
        grid-template-columns: 1fr;
      }
    }

    @media (max-width: 640px) {
      .topbar-inner, .shell {
        padding-left: 14px;
        padding-right: 14px;
      }
      .col-cat, .col-stock {
        display: none;
      }
      .dish-sub {
        display: block;
      }
    }

    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after {
        transition-duration: 0.01ms !important;
      }
    }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <div class="brand">
        <h1>Quầy đặt món có ràng buộc, đề <span id="task-seed">${task.seed}</span></h1>
        <div class="brand-meta">
          <span>Phiên: <strong id="run-id">${escapeHtml(runId)}</strong></span>
          <span>Mức độ: <strong>${escapeHtml(task.difficulty)}</strong></span>
          <span>Trạng thái DOM: <strong>${shuffleDom ? 'Đã đảo thứ tự' : 'Mặc định'}</strong></span>
        </div>
      </div>
      <nav class="toolbar" aria-label="Điều hướng đề thử nghiệm">
        <a class="nav-pill" href="/task/${prevSeed}?difficulty=${escapeHtml(task.difficulty)}">Đề trước</a>
        <a class="nav-pill" href="/task/${nextSeed}?difficulty=${escapeHtml(task.difficulty)}">Đề kế tiếp</a>
        <a class="nav-pill${task.difficulty === 'hard' ? ' is-active' : ''}" href="/task/${task.seed}?difficulty=${altDiff}">Chế độ ${altDiff === 'hard' ? 'khó' : 'chuẩn'}</a>
        <a class="nav-pill${shuffleDom ? ' is-active' : ''}" href="/task/${task.seed}?difficulty=${escapeHtml(task.difficulty)}&shuffle_dom=${toggleShuffle}">Đảo thứ tự món</a>
      </nav>
    </div>
  </header>

  <main class="shell">
    <section class="main-col" aria-label="Thực đơn và ràng buộc">
      <div class="rules-panel" id="task-constraints">
        <div class="rules-head">
          <h2>Yêu cầu đơn hàng</h2>
          <span class="rules-progress" id="rules-progress">Đạt 0 điều kiện</span>
        </div>
        <ul class="rules-list">
          <li class="rule-item" data-rule="count"><span class="rule-check" aria-hidden="true"></span><span>Chọn đúng <strong>${c.exact_count}</strong> món khác nhau còn hàng.</span></li>
          <li class="rule-item" data-rule="cats"><span class="rule-check" aria-hidden="true"></span><span>Có ít nhất 1 món mỗi nhóm: <strong>${escapeHtml(reqCatLabels.join(', '))}</strong>.</span></li>
          <li class="rule-item" data-rule="veg"><span class="rule-check" aria-hidden="true"></span><span>Có ít nhất <strong>${c.min_vegetarian}</strong> món chay.</span></li>
          <li class="rule-item" data-rule="budget"><span class="rule-check" aria-hidden="true"></span><span>Tổng tiền tối đa <strong>${c.max_budget}</strong> VND (${formatVndPretty(c.max_budget)} đ).</span></li>
          ${maxPerCatHtml}
        </ul>
      </div>

      <div class="filter-bar">
        <div class="filter-tabs" role="tablist" aria-label="Lọc theo nhóm món">
          <button type="button" class="filter-tab is-active" data-filter="all">Tất cả (${displayCatalog.length})</button>
          <button type="button" class="filter-tab" data-filter="main">Món chính</button>
          <button type="button" class="filter-tab" data-filter="side">Món phụ</button>
          <button type="button" class="filter-tab" data-filter="drink">Đồ uống</button>
          <button type="button" class="filter-tab" data-filter="fruit">Tráng miệng</button>
        </div>
        <div class="catalog-note">
          Còn hàng: ${displayCatalog.filter((i) => i.in_stock).length}/${displayCatalog.length} món
        </div>
      </div>

      <div class="table-wrap">
        <table id="catalog-table">
          <thead>
            <tr>
              <th>Mã</th>
              <th>Tên món</th>
              <th class="col-cat">Nhóm</th>
              <th>Chay/Mặn</th>
              <th class="col-stock">Kho</th>
              <th class="col-price">Giá</th>
              <th class="col-act">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            ${rows}
          </tbody>
        </table>
      </div>
    </section>

    <aside class="ticket" id="cart-panel" aria-label="Phiếu đặt món">
      <div class="ticket-head">
        <h2>Phiếu đặt món</h2>
        <span class="ticket-badge"><span id="cart-count">0</span>/${c.exact_count} món</span>
      </div>
      <div class="ticket-body">
        <div class="budget-box">
          <div class="budget-row">
            <span>Tổng tạm tính</span>
            <strong id="pretty-total">0 đ</strong>
          </div>
          <div class="budget-track" aria-hidden="true">
            <div class="budget-fill" id="budget-fill"></div>
          </div>
          <div class="budget-hint" id="budget-hint">Ngân sách cho phép: ${formatVndPretty(c.max_budget)} đ</div>
        </div>

        <div class="ticket-items" id="ticket-items">
          <div class="ticket-empty">Chưa chọn món nào. Chọn ${c.exact_count} món từ thực đơn bên trái để tạo đơn.</div>
        </div>

        <div class="state-strip">
          <div>Danh sách mã: <span id="cart-items" class="raw-val">[]</span></div>
          <div>Tổng tiền UI (nguyên): <span id="cart-total" class="raw-val">0</span> VND</div>
        </div>

        <div class="ticket-actions">
          <button type="button" id="submit-order">Gửi đơn hàng</button>
          <button type="button" class="clear-btn" id="clear-cart">Làm trống</button>
        </div>

        <div id="order-status" data-submitted="false">Chưa gửi đơn</div>
      </div>
    </aside>
  </main>

  <script>
    const SEED = ${task.seed};
    const RUN_ID = ${JSON.stringify(runId)};
    const DIFFICULTY = ${JSON.stringify(task.difficulty)};
    const CONSTRAINTS = ${JSON.stringify(c)};
    const CATALOG = ${catalogJson};
    const catalogById = Object.fromEntries(CATALOG.map((item) => [item.id, item]));

    const selected = [];
    const priceById = {};
    const clientEvents = [];

    document.querySelectorAll('.item-btn').forEach((btn) => {
      const id = btn.dataset.addId;
      priceById[id] = Number(btn.dataset.price);
      btn.addEventListener('click', () => {
        const idx = selected.indexOf(id);
        const row = btn.closest('tr');
        if (idx >= 0) {
          selected.splice(idx, 1);
          btn.dataset.selected = 'false';
          btn.textContent = 'Thêm vào giỏ';
          if (row) row.dataset.selected = 'false';
          clientEvents.push({ type: 'remove', item_id: id, cart_after: [...selected] });
        } else {
          selected.push(id);
          btn.dataset.selected = 'true';
          btn.textContent = 'Đã chọn';
          if (row) row.dataset.selected = 'true';
          clientEvents.push({ type: 'add', item_id: id, cart_after: [...selected] });
        }
        renderCart();
      });
    });

    document.querySelectorAll('.filter-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        const filter = tab.dataset.filter;
        document.querySelectorAll('.filter-tab').forEach((t) => t.classList.toggle('is-active', t === tab));
        document.querySelectorAll('tr.menu-row').forEach((row) => {
          const visible = filter === 'all' || row.dataset.category === filter;
          row.classList.toggle('is-hidden', !visible);
        });
      });
    });

    document.getElementById('clear-cart').addEventListener('click', () => {
      while (selected.length > 0) {
        const id = selected.pop();
        const btn = document.querySelector('.item-btn[data-add-id="' + id + '"]');
        if (btn) {
          btn.dataset.selected = 'false';
          btn.textContent = 'Thêm vào giỏ';
          const row = btn.closest('tr');
          if (row) row.dataset.selected = 'false';
        }
        clientEvents.push({ type: 'remove', item_id: id, cart_after: [...selected] });
      }
      renderCart();
    });

    function setRuleState(ruleKey, state) {
      const el = document.querySelector('.rule-item[data-rule="' + ruleKey + '"]');
      if (!el) return;
      el.classList.toggle('is-met', state === 'met');
      el.classList.toggle('is-bad', state === 'bad');
    }

    function renderCart() {
      const total = selected.reduce((acc, id) => acc + (priceById[id] || 0), 0);
      document.getElementById('cart-count').textContent = String(selected.length);
      document.getElementById('cart-items').textContent = JSON.stringify(selected);
      document.getElementById('cart-total').textContent = String(total);

      const prettyTotalEl = document.getElementById('pretty-total');
      prettyTotalEl.textContent = total.toLocaleString('vi-VN') + ' đ';
      const over = total > CONSTRAINTS.max_budget;
      prettyTotalEl.classList.toggle('is-over', over);

      const fill = document.getElementById('budget-fill');
      const pct = CONSTRAINTS.max_budget > 0 ? Math.min(100, Math.round((total / CONSTRAINTS.max_budget) * 100)) : 100;
      fill.style.width = pct + '%';
      fill.classList.toggle('is-over', over);
      fill.classList.toggle('is-warn', !over && pct >= 85);

      const hint = document.getElementById('budget-hint');
      if (over) {
        hint.textContent = 'Vượt ngân sách ' + (total - CONSTRAINTS.max_budget).toLocaleString('vi-VN') + ' đ';
        hint.classList.add('is-over');
      } else {
        hint.textContent = 'Còn lại ' + (CONSTRAINTS.max_budget - total).toLocaleString('vi-VN') + ' đ trong hạn mức ' + CONSTRAINTS.max_budget.toLocaleString('vi-VN') + ' đ';
        hint.classList.remove('is-over');
      }

      const itemsBox = document.getElementById('ticket-items');
      if (selected.length === 0) {
        itemsBox.innerHTML = '<div class="ticket-empty">Chưa chọn món nào. Chọn ' + CONSTRAINTS.exact_count + ' món từ thực đơn bên trái để tạo đơn.</div>';
      } else {
        itemsBox.innerHTML = selected
          .map((id) => {
            const item = catalogById[id];
            const name = item ? item.name : id;
            const price = item ? item.price.toLocaleString('vi-VN') + ' đ' : '0 đ';
            return '<div class="ticket-line"><div class="ticket-line-left"><span class="dish-code">' + id + '</span><span class="ticket-line-name">' + name + '</span></div><span class="ticket-line-price">' + price + '</span></div>';
          })
          .join('');
      }

      // Live visual constraint checklist (for human inspection; server verifier still recomputes independently).
      const items = selected.map((id) => catalogById[id]).filter(Boolean);
      const cats = new Map();
      let vegCount = 0;
      for (const it of items) {
        cats.set(it.category, (cats.get(it.category) || 0) + 1);
        if (it.is_vegetarian) vegCount += 1;
      }

      const countMet = selected.length === CONSTRAINTS.exact_count;
      const countBad = selected.length > CONSTRAINTS.exact_count;
      const catsMet = CONSTRAINTS.required_categories.every((c) => (cats.get(c) || 0) >= 1);
      const vegMet = vegCount >= CONSTRAINTS.min_vegetarian;
      const budgetMet = selected.length > 0 && !over;
      const maxPerCatMet =
        CONSTRAINTS.max_per_category == null ||
        [...cats.values()].every((n) => n <= CONSTRAINTS.max_per_category);

      setRuleState('count', countMet ? 'met' : countBad ? 'bad' : 'idle');
      setRuleState('cats', catsMet ? 'met' : 'idle');
      setRuleState('veg', vegMet ? 'met' : 'idle');
      setRuleState('budget', over ? 'bad' : budgetMet ? 'met' : 'idle');
      if (CONSTRAINTS.max_per_category != null) {
        setRuleState('max-per-cat', maxPerCatMet ? (selected.length > 0 ? 'met' : 'idle') : 'bad');
      }

      const totalRules = CONSTRAINTS.max_per_category != null ? 5 : 4;
      const metCount =
        (countMet ? 1 : 0) +
        (catsMet ? 1 : 0) +
        (vegMet ? 1 : 0) +
        (budgetMet ? 1 : 0) +
        (CONSTRAINTS.max_per_category != null && maxPerCatMet && selected.length > 0 ? 1 : 0);
      document.getElementById('rules-progress').textContent = 'Đạt ' + metCount + '/' + totalRules + ' điều kiện';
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

    renderCart();
  </script>
</body>
</html>`;
}

export async function startAppServer({ port = 0 } = {}) {
  const submissions = new Map();

  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');

    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(302, { location: '/task/0' });
      res.end();
      return;
    }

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

  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    getSubmission: (runId) => submissions.get(runId) || null,
    clearSubmission: (runId) => submissions.delete(runId),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
