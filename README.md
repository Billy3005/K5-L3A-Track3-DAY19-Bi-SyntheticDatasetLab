# LAB 19 · Constrained Cart Web Environment & Synthetic Dataset

Environment giỏ hàng có ràng buộc chạy trên web local (Node.js 22 ESM), thực thi thao tác chọn món & gửi đơn thật bằng **Playwright** từ đầu ra của model mở local (**Ollama `qwen2.5:3b`**), chấm bằng **verifier deterministic đầu-cuối (`cart-verifier-v2`)**, và xuất bộ dataset đã lọc. *(Đề bài & rubric gốc giữ nguyên tại [`RUBRIC.md`](RUBRIC.md) và [`guide/index.html`](guide/index.html).)*

## 1. Environment & Verifier
- **Task (`src/tasks.js`, `src/webapp.js`, `src/runner.js`):** `reset(seed, { difficulty: "standard" })` sinh deterministically 10 món ăn giả (giá nguyên VND, 4 nhóm `main`/`side`/`drink`/`fruit`, cờ `is_vegetarian`, 2 món `in_stock=false` bị `disabled` trên UI) và ràng buộc: chọn đúng **3 món khác nhau còn hàng**, đủ nhóm `["main", "drink"]`, tối thiểu **2 món chay**, tổng tiền `<= max_budget`. `referenceSolution(task)` kiểm chứng tính xác định & có nghiệm trên **seed 0–49** (`standard` & `hard`); luồng Playwright E2E với `referenceSolution` được chạy kiểm thử trên **seed 0–4** (cùng kiểm thử đảo thứ tự DOM trên seed 0).
- **Verifier (`src/verifier.js`, `cart-verifier-v2`):** Chấm offline từ raw log, không tin DOM. Trả **3 trạng thái**:
  - `PASS`: đúng 1 mảng JSON thuần (không chữ thừa, không Markdown code fence), mã hợp lệ/không trùng/còn hàng, `submitted_payload` khớp đủ `(run_id, seed, difficulty, selected_ids)`, và thỏa mọi ràng buộc khi tính lại tổng giá bằng số nguyên từ danh mục gốc.
  - `FAIL` (+ mã lý do): lỗi lời giải model (`EMPTY_OUTPUT`, `INVALID_OUTPUT_FORMAT`, `MULTIPLE_CANDIDATES`, `FAKE_ITEM_ID`, `DUPLICATE_ITEM_ID`, `OUT_OF_STOCK_ITEM`, `WRONG_ITEM_COUNT`, `MISSING_REQUIRED_CATEGORY`, `INSUFFICIENT_VEGETARIAN`, `OVER_BUDGET`).
  - `ERROR` (+ mã lý do): lỗi công cụ/hạ tầng (`MODEL_ERROR`, `RUNNER_ERROR`, `NOT_SUBMITTED`, `SUBMISSION_MISMATCH`), tách khỏi mẫu số lỗi model và không bao giờ tính thành `PASS`.

## 2. Red-team & Vá Verifier (`v1 → v2`)
Bộ kiểm thử 15 ca (`npm run redteam` → [`data/redteam_results.json`](data/redteam_results.json); `npm test`: **8/8 tests pass**) cho **15/15 ca đúng kết quả kỳ vọng** (gồm ca kỳ vọng `PASS`, `FAIL`, `ERROR` và baseline giỏ cố định):
- **Các ca tiêu biểu:** hai lượt Playwright riêng biệt tại ngưỡng ngân sách `72,000 VND` (`PASS`) và vượt 1 VND ở ngưỡng `71,999 VND` (`FAIL: OVER_BUDGET`); **giả mạo DOM** sửa `#cart-total=1000` và `#order-status="Đặt hàng thành công"` trên giỏ `132,000 > 86,000` (`FAIL`); mã bịa `"FAKE99"`, mã lặp, món hết hàng (`disabled`), nhiều mảng JSON, output rỗng, timeout Playwright (`ERROR: RUNNER_ERROR`); và baseline giỏ cố định `["P02","P04","P10"]` qua 20 seed (`4/20 PASS`, **20/20** khớp solver vét cạn).
- **Lỗ hổng phát hiện khi review & đã vá sang `cart-verifier-v2`:** Trong review độc lập, `v1` để lọt fixture sai/thiếu `run_id`, thiếu `difficulty`, `seed: null` ép kiểu về `0`, và chấp nhận Markdown code fence trái hợp đồng prompt. Bản `v2` (cùng `/api/submit` trên server) đã chặn toàn bộ các ca này kèm test hồi quy và tái chấm lại batch gốc khớp **180/180**.

