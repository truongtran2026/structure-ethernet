# Giao diện mảng Truyền dẫn + điều hướng nhiều mảng

Đọc cùng `SKILL.md`. Dữ liệu theo `.claude/skills/transport-frame-spec/references/transport-schema.md`.
Không hardcode tên khung/đơn vị: mọi thứ đọc từ `TFRAMES`, `TMUX`, `TLABS`.

## 1. Điều hướng (thanh bên trái dạng cây)

```
▾ IP / Ethernet                 ← mọi STACKS, nhóm theo category như cũ
   ▾ Ethernet cơ bản …
▾ Truyền dẫn                    ← TFRAMES, nhóm theo family (PDH/SDH/OTN) rồi category, sắp theo order
   ▾ SDH
      ▾ Khung STM-N  …
▾ Phòng thí nghiệm ghép kênh    ← TLABS
```
- Mảng (domain) và nhóm đều thu gọn/bung được; trạng thái mở/đóng **và mục đang xem** lưu
  `localStorage` (bọc try/catch) để lần sau mở ra đúng như cũ.
- Family/mảng chưa có dữ liệu thì ẩn (vd PDH, OTN ở GD1).
- Ô tìm kiếm lọc toàn bộ cây; khi đang lọc, tự bung các nhóm chứa kết quả (không ghi đè trạng thái đã lưu).
- Định tuyến hash: `#<stackId>` (giữ tương thích), `#t/<frameId>`, `#lab/<labId>`.
- Tách code: `js/nav.js` (cây, tìm kiếm, định tuyến, lưu trạng thái) dùng chung cho mọi mảng.

## 2. Xem khung truyền dẫn (`js/tmodel.js` thuần + `js/transport-view.js`)

- Đầu trang: tên, summary, thẻ số liệu (lưới hàng×cột, byte/khung, chu kỳ, tốc độ, % overhead =
  ô không phải `payload`/`tributary`, đa khung nếu có).
- **Lưới byte**: mỗi ô một byte, tô màu theo `kind` (token CSS riêng, sáng/tối), thước cột/hàng.
  Khung rộng (> ~300 cột): **nén cột** — các cột liên tiếp có cùng vùng ở mọi hàng gộp thành một dải
  "cột a–b (n cột)", có nút bung. STM-1 phải xem được đủ 270 cột (cuộn ngang trong khung riêng).
- **Thu gọn theo cấp**: region thu gọn = một khối mang tên (vd "SOH"), bung → các con (RSOH,
  AU pointer, MSOH) → từng byte. Có nút cấp như mảng IP. Cây region bên dưới lưới, đồng bộ hover/chọn.
- Ghép xen (`rect.step`): tô từng cột của nhánh; hover một nhánh làm sáng mọi cột của nó.
- Panel chi tiết: tên, vị trí (hàng, cột; hoặc dải), số byte, tốc độ của riêng vùng
  (byte × 8 × 1000/periodUs kbps — vd byte D1–D3 = 192 kbit/s), `desc`, `values`, bảng `bitFields`.

## 3. Phòng thí nghiệm ghép kênh (`js/mux-lab.js`)

Mục tiêu: hiểu "ghép từ bé đến lớn" bằng tay.
- Chọn **khung đích** (roots, vd STM-1). Hiển thị cây ô trống theo `accepts`: STM-1 → AUG-1 → AU-4 → VC-4
  → [chọn phương án: C-4 | 3×TUG-3] → TUG-3 → [7×TUG-2 | TU-3] → TUG-2 → 3×TU-12 …
  Mỗi nút có ô (slot) trống để thả.
- **Kéo thả** từ palette (dùng HTML5 drag-and-drop + phương án bấm-chọn cho cảm ứng/bàn phím):
  - Thả đơn vị bậc thấp vào slot bậc cao: tự dựng chuỗi trung gian (thả E1 vào slot TUG-2 → tự tạo
    C-12 → VC-12 → TU-12), hiển thị từng bước và overhead thêm ở mỗi bước.
  - Không hợp lệ → từ chối, giải thích từ dữ liệu (vd "TUG-2 chỉ nhận TU-12; E3 cần C-3 → … → TU-3 → TUG-3").
  - Chọn phương án `accepts` khác nhau cho từng nút (một TUG-3 chứa TU-3, hai TUG-3 chứa TUG-2…).
- Bộ đếm: số nhánh đã dùng / tối đa theo loại (vd "VC-12: 21/63"), nút "Lấp đầy" theo loại.
- Bảng tổng: tốc độ khung đích, tốc độ client thực mang, overhead theo từng cấp (byte/125 µs và
  kbit/s), hiệu suất %. Biểu đồ cột chồng payload vs overhead theo cấp (theo skill dataviz nếu dùng).
- Chế độ "Đóng gói từng bước" (bottom-up): chọn client (E1), bấm "Lên một cấp" thấy C-12 → VC-12 → …,
  mỗi bước nêu overhead thêm (tên + byte) và mở được lưới `frame` của đơn vị đó.
- Trạng thái lab lưu localStorage theo lab; có "Xoá hết".
- Toàn bộ quy tắc lấy từ `TMUX.accepts` — thêm OTN/PDH sau này chỉ thêm dữ liệu.

## 4. Tách file

