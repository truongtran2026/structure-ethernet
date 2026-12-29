---
name: header-visualizer-ui
description: "Cách xây và sửa giao diện web trực quan hoá cấu trúc khung: mảng IP/Ethernet (header) và mảng Truyền dẫn PDH/SDH/OTN (lưới byte 2 chiều, phòng thí nghiệm ghép kênh kéo thả), cùng thanh điều hướng dạng cây nhớ trạng thái. Với mảng IP: cây thu gọn/bung theo cấp (stack → nhóm → header → nhóm field → field), sơ đồ bit 32-bit kiểu RFC, thanh frame map theo byte, panel chi tiết field, bật/tắt field optional. Dùng khi tạo/sửa index.html, css/, js/app.js hoặc khi người dùng muốn đổi cách hiển thị, thêm tính năng xem. Không dùng để sửa nội dung giao thức (dùng protocol-header-spec)."
---

# Giao diện trực quan hoá header

> Mảng Truyền dẫn, thanh điều hướng nhiều mảng và lab ghép kênh: đọc `references/transport-ui.md`.

Mục tiêu sư phạm: người học **nhìn tổng thể trước, bung chi tiết sau**. Mọi quyết định giao diện phục vụ
việc trả lời 3 câu hỏi: "frame này gồm những header nào?", "mỗi header bao nhiêu byte, nằm ở đâu?",
"bit này dùng làm gì?".

## Ràng buộc kỹ thuật

- HTML/CSS/JS thuần, **không build, không CDN, không fetch** — mở `index.html` bằng nhấp đúp (`file://`).
  Vì vậy dùng `<script>` thường, không `type="module"`.
- Đọc dữ liệu từ `window.HEADERS` và `window.STACKS` đúng theo
  `.claude/skills/protocol-header-spec/references/data-schema.md`. Không hardcode tên giao thức trong `app.js`
  — thêm giao thức mới chỉ cần thêm dữ liệu.
- Cấu trúc file: `index.html`, `css/style.css`, `js/app.js` (có thể tách `js/model.js` cho phần tính toán).
- Giao diện tiếng Việt; tên field giữ tiếng Anh như dữ liệu.

## Mô hình tính toán (tách khỏi phần vẽ)

Viết hàm thuần `buildModel(stack, state)` trả về cây đã tính sẵn:
- mỗi node có `bits`, `bytes`, `offsetBit` tuyệt đối trong frame, `offsetInHeader`;
- field optional chỉ tính khi được bật (`state.enabled[headerPath][fieldId]`, mặc định từ `enable` của StackNode);
- `varBytes` dùng độ dài từ StackNode.varBytes → `default` → `min`;
- StackNode `wire: true` hiển thị nhưng không tính vào offset/kích thước frame;
- tổng: kích thước frame, tổng overhead (mọi thứ trừ payload), số header.
Phần vẽ chỉ đọc model này. Tách như vậy để QA kiểm tra số liệu bằng Node mà không cần trình duyệt
(xuất `buildModel` ra `window.EthViz` và cả `module.exports` khi chạy trong Node).

## Bố cục

1. **Sidebar**: danh sách stack nhóm theo `category`, ô tìm kiếm (lọc theo tên/summary/tên header).
2. **Đầu trang stack**: tên, summary, các con số (frame bytes, overhead bytes, %), nút điều khiển cấp:
   "Thu gọn tất cả", "Cấp header", "Cấp nhóm field", "Bung tất cả".
3. **Frame map**: thanh ngang chia đoạn theo byte của từng header (độ rộng tỉ lệ, có min-width để header
   2 byte vẫn đọc được), màu theo `layer`, nhãn `short` + số byte. Header được THÊM so với `compareTo`
   có viền/nhãn "+ thêm". Click đoạn → cuộn tới và bung header đó.
4. **Cây cấu trúc**: mỗi node một dòng: caret ▸/▾, tên (+ `label` ngữ cảnh), kích thước "N byte (M bit)",
   khoảng offset "byte a–b". Bung header → hiện:
   - **Sơ đồ bit** kiểu RFC: thước bit 0..31 phía trên, mỗi hàng 32 bit, ô field rộng theo số bit,
     field dài hơn phần còn lại của hàng thì xuống hàng tiếp (ghi "(tiếp)"); field `varBytes` vẽ một dải
     "… N byte" riêng. Ô hiện `abbr`/`name` và giá trị `set` nếu có. Khi một group bị thu gọn, các field
     con gộp thành MỘT ô mang tên group — đây là điểm cốt lõi người dùng yêu cầu.
   - Danh sách node con (group/field) có thể thu gọn tiếp.
5. **Panel chi tiết** (phải trên desktop, dưới trên mobile): khi chọn field/group/header: tên, số bit/byte,
   vị trí trong header (bit x–y), offset tuyệt đối trong frame, `desc`, bảng `values`, giá trị trong ngữ cảnh
   (`set`), điều kiện optional + công tắc bật/tắt, `standard`.

