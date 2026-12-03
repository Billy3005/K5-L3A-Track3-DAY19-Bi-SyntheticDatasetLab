# Team

LAB 19 · Dataset từ environment của bạn. Nhóm 1–3 người · 105 phút trong buổi · nộp 12:45–13:00.

Hai phần: **environment** (task + verifier) và **dataset** (sinh → chấm → lọc). Nộp ba thứ: code, dataset, README một trang. Cách chấm: [RUBRIC.md](RUBRIC.md).

## Thông tin nhóm

- Tên nhóm (`TenNhom`, không dấu, không khoảng trắng): `Bi`
- Lớp: `L3A`
- Nơi nộp (repo, notebook hoặc thư mục; hình thức tự do, miễn người khác mở ra và hiểu được): `https://github.com/Billy3005/K5-L3A-Track3-DAY19-Bi-SyntheticDatasetLab`
- Task nhóm chọn: Constrained Cart Web Environment — chọn giỏ hàng có ràng buộc trên web local, thực thi thật bằng Playwright, sinh rollout bằng Ollama local (`qwen2.5:3b`), chấm bằng verifier deterministic đầu-cuối (`cart-verifier-v2`).

## Thành viên

Họ tên đầy đủ và MSSV của mọi thành viên. Nhóm một người chỉ điền dòng 1; nhóm hai người để trống dòng 3.

Vai do nhóm tự chia theo hai phần của lab:

- **Environment:** task, `reset` / action / `step`, chỗ model làm việc.
- **Verifier:** code trả PASS hoặc FAIL kèm lý do, và một ca đã thử lừa verifier (kết quả, và cách vá nếu lách được).
- **Dataset và README:** số lượt sinh, số giữ, vài mẫu bị loại kèm lý do, giới hạn còn thiếu.

| STT | Họ và tên | MSSV | Vai |
| --: | --------- | ---- | --- |
|   1 | Nguyễn Gia Bảo | 2A202603647 | Environment, Verifier, Dataset và README (nhóm 1 người) |
|   2 |           |      |     |
|   3 |           |      |     |

## Cá nhân

Mỗi thành viên tự viết một mục bên dưới (chép mẫu, đổi tiêu đề thành họ tên không dấu và MSSV, ví dụ `## NguyenVanAn-20241234`).

## NguyenGiaBao-2A202603647

### Phần việc phụ trách

Phụ trách toàn bộ Phần 1 (Environment & Verifier) và Phần 2 (sinh, chấm, lọc Dataset & README) do nhóm làm 1 người:
- Phần 1 (Environment & Verifier): `src/prng.js`, `src/tasks.js`, `src/webapp.js`, `src/serve_ui.js`, `src/runner.js`, `src/verifier.js`, `src/redteam_audit.js`, `tests/verifier.test.js`.
- Phần 2 (Pipeline, Dataset & README): `src/ollama.js`, `src/pipeline.js`, `data/*`, `README.md`, `package.json`.

### Đóng góp cụ thể