`index.html` nạp: data IP → `data/transport-*.js` → `js/model.js` (IP) → `js/tmodel.js` →
`js/nav.js` → `js/app.js` (IP view, giữ nguyên hành vi) → `js/transport-view.js` → `js/mux-lab.js` → khởi động.
Mỗi file một IIFE, giao tiếp qua `window.EthViz` / `window.TransViz` / `window.AppNav`.
Hàm thuần (tmodel, logic lab) xuất cả `module.exports` để test bằng Node (file test đuôi `.cjs`).

## 5. Mô phỏng chuyển mạch bảo vệ (GD14) — `js/prot-sim.js`, route `#prot/<schemeId>`, `#prot/compare`

Dữ liệu `window.TPROT` (transport-schema.md mục 7). Mục điều hướng riêng "Chuyển mạch bảo vệ" (icon ⇄), một mục mỗi scheme + "So sánh".
1. **Phần thuần `ProtModel`** (module.exports cho Node): `create(scheme, opts)` → trạng thái; `apply(sim, event)`; `advance(sim, dtUs)`;
   bộ máy theo `kind` (sncp / linear / ring2f / ring4f), mọi mã bit lấy từ `requests`/`status`/`aps.bytes` theo `role`;
   ưu tiên = thứ tự trong `requests`. Thời gian mô phỏng µs: phát hiện (`triggers.detectMs`) → hold-off → phát byte APS mới →
   trễ sợi (km × propUsPerKm) + `acceptFrames` × chu kỳ khung → nút đầu xa hành động → … → WTR (đếm nhanh được).
   `runExample(scheme, ex)` trả chuỗi byte APS từng nút để đối chiếu `ex.expect` (test Node phải ĐẠT với mọi example).
2. **Sơ đồ** SVG: nút, nhịp (mỗi sợi một nét, mũi tên hướng; W / P / W+P khác màu và kiểu nét), dịch vụ chạy chấm động theo đường thật
   (đổi đường khi bắc cầu/vòng lại; extra traffic bị ngắt thì tắt có dấu ✕; squelch hiện AIS). Bấm sợi/nhịp → menu: cắt (SF),
   suy giảm (SD), sửa; bấm nút (ring) → hỏng nút / sửa. Ở mỗi nút: bridge/selector vẽ như công tắc xoay được (trạng thái thật).
3. **Bảng điều khiển**: chế độ (uni/bi, revertive, monitoring SNC/I/N), hold-off, WTR; lệnh ngoài theo `commands`; tốc độ chậm
   (×1 000 … ×10 000 + Từng bước theo sự kiện); nút "Chạy ví dụ chuẩn" theo `examples` (so khớp hiện ✓/✗ từng dòng expect).
4. **Thanh APS**: mỗi nút một thẻ byte phát (K1/K2 hoặc APS1–3) dạng bit nhóm theo `fields`, giải mã (vd "SF-R → nút 3, đường dài, Br&Sw"),
   gói APS chạy trên sợi; bảng `requests` tô dòng đang thắng (ưu tiên cao nhất).
5. **Dòng thời gian / nhật ký**: mốc ms (phát hiện, hết hold-off, gửi/nhận APS, bắc cầu, chuyển, khôi phục) + vạch 50 ms;
   tổng thời gian gián đoạn từng dịch vụ.
6. Đầu trang: summary, `steps` (tô bước đang diễn ra), `pitfalls`; trang so sánh bảng `compare`. Điện thoại 400 px: sơ đồ co, bảng cuộn ngang trong khung.

### 5b. Chế độ "Từng bước" (GD14b, phản hồi 2026-12-23: "bit/byte mỗi chỗ một nghĩa phải kéo lên kéo xuống; cần flow chart step by step")
Một vùng làm việc gọn trong một màn hình 1440 × 900 (không phải cuộn để hiểu một bước):
- **Sơ đồ tuần tự (ladder / message sequence chart)** SVG: mỗi nút một cột dọc (ring: nút chỉ chuyển tiếp gộp thành cột "…" hoặc thu hẹp), trục thời gian
  xuống dưới (ms), mỗi bản tin APS / sự kiện là một mũi tên hoặc mốc, nhãn bằng lời thường (`plain`) + chip mã ngắn (SF-R); dòng đang chọn tô đậm;
  bấm dòng nào nhảy tới bước đó. Sự kiện không phải bản tin (đứt sợi, hết hold-off, WTR hết, bắc cầu, chuyển) là mốc có biểu tượng trên cột nút.
- **Thẻ bước**: "Bước k/N · t = … ms", 3 dòng Thấy gì → Quyết định → Làm gì; byte APS giải nghĩa TẠI CHỖ: mỗi nhóm bit một màu cố định theo `field`
  (cùng màu ở mọi nơi: request, dest/channel, src/bridged, path, status…), dưới mỗi nhóm là `fields[].plain` + giá trị đời thường
  (vd [1011] "Sợi đứt – xin chuyển vòng" [0100] "gửi nút D" | [0011] "từ nút C" [1] "đường dài" [010] "đã bắc cầu và chuyển"). Chỉ hiện byte THAY ĐỔI ở bước đó
  (byte không đổi mờ đi).
- **Lưu đồ quyết định** của nút theo `kind` (sncp: so sánh W/P → chọn; linear: đầu thu phát hiện → yêu cầu → đầu phát bắc cầu → xác nhận → chọn;
  ring2f/4f: phát hiện → gửi đường ngắn + dài; nhận K1: đích là mình? → Br&Sw : chuyển tiếp; span hay ring…), tô nhánh vừa đi ở bước hiện tại.