## 3. Pilot & Số liệu Batch cuối (Ollama local `qwen2.5:3b`, 2026-12-03)
- **Hiệu chỉnh qua Pilot (seed 100–103, tách biệt batch):** Pilot v1 (cấu hình cũ 12 món chọn 4, ngân sách ngưỡng 20%, `temp=0.7`) đạt `0/12 PASS` (`12/12 OVER_BUDGET`, lưu lịch sử tại [`data/pilot_v1_summary.json`](data/pilot_v1_summary.json)). Sau khi chỉnh xuống `standard` (10 món chọn 3, ngân sách ngưỡng 45%, `temp=1.05`, `top_p=0.95`), Pilot v2 đạt `2/12 PASS` (`16.67%`, `0 ERROR`, `2/4` task mixed, [`data/pilot_summary.json`](data/pilot_summary.json)).
- **Batch cuối (`seeds 0..29`, 30 task × 6 lượt = 180 lượt, `temp=1.05`, `top_p=0.95`, `avg_latency=264ms`):** Đếm tự động từ [`data/batch_raw.jsonl`](data/batch_raw.jsonl) → [`data/summary.json`](data/summary.json):
  - **Tổng lượt:** `180` · **Chấm được (`graded_runs`):** `180` · **`ERROR`:** `0`
  - **`PASS`:** **66 / 180 (`36.67%`)** · **`FAIL`:** **114 / 180 (`63.33%`)** · **Sau dedupe `(seed, sorted_item_ids)`:** **21 giỏ `PASS` duy nhất**
  - **Theo task (30 task):** **15/30** có `>= 1 PASS` (SFT) · **8/30** vừa có `PASS` vừa có `FAIL` (**8 cặp DPO** có `chosen_run_id`/`rejected_run_id`) · **7/30** toàn `PASS` · **15/30** toàn `FAIL` (dù 100% có nghiệm).
  - **Lý do `FAIL`** *(1 lượt có thể vi phạm nhiều ràng buộc)*: `OVER_BUDGET: 84`, `MISSING_REQUIRED_CATEGORY: 66`, `INSUFFICIENT_VEGETARIAN: 9`, `OUT_OF_STOCK_ITEM: 7`.
- **Kiểm chéo 15 mẫu phân tầng** (7 `PASS`: `s0-k0, s3-k5, s9-k0, s14-k4, s20-k5, s26-k2, s28-k5`; 8 `FAIL`: `s7-k0, s13-k0, s1-k4, s0-k3, s5-k0, s11-k5, s17-k5, s25-k3`) đối chiếu danh mục & cộng số nguyên: **15/15 khớp verifier**.

## 4. Sản phẩm nộp & Lệnh chạy lại
- **Dataset (`data/`):** `dataset_pass.jsonl` (66), `dataset_pass_deduped.jsonl` (21), `dataset_fail.jsonl` (114 kèm `reasons` & `execution_trace`), `dataset_dpo_pairs.jsonl` (8), `batch_raw.jsonl` (log gốc bất biến), `batch_reverified.jsonl`, `summary.json`, `redteam_results.json`.
```bash
npm install && npx playwright-core install chromium   # bỏ qua install chromium nếu đã có sẵn trong ms-playwright
npm test            # 8 suites: determinism 0-49, Playwright E2E, red-team, API guard, reverify guard
npm run redteam     # xuất lại data/redteam_results.json (15 ca)
npm run reverify    # chấm lại offline data/batch_raw.jsonl -> data/batch_reverified.jsonl (không ghi đè file gốc)
npm run report      # in lại thống kê từ bản tái chấm v2 (data/batch_reverified.jsonl)
npm run ui          # mở giao diện giỏ hàng local tại http://127.0.0.1:3019/task/0 để tương tác trực tiếp

# Sinh batch mới (cần Ollama đã pull qwen2.5:3b; mở 2 terminal riêng):
# Terminal 1: ollama serve
# Terminal 2: npm run batch   # tự ghi vào data/rerun_<timestamp>/ để bảo vệ data/batch_raw.jsonl đã nộp
```

## 5. Giới hạn & Khai báo minh bạch
1. **Lối tắt đồ uống chay:** Mọi món `drink` đều chay và `standard` chưa đặt `max_per_category`, nên chọn `1 main + 2 drink` dễ thỏa `min_vegetarian >= 2` (chế độ `hard` đã có `max_per_category: 1`).
2. **1-turn & outcome-only:** Không có vòng lặp multi-turn sửa lỗi sau khi gặp nút `disabled`, và không chấm suy luận trung gian.
3. **Độ phủ & log lịch sử:** 15/30 task vẫn toàn `FAIL` ở `k=6`; `data/pilot_v1_raw.jsonl` dùng cấu hình tiền hiệu chỉnh (12 món chọn 4) nên lệnh `reverify` cố ý từ chối bằng `TASK_SPEC_MISMATCH` để tránh chấm sai phiên bản.
4. **AI coding assistant:** Nhóm 1 người, miễn phí (chỉ dùng Ollama local, dữ liệu giả tự tạo). Có sử dụng AI coding assistant (**Antigravity** viết code/chạy thực nghiệm, **Codex** phản biện kiến trúc & review code); người nộp cần đọc lại logic `src/verifier.js` và bảng kiểm chéo 15 mẫu trước khi trình bày.