6. **Mở rộng toàn cục** (mọi route; GD14h, phản hồi "các tab khác cũng cần bung"): nút `#full-btn` (icon `maximize-2`/`minimize-2` + "Mở rộng/Thu lại", Z3) trên thanh trên (cạnh nút chủ đề)
   và phím **Shift+F** (không bắt khi đang gõ trong input/select/textarea). Bật → `body.app-full` (CSS chỉ từ 900 px; dưới 900 px nút ẩn và giữ hành vi điện thoại):
   - `.layout` bỏ `max-width` và còn một cột → vùng chính ≥ 95 % chiều ngang;
   - `#sidebar` thành ngăn kéo trái: nút ☰ "Danh mục" (`#menu-btn`, hiện khi Mở rộng) mở, Esc / bấm nền mờ / chọn một mục thì đóng;
   - `#detail` (bảng chi tiết bên phải) **không bị ẩn** vì chứa thông tin (field đang chọn, đơn vị ghép, kết quả…): thành ngăn kéo phải; nút `#detail-btn`
     "ⓘ Chi tiết" (chỉ hiện khi có nội dung) mở/đóng, Esc đóng; ở trang ip/t/lab/conn bấm vào một phần tử làm nội dung chi tiết đổi (sau ≥ 0,7 s kể từ lúc chuyển trang)
     thì tự mở ngăn kéo. #prot dùng ngăn kéo "Hướng dẫn" riêng nên `#detail-btn` ẩn ở đó;
   - nhớ trong `localStorage['fs.full.v1']` ('1'/'0'); `setFull` bắn `resize` (30 ms và 300 ms) + sự kiện `fs-full` để canvas/SVG vẽ lại theo bề rộng mới.
   View nào có `max-width` cố định cho vùng nội dung phải để `body.app-full` nới ra; không đặt nút Mở rộng thứ hai trong view.

## Khung chung Z3 (R1, 2026-12-29) — hướng A "Bàn kỹ sư" + chữ thân 14 px + mục lục trong trang

Hợp đồng đầy đủ: `_workspace/Z3_R1_contract.md`. Tóm tắt — **mục này thắng mục "Token & thành phần chung (X4)" bên dưới khi khác nhau**:
- Vỏ: thanh trên 44 px (thương hiệu · breadcrumb `#crumb` · tìm `#search` Ctrl K · Hướng dẫn · Chi tiết · Mở rộng · sáng/tối icon);
  `#sidebar` = rail 4 khu (Tra cứu / Thực hành / Công cụ / Ôn tập) + cây của khu đang xem; `#main` dùng hết bề rộng (không max-width),
  là container query `main`; `#insp` (bảng chi tiết, chứa `#detail`) gắn phải, thu bằng nút "Chi tiết"/phím I (`fs.insp.v1`), ẩn khi rỗng.
- Token: viền 1 px, không bóng (`--shadow: none`, hộp nổi `--shadow-pop`), bo 2/3/4 px, thân 14 px; `--sel` (cam) = phần tử đang chọn ở mọi khung,
  `--hl` = hover liên kết, `--accent` = tương tác.
- Lớp chung: `.page`, `.page-grid` (2 cột khi vùng nội dung ≥ 1100 px), `.panel` + `.panel-head`, `.toolbar`, `.tools`, `.seg` (aria-pressed),
  `.chip` (button/a chọn được), `.btn` / `.btn--ghost` / `.btn--primary` / `.btn--sm`, `.btn-icon`; cây dạng bảng `.tree--table` (+ `style="--lvl:n"` mỗi dòng).
- Icon: `window.FSIcon(name, {size, label, cls})` (js/icons.js, Lucide ISC, sinh bằng `_workspace/Z3_R1_build-icons.cjs`); HTML tĩnh `data-icon`.
  Nút = icon + chữ; chỉ icon khi cực phổ biến (tìm, đóng, menu, sáng/tối, thu/phóng, khôi phục) và luôn có `aria-label` + `title`. Một icon một nghĩa.
- Mục lục: view gọi `FSToc.set([{id,label}])` sau khi vẽ; hiện dưới mục đang xem ở thanh trái; nav.js `clear()` khi đổi route.
- Trang IP: đầu trang (H1 + dải số cùng hàng) → bản đồ frame (biến thể ngay trên bản đồ) → `.page-grid` [cây dạng bảng | sơ đồ bit của header đang chọn];
  vùng hẹp hơn 1100 px thì sơ đồ bit nằm trong header đang bung như cũ.