- Sơ đồ mạng thu nhỏ đồng bộ bước (lưu lượng, công tắc). Điều khiển: ◀ ▶, phím ←/→, Tự chạy, chọn "Ví dụ chuẩn" hoặc "Lần cắt của tôi" (nhật ký từ thao tác tự do).
- Nguồn bước: nhật ký sự kiện của ProtModel (mỗi thay đổi byte phát / trạng thái nút là một bước); ví dụ chuẩn có `expect[].say` thì dùng câu đó.
- Điện thoại: xếp dọc ladder → thẻ bước → lưu đồ; ladder cuộn ngang trong khung.
- **Bảng mã luôn mở bên cạnh thẻ bước** (phản hồi 2026-12-23: "biết bit nhưng không biết nghĩa của dãy bit thì phải tìm bảng khác, lâu"; người dùng chọn
  phương án cột bảng mã cố định): liệt kê MỌI giá trị của từng nhóm bit trong `aps.bytes` (K1, K2 / APS1–4): request đủ 2^bits mã (mã không có trong
  `requests` ghi "không dùng"), thứ tự = ưu tiên (số hạng), `plain` + abbr; dest/src = bảng ID nút từ topology; path, status, arch, mode, A/B/D/R… theo `values`
  hoặc `status`; channel/reqsig/bridged: 0 / 1…n / 15 (255) theo values. Dòng đang dùng ở bước hiện tại tô sáng (màu field), dòng vừa đổi có dấu ▲ và giá trị cũ
  gạch nhẹ; tự cuộn tới dòng sáng. Bấm nhóm bit ở thẻ bước / chip ladder → nhảy tới mục đó trong bảng. Vẫn nằm trong một màn hình 1440 × 900 (cuộn nội bộ);
  điện thoại: đặt ngay dưới thẻ bước, thu gọn được.

### 5c. SNCP/ODU: lệnh theo luồng, đầu dò SNC/I–N–S, lỗi theo trigger (GD14c)
- Lệnh ngoài: chọn nút + **luồng (bộ chọn)**: "tại C · s1 VC-12 (chiều A→C)"; nhãn FS/MS/LP gắn lên đúng bộ chọn trên sơ đồ (không gắn cả nút); thẻ dịch vụ
  ghi "bị ép FS-P" chỉ ở luồng đó.