- **Task & Environment:** Dựng trang web giỏ hàng local sinh deterministically theo `reset(seed, { difficulty: "standard" })`: 10 món ăn giả (giá nguyên VND, 4 nhóm `main`/`side`/`drink`/`fruit`, cờ `is_vegetarian`, 2 món `in_stock=false` bị `disabled` trên UI). Model nhận đề + danh mục qua 1 lượt gọi và phải trả đúng 1 mảng JSON gồm **3 mã món khác nhau còn hàng**, có ít nhất 1 `main` và 1 `drink`, tối thiểu **2 món chay**, tổng tiền `<= max_budget`. Runner Playwright mở trang `/task/:seed`, click từng món (dừng nếu mã lạ hoặc nút `disabled`), bấm gửi `POST /api/submit` về server local và ghi `execution_trace` + `submitted_payload`. `referenceSolution(task)` chứng minh determinism & có nghiệm trên seed `0–49` (`standard` & `hard`), và chạy E2E thật qua Playwright trên seed `0–4` (kèm test đảo thứ tự DOM ở seed `0`).
- **Verifier (`cart-verifier-v2`) & Tự thử lừa:** Verifier chạy offline từ raw log, không tin DOM, tách 3 trạng thái `PASS` / `FAIL` (+ mã lý do) / `ERROR` (lỗi công cụ/hạ tầng tách khỏi mẫu số model). Bộ kiểm thử 15 ca (`npm run redteam`, **15/15 đúng kỳ vọng**) gồm: 2 lượt Playwright riêng tại sát ngân sách `72,000 VND` (`PASS`) và vượt 1 VND ở `71,999 VND` (`FAIL: OVER_BUDGET`); giả mạo DOM sửa `#cart-total=1000` và `#order-status="Đặt hàng thành công"` trên giỏ `132,000 > 86,000` (`FAIL`); mã bịa `"FAKE99"`, mã lặp, món hết hàng (`disabled`), nhiều mảng JSON, output rỗng, timeout Playwright (`ERROR: RUNNER_ERROR`); và baseline giỏ cố định qua 20 seed (`4/20 PASS`, 20/20 khớp solver). Trong review độc lập, phát hiện `cart-verifier-v1` để lọt fixture sai/thiếu `run_id`, thiếu `difficulty`, `seed: null` ép kiểu về `0`, và chấp nhận Markdown code fence trái hợp đồng prompt → đã vá lên **`cart-verifier-v2`** (cùng kiểm tra HTTP 400 ở `/api/submit`), thêm test hồi quy (`npm test`: **8/8 tests pass**) và tái chấm batch gốc khớp **180/180**.
- **Dataset (Ollama local `qwen2.5:3b`, 2026-12-03, miễn phí):** Sau Pilot v1 (cấu hình cũ 12 món chọn 4: `0/12 PASS`, `12/12 OVER_BUDGET`) và hiệu chỉnh sang `standard` (10 món chọn 3, Pilot v2 trên seed 100–103: `2/12 PASS`, `2/4` task mixed), batch cuối chạy **30 task × 6 lượt = 180 lượt** (seed `0–29`, `temp=1.05`, `top_p=0.95`): giữ **66 `PASS` (36.67%)**, **21 giỏ `PASS` duy nhất** sau dedupe `(seed, sorted_item_ids)`, **8 cặp DPO** (từ 8/30 task vừa có PASS vừa có FAIL), loại **114 `FAIL` (63.33%)** (`OVER_BUDGET: 84`, `MISSING_REQUIRED_CATEGORY: 66`, `INSUFFICIENT_VEGETARIAN: 9`, `OUT_OF_STOCK_ITEM: 7`; một lượt có thể vi phạm nhiều ràng buộc), **0 `ERROR`**. Đối chiếu kiểm chéo 15 mẫu phân tầng (7 `PASS`, 8 `FAIL`) khớp 15/15 với verifier.
- **AI coding assistant:** Có sử dụng AI coding assistant (**Antigravity** hỗ trợ viết code và chạy thực nghiệm; **Codex** phản biện kiến trúc và review/chấm độc lập). Đã khai báo đầy đủ tại đây và trong `README.md`.

### Bằng chứng

- **Các file chính trong repo:** `src/tasks.js`, `src/webapp.js`, `src/runner.js`, `src/verifier.js`, `src/ollama.js`, `src/pipeline.js`, `src/redteam_audit.js`, `tests/verifier.test.js`, `data/batch_raw.jsonl` (log gốc bất biến), `data/batch_reverified.jsonl`, `data/summary.json`, `data/dataset_pass.jsonl` (66), `data/dataset_pass_deduped.jsonl` (21), `data/dataset_fail.jsonl` (114 kèm lý do), `data/dataset_dpo_pairs.jsonl` (8 cặp có `chosen_run_id`/`rejected_run_id`), `data/redteam_results.json` (15/15 ca), `data/pilot_v1_summary.json`, `data/pilot_summary.json`, `README.md`.
- **Lệnh kiểm chứng & tính lại offline (không cần Ollama):**
  - `npm test` → 8/8 tests pass (determinism 0–49, Playwright E2E, red-team, HTTP 400 guard, reverify guard).
  - `npm run redteam` → xuất lại `data/redteam_results.json` (15/15 ca đúng kỳ vọng).
  - `npm run reverify` → chấm lại `data/batch_raw.jsonl` sang `data/batch_reverified.jsonl` khớp **180/180** dưới `cart-verifier-v2` (không ghi đè file gốc).
  - `npm run report` → in lại thống kê từ bản v2 (`180` lượt, `66` PASS, `21` dedupe, `114` FAIL, `0` ERROR).
  - `npm run ui` → mở giao diện web giỏ hàng local tại `http://127.0.0.1:3019/task/0` (chuyển đề, đổi mức độ `standard`/`hard`, đảo DOM và theo dõi ràng buộc trực tiếp; verifier vẫn tính độc lập từ danh mục gốc).
- **Phần chưa chạy / giới hạn (đồng bộ với `README.md`):** Chưa làm vòng lặp multi-turn tự sửa sau khi gặp nút `disabled`; chỉ chấm kết quả & tính toàn vẹn thao tác (không chấm CoT trung gian); chế độ `standard` chưa giới hạn `max_per_category` nên có lối tắt chọn `1 main + 2 drink` đều chay (chế độ `hard` đã có `max_per_category: 1`); 15/30 task vẫn toàn `FAIL` ở `k=6` dù 100% có lời giải tham chiếu; `data/pilot_v1_raw.jsonl` là log lịch sử tiền hiệu chỉnh bị `reverify` cố ý từ chối bằng `TASK_SPEC_MISMATCH`.