- Từng trang (R2, 2026-12-30): phần chính lên màn đầu ở 1440×900; hai cột qua container query `main`: `#sim` `.sim-duo` [sơ đồ | điều khiển + nhật ký + bộ đếm],
  `#calc` `.calc-split` [ô nhập dính | kết quả] (≥ 960 px), `#calc/cm` `.cm-duo`, `#quiz` `.quiz-duo` [câu | phiên làm bài], Đấu nối `.page-grid.cgrid`
  [mặt cắm dính | bảng chân], lab palette `clamp(240px, 21%, 330px)`. Điều khiển trùng thanh trái (chip kịch bản #sim, tab cơ chế #prot, chọn 400ZR/800ZR,
  tab #calc) mang lớp `.nav-dup` / thay bằng một `select`: chỉ hiện khi thanh trái ẩn (< 820 px hoặc Mở rộng). "Phóng to sơ đồ" dùng `zoom-in`,
  khác `maximize-2` của Mở rộng toàn cục. Icon mới thêm vào danh sách trong build-icons rồi chạy lại — không chép tay path.

## Token & thành phần chung (X4, 2026-12-27)

Mọi CSS nằm trong `css/style.css` (không thêm file CSS phụ). Token trong `:root`:
- Chữ HTML: `--fs-xs .75rem`, `--fs-sm .85rem`, `--fs-md .95rem`, `--fs-lg 1.1rem`, `--fs-h 1.3rem` (H1 màn hẹp, giá trị thẻ số),
  `--fs-xl 1.6rem` (H1). Cỡ mới phải chọn một bậc này. **Ngoại lệ giữ cỡ riêng**: ô bit/byte (`.bc`, `.bm-*`, `.tg-*`, `.ts-cell`…),
  frame map `.fm-*`, chữ trong SVG/canvas (px), bảng mã K1/K2 `.pv-ct*` — đổi cỡ dễ lệch chữ.
- Khoảng cách `--s1..--s5` = 4/8/12/16/24px; bo góc `--r-cell 4px` (ô, ô màu), `--r-ctl 8px` (nút, ô nhập, khối con),
  `--radius 10px` (card/panel), `99px` chỉ chip.
- Màu giao diện theo vai: `--bg`, `--surface`/`--surface-2`, `--border`(/`--border-strong`), `--text`, `--muted`, `--accent`/`--accent-soft`.
  Màu layer/role/kind/trạng thái là dữ liệu, không gom.
- Bóng (`--shadow`) chỉ cho khối nội dung chính (`.card`, `.detail-card`); thẻ số, khối phụ không bóng. Không `text-transform: uppercase`.

Thành phần dùng chung (đổi kiểu ở một chỗ):
- **Đầu trang** `.stack-head`: H1 `.stack-title` + một câu `.stack-summary` + dải `.stats` (flex một hàng; thẻ rộng theo nhãn + giá trị,
  `.stat-sub` một dòng cắt "…", builder phải đặt `title` = chữ đầy đủ). `.eyebrow` phân loại chỉ hiện khi thanh trái không thấy (≤ 820 px hoặc Mở rộng).
- **Chọn chế độ**: `.seg-group` + `.seg-btn` (`.sim-seg` cùng kiểu). **Chọn biến thể/kịch bản**: chip `.var-chip` (`.sim-tab` cùng kiểu), `is-on` = accent.
- **Khối giải thích**: `<details class="stack-detail">` gập mặc định; mọi `summary` dùng một kiểu chung (không đặt màu/cursor riêng).
- **Hướng dẫn "Cách dùng/Cách đọc"**: không đặt trong trang/panel; view gọi `if (window.FSHelp) FSHelp.set(key, title, html)` mỗi lần render
  (nav.js `clear()` trước khi đổi route; nút `#help-btn` "?" trên topbar, `<dialog id="help-dlg">`).
- **Panel phải khi chưa chọn gì**: một dòng gợi ý (`.detail-empty.detail-hint`) + thứ thân trang KHÔNG có (chuẩn, liên kết liên quan);
  không chép tóm tắt / thẻ số / `detail` đã có ở thân trang.
- **Thanh trái**: chỉ mở mảng + nhóm chứa mục đang xem (lựa chọn mở/gập người dùng đã lưu thắng), tự cuộn mục active vào tầm nhìn; tìm kiếm bung kết quả.

## Màu theo layer

Định nghĩa token CSS cho `phy, l2, l2_5, l3, l4, tunnel, payload, trailer`, có biến thể sáng/tối
(`prefers-color-scheme`). Màu phải giữ đủ tương phản cho chữ trong ô bit. Dùng cùng màu ở frame map,
viền node cây và ô bit để mắt nối các phần với nhau.

## Tương tác & trạng thái

- Trạng thái mở/đóng lưu theo đường dẫn node (`stackId/0/2/tci`), lưu vào `localStorage` (bọc try/catch).
- Stack đang xem đồng bộ với `location.hash` (`#mpls-l3vpn`) để chia sẻ link.
- Hover ô bit ↔ highlight dòng tương ứng trong cây và ngược lại.
- Bàn phím: ↑/↓ di chuyển, ←/→ thu/bung, Enter chọn. Phần tử có `role`/`aria-expanded` hợp lý.

## Tự kiểm trước khi báo xong

1. `node -e` nạp `data/*.js` + `js/model.js` (hoặc phần model trong app.js) bằng `vm`, gọi `buildModel`
   cho mọi stack: không lỗi, tổng byte khớp tổng `fixedBytes` + optional bật + varBytes.
2. Không có lỗi cú pháp: `node --check js/*.js`.
3. Giao diện vẫn chạy khi một stack tham chiếu header thiếu (hiện ô báo lỗi thay vì trắng trang).

## Khi được gọi lại

Đọc code hiện có, sửa đúng chỗ được yêu cầu, giữ nguyên hợp đồng dữ liệu. Nếu cần đổi schema, dừng và
báo orchestrator thay vì tự đổi.