- Menu sợi/nhịp: ngoài Cắt (SF) / Suy giảm (SD) có danh sách lỗi lấy từ `triggers` (TIM, UNEQ, AU-AIS, AU-LOP…), mỗi mục ghi kiểu giám sát nào thấy.
- Sơ đồ vẽ **đầu dò** ở hai đầu vào bộ chọn: SNC/I = chỉ nhận báo hỏng lớp server (biểu tượng nhỏ), SNC/N = đầu dò POH (B3/J1/C2), SNC/S = TCM (ODU);
  khi có lỗi: đầu dò "thấy" (đỏ) hoặc "không thấy" (xám) kèm câu giải thích ngay trên sơ đồ (vd "SNC/I không đọc B3 → không thấy suy giảm; luồng vẫn
  chạy trên W với lỗi bit"). Lỗi bị bỏ qua phải hiện rõ, không chỉ trong nhật ký.
- Nút "So sánh SNC/I ↔ SNC/N" (ODU: thêm SNC/S): hai bản mạng cạnh nhau, cùng lỗi, cùng đồng hồ; kết quả từng bản.
- Bộ chọn mặc định kiểu giám sát hiện nổi bật (chip "Giám sát: SNC/I" cạnh sơ đồ), đổi nhanh được.

### 5d. Đường đi A→Z, lưu đồ chuẩn ký hiệu, tra viết tắt, phát chậm theo sự kiện (GD14e, phản hồi 2026-12-24)
Người dùng: "VC có 2 luồng thì nên vẽ từ A tới Z chứ ghi 'vòng' khó biết vòng thế nào"; "lưu đồ chưa rõ, mũi tên chỗ có chữ chỗ không, biểu tượng hình
ý nghĩa gì"; "chữ viết tắt có cách nào tra cứu không – FS-R thì R là gì"; "mô phỏng slow lại, switch bụp một cái khó nhìn; tuần tự; bản tin trao đổi ra sao".
1. **Đường đi từng luồng**: mỗi dịch vụ có hàng "Đường đi" ghi rõ chặng: W "A → B → C", P "A → D → C"; vòng khi ring switch: "D → C ↩ D → E → F → A → B ↩ C → B"
   (↩ = vòng lại tại nút). Bấm/rê một luồng → tô đường đi hiện tại trên sơ đồ bằng mũi tên theo chiều, số thứ tự chặng ①②③ trên từng nhịp, đường cũ mờ
   nét đứt; có cả W lẫn P (SNCP) để thấy hai bản song song. Áp cho mọi kind, cả tab Từng bước (mini mạng).
2. **Lưu đồ quyết định** theo ký hiệu flowchart chuẩn + chú giải hình ngay trên khung: hình bầu dục = sự kiện bắt đầu/kết thúc, chữ nhật = hành động,
   thoi = câu hỏi Có/Không, hình bình hành = gửi/nhận K1/K2. MỌI mũi tên ra từ hình thoi phải có nhãn Có/Không; mũi tên khác không nhãn (chú giải nói rõ).
   Bố cục trên → dưới, nhánh Có đi xuống, Không sang phải; chữ ≥ 11 px (cho phép cuộn trong khung hoặc phóng to); nhánh vừa đi tô đậm + số thứ tự.
3. **Tra viết tắt**: `TPROT.abbrev` (heads, suffixes, others, note). Mọi chữ viết tắt (bảng mã, thẻ bước, ladder, chip, lệnh) có tooltip/nhấn giữ hiện
   "FS-R = Forced Switch – Ring: ép chuyển · vòng" ghép từ phần đầu + hậu tố; bảng mã có cột tên đầy đủ; nút "Cách đọc viết tắt" mở bảng quy tắc
   (phần đầu + hậu tố). Khớp nguyên cụm trước (MS-RDI, MS-AIS, Br&Sw là `others`, KHÔNG tách thành MS + -RDI), rồi mới tách đầu + hậu tố.
4. **Phát chậm theo sự kiện** (mặc định ở Mô phỏng tự do): thời gian thật chênh từ 0,1 ms tới 300 s nên KHÔNG tỉ lệ tuyến tính – mỗi sự kiện
   (phát hiện, gửi bản tin, nhận/chấp nhận sau 3 khung, bắc cầu, chuyển, WTR…) chiếm một nhịp hoạt hình cố định (≈ 1–1,5 s, chỉnh được ×0,5…×3),
   gói K1/K2 bay từng chặng có nhãn mã, nút đổi trạng thái có hiệu ứng; đồng hồ vẫn hiện thời gian thật (ms) của sự kiện. Giữ chế độ "tỉ lệ thời gian
   thật" như tuỳ chọn. Nút Tạm dừng / Từng sự kiện. **Nhật ký tuần tự trực tiếp** cạnh sơ đồ: mỗi bản tin một dòng "t · X → Y · mã · nghĩa", dòng mới
   nhất tô sáng, bấm dòng → nhảy tab Từng bước đúng bước đó. Tab Từng bước: chuyển bước có hoạt hình gói bay từ người gửi tới người nhận.
5. **Bố cục rộng của #prot**: `#app.pv-wide` (cột chính hết chiều ngang còn lại, ẩn #detail) + ngăn kéo "ⓘ Hướng dẫn" (`pv-help`, thẻ nổi bên phải) và bảng
   "Aa Cách đọc viết tắt". Ẩn thanh danh mục KHÔNG còn là nút riêng của #prot: dùng **Mở rộng toàn cục** (nút ⛶ trên thanh trên / Shift+F, SKILL.md mục 6, cờ
   `fs.full.v1`; cờ cũ `fs.prot.v1.full` được nhận một lần). #prot lắng nghe sự kiện `fs-full` trên `document` để `fitFree` lại sơ đồ tự do.

## 5e. Bước "không làm gì", bộ chọn SNCP và mũi tên từng chiều (GD14f)

1. **Bước `noop` (chỉ kind `sncp`)**: sau mỗi sự kiện người dùng/ví dụ (fault, repair, cmd) `sim.trace` thêm một bước `type: "noop"` cho mỗi nút có
   bộ chọn mà không có bước nào trong đợt đó (đợt = từ sự kiện tới hết thời điểm của bước `eval` đầu tiên; không nút nào tính lại thì tại thời điểm sự kiện).
   Nút có bước `info` kiểu "đầu dò không thấy lỗi" (SNC/I với TIM) KHÔNG nhận noop vì đã có lời giải thích riêng. Lời thường lấy từ bộ máy
   (`info.noop.items[]`: svc, far, lane): "A: chiều C→A của s1 vẫn nhận tốt trên W → giữ W. Cầu phát ở A luôn gửi cả W và P; SNCP một chiều không có APS
   nên không ai báo A → không làm gì." Lưu đồ SNCP có ô `dF` "Có lỗi, lệnh hay WTR cần xử lý ở đầu thu?": Có → tính lại (mọi bước eval đi `dF:yes`), Không → ô `aKeep`
   (bước noop đi `det, dF:no, aKeep`). `mapSteps` gắn dòng expect `state: idle` vào bước noop của nút (ưu tiên khớp `svc`). UI: chấm rỗng nét đứt trên ladder,
   dòng chữ xám nghiêng, chip "không làm gì", cùng một dòng trong nhật ký tuần tự (`mark` loại `noop`); phát chậm theo sự kiện KHÔNG dành nhịp riêng.
2. **Thẻ bộ chọn** (`ProtModel.selectors(sim)`; mạng thu nhỏ lấy từ `snap.sel`): mỗi đầu thu của mỗi chiều mỗi luồng một thẻ nhỏ ở phía ngoài nút
   (nút phía trên xếp lên trên, phía dưới xếp xuống dưới, không chạm sợi): biểu tượng công tắc + "s1 A→C" + chữ cái làn đang chọn (xanh W / cam P),
   khoá khi bị ép lệnh, viền đỏ khi chiều đó mất; tooltip "Bộ chọn s1 chiều A→C tại C: đang chọn P · lý do"; nhấp nháy khi đổi làn.
   `layout()` và mini nới lề theo `selPerNode(sc)`.
3. **Mũi tên từng chiều** (mọi kind): mỗi chiều của mỗi luồng là một mũi tên màu riêng theo luồng (`pv-sv0..4`, theo thứ tự trong `sc.services`), bám đúng sợi
   (Mô phỏng tự do) hoặc nhịp (mạng thu nhỏ); chữ **W**/**P** (theo lane thật của chiều đó) ở giữa đoạn; hai chiều và các luồng khác nhau đi làn song song lệch nhau;
   chiều đứt: mũi tên tới chỗ đứt rồi ✕ (đứt ngay chặng đầu: ✕ ở đầu sợi hỏng, `cutFiber`). Mặc định hiện mọi luồng; bấm một luồng thì mờ luồng khác
   (Mô phỏng tự do còn đánh số chặng cho chiều đi). Chú giải màu ở hàng chú giải và ở ô luồng. Ô luồng chỉ ghi gọn "A→C P · C→A W (chuyển một chiều)";
   chuỗi chặng đầy đủ nằm trong tooltip (và hiện khi bấm chọn luồng). Không bao giờ gộp thành "s1: trên P" khi chỉ một chiều chuyển.
4. Câu nhật ký khi bộ chọn SNCP chuyển nêu rõ chiều: "bộ chọn s1 chiều A→C → P (A → D → C). Chiều C→A không đổi (vẫn W, bộ chọn ở A)." (lấy từ bộ máy).

## 5f. Dải theo nhịp, đường đi liền mạch, màn phóng to sơ đồ (GD14g, phản hồi 2026-12-24)

Phản hồi: "nhiều traffic trong một vòng → cho phóng to ra màn riêng và bấm demo; các sợi sát nhau khó nhìn; luồng đấu vòng thì vẽ vòng theo luồng,
nhìn từ A đến C nguyên route rồi vòng từ C về tới nút khác, đừng rời rạc".

1. **Hình học thuần trong ProtModel** (kiểm bằng Node, dùng chung cho sơ đồ tự do, mạng ở bước này, màn phóng to):
   - `laneLoad(sc, opts)` → `{ fiberId: n }`: số đoạn luồng×chiều tối đa trên mỗi sợi, đo qua trạng thái đầu, cắt từng nhịp, cắt từng sợi, hỏng từng
     nút (vòng) và mọi ví dụ, ở mọi mốc sự kiện. Bề rộng dải con của sợi = `n × sp + fpad` → khoảng làn tính theo số luồng thực đi trên sợi đó.
   - `netLayout(sc, o, cap)`: mỗi nhịp một dải, các sợi của nhịp xếp sát nhau (khe `fgap`), nhịp song song (cùng hai nút, ví dụ ODU W/P) tách hai dải
     (`pgap`); nhãn km ngoài dải; nút vòng/lưới được nới bán kính để mọi làn đi lọt vào vòng nút (chỗ rẽ nằm khuất dưới nút).
   - `laneAssign(geo, list)`: trong một sợi làn xếp theo thứ tự luồng×chiều, làn 0 gần tâm dải nhịp → hai sợi ngược chiều đối xứng, các chữ U lồng nhau.
   - `flowGeom(geo, dir, lanes, key)`: MỘT đường (một lệnh `M`) từ nguồn tới đích theo đúng `segs` của bộ máy. Qua nút: làn chạy thẳng vào tới 0,9 r rồi
     nối bằng cung bậc hai khuất dưới nút, đẩy ra để cách tâm ≥ 0,6 r. Quay đầu (đoạn sau đi ngược lại nhịp vừa tới = bridge & switch ở vòng, ↩ của
     `pathChain` khi đổi chiều): chữ U đặt ngoài vòng nút (đầu làn lùi lại đủ để đỉnh U cách tâm ≥ r + 4). Trả `d`, `dP` (phần trên P), `segs`, `hp`, `tip`.
2. **Vẽ** (`flowsSvg`): mỗi chiều `g.pv-flr[data-fkey][data-hp][data-nodes]` gồm `path.pv-flp` (màu luồng `--svc`), `path.pv-flp2` (đè lên phần trên P,
   màu nền, mảnh → **viền đôi**), từng đoạn `g.pv-fl` (mũi nhỏ dọc đường + nhãn W/P so le theo làn; đoạn cuối có mũi lớn ở đích), chấm tròn ở nguồn.
   Đứt: nét đứt, dừng ở chỗ đứt + ✕; squelch: nét đứt đỏ + chữ "squelch"; extra traffic: nét chấm. Chọn một luồng (ô luồng / chip / bấm đường ở màn
   phóng to): luồng khác mờ, chấm sáng `.pv-fl-run` chạy dọc path (rAF + `getPointAtLength`, không giật khi vẽ lại). Không chọn: chấm nhỏ trên mọi luồng.
   Nút vẽ sau đường (che chỗ rẽ). Giữ nguyên thẻ bộ chọn, noop, trạng thái tách chiều, số chặng (đặt trên đúng làn), vòng ↺ của nút.
3. **Khoảng làn trên màn hình**: màn thường ≥ 7 px, màn phóng to ≥ 12 px. Sơ đồ tự do đo `getScreenCTM()` rồi đổi `sp` và vẽ lại (`fitFree`, cả khi đổi cỡ
   cửa sổ, ⛶ Mở rộng); ở ≥ 1600 px nhật ký tuần tự xuống dưới sơ đồ (≥ 2400 px mới đặt cạnh) để sơ đồ đủ rộng. Mạng ở bước này: viewBox rộng bằng khung
   (`renderMini`), cột mạng ≥ 340 px, sơ đồ cao theo tỉ lệ (khung tự cuộn), mini dùng `fpadK`/`fgap` nhỏ hơn.
4. **Màn phóng to** (nút "⛶ Phóng to sơ đồ" ở Sơ đồ mạng và ở Mạng ở bước này; hash `#prot/<scheme>/zoom`, nav.js nhận `sub`): lớp `#pv-zoom` toàn màn,
   **bộ máy riêng** (dựng lại bằng cách phát lại thao tác của Mô phỏng tự do, hoặc ví dụ của Từng bước, tới đúng thời điểm đang xem) → đóng màn không đổi
   trạng thái trang. Thanh: chọn kịch bản (Tự do + các ví dụ), ▶ Chạy demo (từ đầu, mỗi sự kiện một nhịp), ⏸ Dừng/▶ Tiếp, ⏭ Từng sự kiện, ↺ Đặt lại,
   ×0,5–×3, thu phóng − ⤢ +, đồng hồ, ✕ Đóng (Esc; Space = dừng/tiếp). Dòng chú thích: các việc ở mốc vừa xử lý (lời thường như nhật ký tuần tự).
   Cột phải: chip luồng (tên = chọn, "ẩn/hiện", "chỉ luồng này"), cắt nhanh (nhịp, nút), nhật ký tuần tự thu gọn được, chú giải. Khi demo/có lỗi mà chưa
   chọn luồng: tự làm nổi các luồng có đường khác lúc đầu hoặc đang đứt. Bấm thẳng vào sợi/nút để cắt/sửa. Điện thoại (< 700 px khung): vẽ cỡ cố định
   lớn, cuộn/thu phóng trong khung, điều khiển xuống dưới.
5. Kiểm: `U1_frontend-dev_prot-test.cjs` (3 phép GD14g trên mọi bước của mọi ví dụ: 1 lệnh M, U đúng nút quay đầu, không qua tâm nút, làn ≥ sp);
   `U12_frontend-dev_chrome-zoom.cjs` (mở/đóng, demo i3-bi-sfr tới cuối, số path = số chiều đang hiện, U khớp ↩, không qua tâm nút, làn ≥ 12 / ≥ 7 px).

## 5g. Vừa khung + thu phóng trong ô, "Tới kết quả cuối", chú thích số khe (GD14h, phản hồi 2026-12-24)
Người dùng: "Mạng ở bước này" to quá khung nên chữ dưới phải kéo mới thấy; cần zoom ngay tại ô; cần cách bấm nhanh để biết trạng thái cuối; thắc mắc "AU-4 #1, #2, #9" mà không đủ 4.
1. **Vừa khung mặc định.** Từng bước: ô mạng là cột flex, SVG `flex: 1 1 0` (≥ 170 px, ≤ min(60vh, 600px)), tiêu đề + thanh thu phóng và ô trạng thái luồng (`.pv-msvcs`) cố định bên dưới → đáy ô trạng thái luôn trong khung. Tỉ lệ hàng trên : hàng dưới = 2 : 1 (`.pv-swt { flex-grow: 2 }`). Dưới 1100 px: SVG cao ≤ min(55vh, 560px). Mô phỏng tự do: SVG cao ≤ min(62vh, 700px). Khi bị co theo chiều cao, `fitFree`/`renderMini` tăng khoảng làn để làn vẫn ≥ 7 px (đo `getScreenCTM`, chia cho bội số zoom hiện tại).
2. **Thu phóng trong ô** (`vz*` trong prot-sim.js): thanh `− % + ⤢ Vừa khung` ở tiêu đề ô (cả "Mạng ở bước này" và "Sơ đồ mạng"). Đổi `viewBox` (gốc lưu ở `data-vb`), không đổi kích thước SVG. Ctrl + lăn chuột (hoặc bấm vào sơ đồ rồi lăn chuột) zoom quanh con trỏ; chụm hai ngón; kéo = pan khi đã phóng (bắt đầu sau 6 px, lúc đó mới `setPointerCapture`; sau kéo/chụm nuốt cú click 60 ms nên không cắt nhầm sợi); nhấp đúp chỗ trống = vừa khung (không áp khi nhấp đúp lên sợi/nút/luồng). Bội số 100–600 %. Trạng thái `{z, fx, fy}` (fx/fy = tâm theo tỉ lệ khung gốc) nhớ theo cơ chế trong `fs.prot.v1.vz[scheme][mini|free]`, giữ khi chuyển bước/vẽ lại/tải lại trang. `touch-action: pan-y` khi vừa khung, `none` khi đã phóng. Nút ⛶ Phóng to sơ đồ (màn riêng) giữ nguyên là tuỳ chọn thêm.
3. **Màn phóng to**: `ProtModel.settle(sim, stopAtWtr)` (thuần, kiểm bằng Node/Chrome) chạy hàng đợi tới rỗng, dừng trước hẹn giờ WTR còn hiệu lực. Nút `⏭⏭ Tới kết quả cuối` (từ trạng thái hiện tại) và `⏭⏭ Xem ngay kết quả` (dựng lại kịch bản đang chọn rồi chạy ngay); vẽ luôn trạng thái cuối, không hoạt hình. Gặp WTR: ghi "đang chờ WTR … s tại X; bấm … lần nữa để tới sau WTR", bấm lần hai chạy qua. Công tắc `Trước | Sau`: Trước = bộ máy dựng lại từ nhật ký thao tác tới ngay trước sự cố/lệnh gần nhất (sửa chữa không tính là sự cố); thao tác mới của người dùng đưa về Sau và ẩn tóm tắt cũ. Dòng tóm tắt: Chuyển W→P (kèm chiều), Về W, Chạy lại, Không đổi, MẤT, Squelch, Extra bị ngắt, Gián đoạn (dài nhất / cộng dồn, lấy từ `sim.svc[].outages`).
4. **Chú thích số khe** (`slotInfo`/`slotNoteHtml`, hộp `<details class="pv-slotnote">` + tooltip ở ô mạng từng bước, sơ đồ tự do, cột Luồng của màn phóng to): đọc từ dữ liệu — đơn vị (AU-4, VC-12…) từ nhãn `services[].label`, khoảng làm việc/bảo vệ từ `topology.note` ("#a–b làm việc, #c–d bảo vệ"), khe dùng lại = các `services[].ch` trùng mà `path` không chung nhịp. Vòng: "#n là số khe … không phải số thứ tự luồng"; có `protPath` (SNCP/ODU): "#n là số thứ tự luồng ch"; còn lại: câu chung về kênh W. Luôn có câu "Mô phỏng chỉ đặt N luồng (danh sách khe) cho dễ nhìn".
5. Kiểm: `U13_frontend-dev_chrome-fit.cjs` (vừa khung 1440×900 / 1920×1080 cho ms-spring-2f và sncp-vc; − + ⤢, giữ zoom khi chuyển bước và tải lại; kéo, Ctrl+lăn, bấm rồi lăn, nhấp đúp; bấm sợi sau zoom; kết quả cuối = `runAll`; dừng trước WTR; Trước|Sau; tooltip số khe; 400 px tối).

## 5h. Chiếm quyền (preemption) và WTR bị chiếm quyền (GD14i, phản hồi 2026-12-24)
Người dùng: MSP 1:n "SD trước, SF sau thì kênh 2 đang ở P, rồi tự nhiên kênh 2 về W2 nhường P cho kênh 1 — không thấy bước chuyển giao, hay mô phỏng 2 lỗi độc lập?".
1. **Bộ máy biết khi nào là chiếm quyền** (`preemptInfo` tuyến tính, `ringPreempt` vòng; thuần, kiểm bằng Node). Tuyến tính: yêu cầu P đang phục vụ
   (`lastWin`, kênh thật 1…n) bị một yêu cầu KHÁC kênh thắng trong khi yêu cầu của kênh cũ vẫn còn (cục bộ L hoặc đầu xa R) → `info.preempt =
   { win, lose (name, pos = thứ tự trong requests), ch (kênh bị đẩy), chWin, cond (SD/SF còn trên kênh bị đẩy), wtrLose }` + mốc `mark('info', …, { preempt })`.
   Không phải chiếm quyền: kênh cũ đã hết yêu cầu (lành → NR) hoặc cùng kênh (SF → WTR của chính nó). Vòng: nút đang chuyển mạch cho yêu cầu của mình
   vào full pass-through vì yêu cầu ring của nút khác cao hơn, hoặc yêu cầu của nó bị yêu cầu khác cao hơn thay.
2. **WTR bị chiếm quyền thì huỷ hẹn giờ** — không hồi sinh. Tuyến tính: `e.wtr` huỷ khi yêu cầu thắng ≠ WTR (cục bộ cao hơn, hoặc đầu xa cao hơn trên kênh
   KHÁC); yêu cầu đầu xa cùng kênh (vd SF cũ của đầu kia lúc hai chiều cùng lành) không huỷ. Khi yêu cầu cao hơn hết, kênh cũ đi theo NR (G.841 Bảng 7-5
   dòng 11–19). Vòng: nút bị chiếm quyền bỏ chuyển mạch → WTR của nó không còn (G.841 Rule S-P #1; ghi chú ví dụ I.5 nói rõ "WTR của C/E bị … chiếm").
   Vòng chờ byte đầu kia sau khi lỗi hết (`pendWtr`): giữ nguyên byte cũ, không phát giá trị trung gian không có trong Hình I.2/I.3.
3. **Hiển thị** (không hardcode ví dụ — chỉ đọc `info.preempt`):
   - Thẻ bước: huy hiệu `.pv-preb` "⚔ chiếm quyền" ở đầu thẻ; hộp `.pv-preempt` đầu mục Quyết định: "Chiếm quyền: SF-L W1 (ưu tiên #5) cao hơn SD-L W2 (#7)
     → kênh 2 rời P, quay về đường W2 (vẫn đang suy giảm SD, KHÔNG còn được bảo vệ); P nhường cho kênh 1." + hai nhãn thắng (xanh) / thua (đỏ).
     WTR bị chiếm: "… cao hơn WTR W1 (#9) → A huỷ chờ WTR, P chuyển cho kênh 2; kênh 1 về đường W1 (đã lành, không cần P)" (đầu không giữ WTR: "C không chờ WTR của A nữa").
     Mốc chiếm quyền không lặp lại trong "Làm gì".
   - Ladder: dấu ⚔ cạnh chấm của bước, nhãn lời thường mở đầu "⚔ chiếm quyền W > L (kênh n rời P[, huỷ WTR]) · " rồi mới tới nội dung thường (giữ "chuyển tiếp hộ").
   - Nhật ký tuần tự (tự do + màn phóng to) và nhật ký sự kiện: dòng chiếm quyền nền vàng + huy hiệu.
   - Mạng (tự do, thu nhỏ, phóng to): chiều luồng đang chạy trên W mà sợi W đó SD → nét đứt + "⚠ mất bảo vệ (SD)" (thu nhỏ: chỉ dấu ⚠, lời đầy đủ ở chip luồng);
     ở bước chiếm quyền, luồng bị đẩy nhấp nháy; ô mạng có dòng chú thích chiếm quyền.
   - Bảng mã (Từng bước): hai dòng mã yêu cầu thắng / thua viền xanh / đỏ + "⚔ thắng (…)" / "thua (…)". Bảng ưu tiên (Tự do): tô hai dòng của lần chiếm quyền gần nhất trong đợt sự cố.
   - Tên lớp: không dùng `.pv-prb` (đã là danh sách đầu dò SNC) — huy hiệu là `.pv-preb`.
4. **Kiểm**: `U1_frontend-dev_prot-test.cjs` — luật GD14i trên mọi ví dụ: dòng expect khớp theo thời gian không giảm (giá trị phát từ trước vẫn khớp nếu còn hiệu lực);
   trạng thái cuối = dòng cuối (byte từng hướng phát; stateOf nếu dòng thuộc pha sau sự kiện cuối); không bước đổi byte/trạng thái sau dòng cuối (trừ chuyển
   tiếp pass-through và nút bảng không theo dõi ở pha cuối); không có giá trị byte thứ ba giữa hai dòng liên tiếp của cùng hướng phát (trừ khi giữa chúng có dòng
   chỉ-trạng thái của nút đó hoặc note nêu tên nút). Kịch bản vòng: WTR nhịp CD bị SF-R nhịp AB chiếm → không chuyển mạch ma/dao động. `--engine <file>` chạy với
   bộ máy khác để chứng minh luật bắt được lỗi cũ. `U14_frontend-dev_chrome-preempt.cjs` (msp-1n/t7-5, 1440/1920, Tự do).

## 6. Công cụ tính Cm (GD15, js/cm-calc.js)
- Route `#calc/cm[/<presetId>?c=<ppm client>&s=<ppm server>]` (nav.js: view `calc`, id `cm`, `sub`); CalcView.show('cm', sub) chuyển cho `CmCalcView`. Tab `.calc-tabs` (var-chip) ở đầu #calc và #calc/cm; mục "Tính Cm / ánh xạ vào OTN" trong nhóm Công cụ (chỉ khi có `window.TCM`).
- Hàm thuần `CmCalc.compute(preset, {ppmC, ppmS})` (ppm có dấu, dương = nhanh): client thật, server thật, T, bit/byte mỗi kỳ; GMP: cm, Cm ⌊⌋/⌈⌉ + tỉ lệ, cm/Cm min–max ở biên ngược chiều của ppm đã nhập và ở dung sai chuẩn, S = P − Cm, giới hạn ppm khi cm chạm P; AMP: cần bù so với `amp.minBytes…maxBytes` (không giả định ±1; JC 01/11 chỉ hiện khi đúng ±1, còn lại đọc `amp.justNote`), tần suất, `over65`; BMP (`method` BMP hoặc `amp.locked`): ppmS := ppmC, byte/kỳ = danh định, `amp.jc === false` thì không nói JC. Kết luận tách Sức chứa / Chuẩn.
- Bài mẫu = preset có `sample` ({ppmC, ppmS, note}). Ô "Server / cách ánh xạ" = các preset cùng `client.name`. Nút "Biên chuẩn" = client +ppm chuẩn, server −ppm chuẩn (worst case cm cao).
- #sim: nút "Tính kịch bản này" khi có preset `tmap` = id kịch bản (dự phòng: method + client.id + server.id), href điền ppm đang kéo lúc bấm.
- Số: kbit/s đủ chữ số (không fmtRate), T 6 chữ số thập phân. fmtNum dùng U+202F → test so chữ phải chuẩn hoá khoảng trắng.
- Kiểm: `_workspace/Y2_frontend-dev_cmcalc-test.cjs` (data thật hoặc `--sample`), `_workspace/Y2_frontend-dev_chrome.cjs`.

## Trang "So sánh cách ánh xạ" (`#sim/compare`, `js/map-sim.js`)
Thứ tự: đầu trang → bảng 5 cột AMP · BMP · GMP (CBR) | GFP-F · IMP (gói / khối), `CMP_ROWS` là nội dung duy nhất (dòng "Bù lệch bằng" đầu mỗi làn lấy từ đây)
+ hàng "Xem chạy" sinh từ `TMAPS` theo method → điều khiển chung → làn CBR (`compareSet`) → làn gói/khối (`packetSet`, tải 60 %, khung 64 byte) → cột 15–16.
Làn: 1 / 2 / 3 cột theo bề rộng vùng nội dung (< 700 / ≥ 700 / ≥ 1200 px); nhật ký mỗi làn 2 dòng. Đổi khẳng định trong bảng phải qua chuyên gia truyền dẫn.
