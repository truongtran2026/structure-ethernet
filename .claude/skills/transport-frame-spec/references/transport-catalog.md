# Danh mục mảng Truyền dẫn

Chuẩn: **ETSI/ITU-T** (E1 2,048M, SDH qua AU-4). ANSI/SONET không thuộc phạm vi.
Id cố định để transport-expert và frontend-dev làm song song. Thêm mục mới: sửa bảng trước.

## Lộ trình

| Giai đoạn | Nội dung | Trạng thái |
| --- | --- | --- |
| GD1 | SDH: khung + đơn vị ghép + lab SDH | xong 2026-10-11 (review G.707 01/2007 ĐẠT vòng 2) |
| GD1b | Ghép chuỗi liền kề VC-4-4c/16c/64c/256c | xong 2026-10-11 (review: sửa trích dẫn §11.1, WIS 64B/66B) |
| GD2 | PDH: E1 (khung, đa khung CRC-4), E2/E3/E4 (chèn bit), lab PDH → SDH | xong 2026-10-11 (review G.704/742/751/707: bit đúng, sửa 3 mô tả) |
| GD3 | OTN: OTU1/2/2e/3/4, ODUk/OPUk OH, FEC, ODU0/flex, TS 1,25G, lab OTN | xong 2026-10-11 (review G.709 02/2012 + Amd.4: 2 vòng, vá 3 trích dẫn; QA ĐẠT) |
| GD4 | Ethernet qua SDH: GFP-F (mảng IP), VCAT/LCAS (VC-n-Xv), lab SDH nhận Ethernet; tồn đọng GD3 | xong 2026-10-12 (review G.707 01/2007, G.7042 03/2006, G.7041 08/2016: 2 vòng ĐẠT; QA ĐẠT) |
| GD5 | ODUflex(GFP) + Ethernet GFP-F vào OTN; tồn đọng GD4 (đóng gói từng bước EoS, CẦN KIỂM cũ); sửa M1/M0 STM-N | xong 2026-10-12 (review G.709 02/2012, G.707 01/2007 ảnh Hình 9-3…9-7: 2 vòng; QA ĐẠT) |
| GD6 | Ôn tập (quiz tự sinh từ dữ liệu, 12 dạng) + Máy tính tốc độ (js/quiz.js, js/calc.js); định dạng số thống nhất; ghi chú P1/Q1 | xong 2026-10-12 (QA ĐẠT; lọc câu lộ đáp án) |
| GD7 | OTUCn (OTUC/ODUC/OPUC, n = 1, 2, 4; TS 5G, maxPorts 10n) + FlexO (G.709.1 03/2024) | xong 2026-10-12 (review G.709 06/2020 + G.709.1 03/2024: 3 SAI mô tả đã sửa; QA test ĐẠT) |
| GD8 | Khung OTUk/ODUk theo G.709 06/2020: TCM ACT, FTFL → EXP (4 byte); cập nhật số mục/bảng/hình theo bản 2020 | xong 2026-10-12 (review G.709 06/2020 + đối chiếu 02/2012: 0 SAI ở otn.js, 1 SAI số mục ở b100g.js đã sửa; test ĐẠT) |
| GD9 | FlexE (OIF IA 2.2): khung overhead 66B, lịch 5G, nhóm/instance/client, lab FlexE; FlexE-aware vào ODUflex | xong 2026-10-12 (review IA 2.2 + G.709 06/2020: ĐẠT vòng 1, 0 SAI, 6 NHỎ đã sửa; QA ĐẠT) |
| GD10 | Phản hồi người dùng 2026-10-12: (a) mô phỏng trực quan các cách ánh xạ AMP/BMP/GMP/GFP-F (+ IMP) – thấy từng byte client, byte chèn, Cm/JC, idle; (b) máy tính: giới hạn L theo chuẩn (64–1518/1522, jumbo tuỳ thiết bị ghi rõ), payload kẹp theo MTU đường đi, gợi ý MTU/MSS; kịch bản cổng 1G khai báo 150M (VCAT/ODUflex + policer/shaper, buffer) | xong 2026-10-13 (review G.709/G.742/RFC/MEF: ĐẠT cả 2 file dữ liệu, mục NHỎ đã sửa; QA ĐẠT) |
| GD10b | Mô phỏng 'nhìn là thấy' (phản hồi 2026-10-13: lưới thật 15 232 byte đổi 1 byte/khung nên trông đứng yên): chế độ Minh hoạ (khung đồ chơi vài chục byte, ppm phóng đại, ghi rõ không đúng tỉ lệ) + chế độ Thực tế; băng chuyền byte client → FIFO (thanh mức đệm) → lấp khung theo thứ tự truyền, ô chèn nhấp nháy; nhật ký sự kiện từng khung; so sánh AMP/BMP/GMP cùng client | xong 2026-10-13 (test sim 154 OK; Chrome: ảnh khung n và n+3 khác nhau ở cả 10 kịch bản) |
| GD11 | OTN 200G–800G: OTUC5/OTUC8 (n tuỳ ý trong máy tính); ODUflex(BMP) 200GbE/400GbE (§17.13, PT 0x31/0x32, 40/80 TS 5G); ODUflex(IMP) 25GbE/FlexE client (§17.11); lab "OTUC8 = 2×400GbE", "400GbE + 4×100GbE" | xong 2026-10-13 (review G.709 06/2020: 1 SAI tốc độ đường dây 50/200/400GbE → lineKbps, đã sửa; test + Chrome ĐẠT) |
| GD12 | Giao diện đường truyền: FlexO 200/400/800G (G.709.x), OIF 400ZR/800ZR, 800GbE vào OTN (G.709 bản mới – cần tải nguồn), trang khung → FEC → DSP coherent → bước sóng | xong 2026-10-14 (nguồn OIF 400ZR 2.0 + 800ZR 1.0; G.709.3/.6 không tải được → CHƯA XÁC MINH; review: 1 SAI mô tả AM, đã sửa; test + Chrome ĐẠT) |
| GD13 | Rà soát & hoàn thiện: QA toàn trang (điện thoại 400 px, tối, mọi trang/liên kết, hiệu năng, thuật ngữ nhất quán) + tồn đọng: ODUflex(IMP,30/60) vào palette; mô phỏng GMP áp Cm cho khung kế tiếp đúng chuẩn; kịch bản BMP 400GBASE-R → OPUflex (schema cho BMP không có just) | xong 2026-10-14 (QA 87 route × 6 cấu hình: 1 NẶNG tràn ngang OTU, 5 VỪA tương phản…, đã sửa hết; kịch bản BMP 400G; GMP Cm áp khung sau; glossary) |
| GD14 | Chuyển mạch bảo vệ: SNCP VC, MSP 1+1, MSP 1:n, MS-SPRing 2/4 sợi, ODUk SNCP — trang #prot mô phỏng (cắt sợi/SD/lệnh ngoài → K1/K2/APS từng khung, bridge/selector, ms, WTR) | xong 2026-12-23 (review G.841 10/1998 Phụ lục I, G.873.1 10/2017, G.783: 2 vòng, 0 NGHIÊM TRỌNG, 4 SAI mô tả đã sửa; test bộ máy 298/298 khớp 20 ví dụ chuẩn; QA ĐẠT, 1 VỪA 3 NHẸ đã sửa) |
| GD15 | Công cụ tính Cm (thẻ mới trong #calc): mọi CBR vào OTN – GMP/AMP/BMP, tốc độ dây → chuyển mã (TTT 15/16, 1027/1056, 50/51, 33/34, 528/544) → tốc độ ánh xạ → ppm → chu kỳ khung/đa khung → cm, Cm,min/max → S; `data/transport-cmcalc.js` (window.TCM, 27 preset), schema mục 8 | dữ liệu xong 2026-12-27 (G.709 06/2020 + G.7041 08/2016 tải trọn, validator ĐẠT); chờ giao diện + review |

## GD12 — Giao diện đường truyền coherent: OIF 400ZR / 800ZR (+ FlexO G.709.1) — trang "khung → FEC → DSP → bước sóng"

Nguồn (scratchpad gd12/): `OIF-400ZR-02.0.txt/.pdf` (IA 400ZR 2.0), `OIF-800ZR-01.0.txt/.pdf` (IA 800ZR 1.0, dùng FlexO-8e / FlexO-8e-DO…),
g709new/g7091.txt (G.709.1 03/2024 FlexO-x short reach). KHÔNG có văn bản G.709.3 / G.709.6 (ITU trả "Document Not Found"; chỉ có tóm tắt:
G.709.6 = FlexO B400G long-reach 400G/800G, dùng G.709.1 + FEC của G.709.3) → mọi chi tiết thuộc G.709.3/.6 ghi CHƯA XÁC MINH.
800GbE vào OTN (G.709 bản sau 2020): không có nguồn → không làm.

### Frame (TFRAMES), family `otn`, category "Giao diện đường truyền (ZR)"
| id | Lưới | Ghi chú |
| --- | --- | --- |
| `zr400` | khung 400ZR theo IA 400ZR (Hình 8/9/10: hàng × cột, vùng AM/OH/payload/FEC parity cột 10281–10970 …; cellBits phù hợp) | đa khung nếu có; bitFields OH chính; desc: 400GBASE-R → 400ZR (chuyển mã 257B, căn khung), CFEC (cấu trúc mã, tỉ lệ), DP-16QAM, tốc độ ký hiệu |
| `zr800` | khung 800ZR / 100G ZR instance theo IA 800ZR (Hình 5, 10…) | FlexO-8e; oFEC (Hình 15–19); DP-16QAM |
Không vẽ được chính xác → khung tóm lược + desc, ghi rõ.

### Unit (TMUX), family `otn`
| id | kind | rateKbps | accepts |
| --- | --- | --- | --- |
| `zr400` | otu (hoặc kind mới `line` nếu cần – báo orchestrator) | tốc độ đường dây 400ZR (sau FEC) theo IA | 1 × 400gbe (+ overhead = khung + FEC); ghi tốc độ ký hiệu GBd, điều chế |
| `zr800` | như trên | tốc độ đường dây 800ZR theo IA | client theo IA 800ZR (800GbE? 2 × 400GbE? 8 × 100G ZR instance?) – chỉ thêm client có thật trong TMUX hoặc thêm unit client mới có nguồn (vd `800gbe` 800GBASE-R – tốc độ theo IA/802.3df nếu IA nêu) |
| `800gbe` | client | 825 000 000 (64B/66B, quy ước như 400gbe); `lineKbps` 850 000 000 suy từ fclient IA 800ZR (× 544/514 × 20480/20479) – CHƯA XÁC MINH với IEEE 802.3df | — |

### Trang mới `#line` (frontend): "Từ khung tới bước sóng"
Chuỗi các bước có số liệu từ dữ liệu: client (400GBASE-R 425G PMA / 412,5G 64B/66B) → khung ZR (+OH, tỉ lệ) → FEC (CFEC/oFEC, tỉ lệ mã, tốc độ sau FEC)
→ ký hiệu DP-16QAM (bit/ký hiệu = 4 × 2 phân cực) → tốc độ ký hiệu (GBd) → bước sóng (lưới DWDM, độ rộng kênh nếu IA nêu: 75 GHz/150 GHz…).
Bảng so sánh 400ZR / 800ZR (+ cột "OTUCn/FlexO qua transponder" mô tả). Dữ liệu cho trang này đặt trong `data/transport-line.js` → `window.TLINE` (transport-expert soạn, có nguồn từng số).

### Lặt vặt
Đổi tên dễ nhầm trong palette Client Ethernet: "10 Gigabit Ethernet" (khung MAC, GFP-F) / "10GbE" (10GBASE-R 64B/66B) → tên rõ kiểu "10GbE (khung MAC, GFP-F)" và "10GBASE-R (64B/66B, 10,3125G)"; tương tự 1G/40G nếu cùng vấn đề.

## GD11 — OTN 200G–800G: OTUC5/OTUC8, ODUflex(BMP) 25/50/200/400GbE, ODUflex(IMP) — G.709 (06/2020) §17.11, §17.13, §20; Bảng 7-2/7-3/7-9, 17-16, 15-9

Người dùng hỏi "ghép lên 200G 400G 500G 800G thế nào". GD7 có OTUCn n = 1, 2, 4. GD11 mở rộng trong `data/transport-b100g.js` (n) và `data/transport-otn.js` (ODUflex mới).

### Unit (TMUX), family `otn`
| id | rateKbps | accepts / ghi chú |
| --- | --- | --- |
| `opuc{3,5,6,8}`/`oduc…`/`otuc…` (đã làm n = 3, 5, 6, 8) | n × như GD7 | TS 5G: n_ts = 20n, maxPorts = 10n; cùng TSTAB như opuc1/2/4 (kể cả FlexE-aware, ODUflex mới bên dưới); flexo-3/5/6/8 KHÔNG thêm (G.709.1 §6.2: FlexO-x x = 1, 2, 4 theo G.709.3; x = 4, 8 theo G.709.6 – chưa có nguồn G.709.6) |
| client `25gbe` (25GBASE-R 25 781 250), `50gbe` (51 562 500), `200gbe` (206 250 000), `400gbe` (412 500 000) | Bảng 17-16; `lineKbps` (PMA) 50G 53 125 000, 200G 212 500 000, 400G 425 000 000 | điểm đầu; desc: 200/400GBASE-R là dòng 64B/66B sau khi bỏ FEC + chuyển mã 256B/257B (§17.13.2, Bảng 17-18 X/Y/Z) |
| `oduflex-bmp-25g`, `-50g`, `-200g`, `-400g` | ODUflex(CBR) = 239/238 × client (Bảng 7-2) | 1 × client, BMP + căn 2 bit khối 66B (§17.13), PT theo Bảng 15-9 (0x30 25GBASE-R, 0x31 200GBASE-R, 0x32 400GBASE-R, 0x33 50GBASE-R); leafOk; slots trong OPU4 (TS 1,25G, phương trình 19-1a) và OPUCn (TS 5G, 20-1a): orchestrator ước 400GbE ≈ 414,23G → 80 TS 5G (lấp kín OPUC4), 200GbE → 40 TS 5G; 25GbE/50GbE trong OPU4 – tính; không vừa thì không có phương án |
| `oduflex-imp-<s>`, s = 2, 5, 8, 10, 20, 30, 40, 60, 80 | OPUflex(IMP,s) = s × 5 156 250 (Bảng 7-3), ODUflex = × 239/238 | IMP (§17.11): client gói 64B/66B (vd FlexE client, Ethernet MAC qua chèn/xoá Idle); accepts flexe-client-* tương ứng (s = 2 ↔ 10G, 5 ↔ 25G, 8 ↔ 40G, …) nếu khớp chuẩn; TS theo 19-1a/20-1a |

### Lab
`otn`: roots thêm `otuc5`, `otuc8`; palette thêm client 25/50/200/400GbE (và ODUflex tương ứng). Điểm học (intro):
- OTUC8 = 2 × 400GbE (mỗi cái 80 TS 5G) hoặc 400GbE + 4 × 100GbE (ODU4 = 20 TS 5G mỗi cái) hoặc 8 × ODU4;
- OTUC5 (500G, 100 TS) – "tốc độ lẻ" của DSP coherent; giới hạn trực tiếp 10n cổng.
- `transport-mapping.js`: thêm kịch bản BMP 400GBASE-R → OPUflex (nếu đủ dữ liệu) – tuỳ chọn.

### Tồn đọng từ GD10/b
Không.

## GD10 — Mô phỏng ánh xạ + Máy tính thực tế (phản hồi người dùng 2026-10-12)

Người dùng: "chỗ nào thể hiện rõ BMP, GFP, GMP mô phỏng để nhìn là hiểu ngay"; máy tính: L không có giới hạn chuẩn, payload > 9000 vẫn
"hiệu suất ok" là sai; muốn chọn MTU/MSS phù hợp; cổng 1G khai báo 150M thì thiết bị truyền dẫn ghép thế nào, MTU min/max để không rớt gói.

### A. Dữ liệu ánh xạ `data/transport-mapping.js` (transport-expert) → `window.TMAPS = []`
Mỗi phần tử là một kịch bản ánh xạ có thể mô phỏng theo từng khung (con số lấy từ chuẩn, có `standard`):
```js
{
  id: "amp-stm16-opu1", method: "AMP" | "BMP" | "GMP" | "GFP-F" | "IMP" | "PDH-bit",   // PDH-bit: chèn bit E1→E2 (G.742) – tuỳ chọn
  name: "STM-16 → OPU1 (AMP)", client: "stm-16", server: "opu1",   // id có trong TMUX (để nối với lab/khung)
  standard: "ITU-T G.709 (06/2020) §17.2.1, Hình 17-2",
  summary: "…", steps: ["…", "…"],          // 3–6 câu giải thích từng bước cho người học (tiếng Việt)
  clientKbps: 2488320, serverPayloadKbps: …, // tốc độ danh định client và vùng tải
  ppm: { client: 20, server: 20 },          // dung sai cho phép (±ppm) → biên thanh trượt
  frame: { rows: 4, cols: 3808, periodUs: … },   // vùng tải một khung server (byte); IMP: khối 66B
  fixedStuff: [ { rows:[…], cols:[…], note } ], // cột/byte chèn cố định (FS) nếu có
  just: {                                   // AMP/BMP: vị trí NJO/PJO, JC (byte, bit, luật đa số), giá trị bình thường
    njo: { row: 4, col: 16 }, pjo: { row: 4, col: 17 }, jc: { rows: [1,2,3], col: 16, bits: [7,8] },
    table: [ { jc: "00", njo: "dữ liệu"/"chèn", pjo: … , meaning } ]
  },
  gmp: { cnBits: 14, m: 1, Pserver: 15232, jcBytes: [...], formula: "Cm = …", sigmaDelta: "byte j là dữ liệu nếu (j × Cm) mod P < Cm" }, // GMP
  gfp: { coreHdr: 4, payloadHdr: 4, fcs: 0|4, idleBytes: 4, minEth: 64, maxEth: … },   // GFP-F
  imp: { block: 66, idle: "chèn/xoá khối Idle (Clause 82)", … },                         // IMP
  note: "…"
}
```
Tối thiểu 5 kịch bản: AMP (STM-16→OPU1), BMP (10GBASE-R→OPU2e hoặc STM-16→OPU1 BMP), GMP (1000BASE-X/ODU0 qua TTT hoặc 100GBASE-R→OPU4; GMP ODU0→ODTU2.1 nếu muốn
cấp ghép), GFP-F (Ethernet→VC-4/VCAT hoặc →OPU2), IMP (FlexE client / 25GbE→ODUflex(IMP)). Số liệu phải tính lại được từ chuẩn (Cm danh định, min/max theo ppm).

### B. Dữ liệu giới hạn `data/eth-limits.js` (protocol-expert) → `window.ETH_LIMITS = {…}`
Giá trị có nguồn: khung Ethernet min 64, max 1518 (không tag), 1522 (802.1Q), 1526 (QinQ? – kiểm IEEE 802.3 §3.2.7 / 802.1Q), envelope 2000 (802.3as);
jumbo: không chuẩn IEEE, giá trị phổ biến (MTU 9000, khung ~9216; tối đa tuỳ hãng) – ghi rõ "phi chuẩn"; preamble/SFD 8, IFG 12;
IPv4: tổng chiều dài ≤ 65 535, MTU tối thiểu 68, mọi host nhận ≥ 576 (RFC 791); IPv6: MTU tối thiểu 1280 (RFC 8200), payload ≤ 65 535 (jumbogram RFC 2675 bỏ qua);
TCP MSS = MTU − IP − TCP (RFC 879/9293; IPv6 RFC 8200 §8.3); PMTUD (RFC 1191, 8201), PLPMTUD (RFC 8899); MSS clamping.
Mỗi mục { value, unit, standard, note }. Không lặp header đã có trong headers-*.js (tunnel overhead lấy từ STACKS).

### C. Giao diện (frontend-dev)
1. Trang mới `#sim` (Mô phỏng ánh xạ), mục riêng trong điều hướng (cạnh Lab/Ôn tập/Máy tính): chọn kịch bản TMAPS; khung tải thu nhỏ (lưới
   rút gọn có tỉ lệ, ô màu: dữ liệu client / chèn cố định / NJO-PJO / JC-Cm / GFP header / GFP Idle / khối Idle 66B); nút Chạy/Dừng/Từng khung;
   thanh trượt lệch ppm client (trong ±ppm) – AMP thấy JC đổi và PJO/NJO mang dữ liệu/chèn; BMP thấy client bám theo server, không có
   bù; GMP thấy Cm thay đổi theo khung và byte dữ liệu rải đều (sigma-delta); GFP-F: thanh trượt tải (%) và cỡ khung → khung Ethernet đến
   ngẫu nhiên, đóng gói, chỗ trống là GFP Idle; IMP: khối 66B, chèn/xoá Idle. Bộ đếm: byte client/khung, tích luỹ so với danh định, bộ đệm.
   Nút "Xem khung" mở khung thật (TFRAMES) liên quan. Mỗi kịch bản hiện `steps`.
2. Máy tính `#calc`:
   - L: kẹp và tô vùng theo ETH_LIMITS (chuẩn / envelope / jumbo phi chuẩn) – hiện cảnh báo rõ.
   - Hiệu suất stack: nhập MTU đường đi (mặc định 1500); payload vượt MTU → tính phân mảnh IPv4 (mỗi mảnh có header, offset bội 8) hoặc
     "rớt – ICMP Packet Too Big" với IPv6/DF; hiện MTU tối đa và MSS gợi ý cho stack đang chọn (MTU − overhead tunnel, MSS = MTU − IP − TCP).
   - Kịch bản "Cổng khai báo tốc độ" (vd cổng 1G khai báo 150M): chọn công nghệ (EoS SDH VCAT / OTN / gói-policer) → container gợi ý (dùng
     TMUX: VC-4-1v, VC-3-3v, VC-12-Xv, ODU0/ODUflex(GFP)…: chọn nhỏ nhất ≥ tốc độ khai báo), thông lượng TCP thực theo MTU/MSS, cỡ
     buffer/CBS gợi ý ≈ CIR × RTT (nhập RTT), cảnh báo: OTN không cắt dưới ODU0/1,25G ở lớp ODU; policer/shaper là giới hạn mềm.
   Phần giải thích mục đích máy tính rõ ràng ở đầu trang (3 câu).

## GD9 — FlexE (file mới `data/transport-flexe.js`, family `flexe`) — OIF FlexE IA 2.2 (OIF-FLEXE-02.2, 10/2021), G.709 (06/2020) §17.11–17.12

Nguồn text (scratchpad flexe/): `OIF-FLEXE-02.2.txt` (bản chính, 61 trang), `OIF-FLEXE-02.0.txt` (đối chiếu); PDF cùng tên để render hình
(Hình 24/25 khung overhead: vị trí bit chỉ đọc chắc được bằng ảnh). G.709 2020: scratchpad g709new/g709_2020.txt (§17.11, §17.12, Bảng 7-2/7-3/7-9).
Mục nào không đọc chắc → CHƯA XÁC MINH, đừng đoán.

Số liệu orchestrator đã tính (kiểm lại):
- Dòng 66B trên 100GBASE-R (trừ AM 1/16K): 103 125 000 × 16383/16384 ≈ 103 118 705,750 kbit/s = tốc độ FlexE instance 100G.
- Khung overhead FlexE (một instance 100G): 8 khối OH, mỗi khối OH cách nhau 20 × 1023 khối dữ liệu → 8 × (1 + 20 460) khối 66 bit;
  chu kỳ ≈ 104,767 µs (IA §6.9: "104.77 µs"). Đa khung: 32 khung OH (OMF) – kiểm lại theo Hình 25.
- Khe lịch (calendar slot) 5G ≈ 103 118 705,750 × 20460/20461 / 20 ≈ 5 155 683,299 kbit/s.

### Frame (TFRAMES), family `flexe`, category "FlexE"
| id | Lưới | Ghi chú |
| --- | --- | --- |
| `flexe-inst100` | 8 hàng × 20 461 cột, cellBits 66 (ô = một khối 64B/66B) | mỗi hàng = 1 khối OH (cột 1) + 1023 lần lặp lịch 20 khe (cột 2–20 461, dùng rect.step/children lặp theo khe 0–19 nếu schema cho phép, không thì một vùng payload + desc). Cột 1 hàng 1–8: khối OH #1–#8 với bitFields đủ 66 bit (SH 2 bit + 0x4B + C/OMF/RPF/Res/Group number/0x5/0x000_0000 ở khối 1; FlexE Map, instance number, Client calendar A/B, CR/CA, CRC-16 ở khối 2–3; management channel section/shim-to-shim, SMC ở khối 4–8). Thứ tự bit theo Hình 25 (render ảnh). periodUs/rateKbps theo số trên. multiframe 32 (OMF) – note: FlexE Map, Client calendar A/B trải theo đa khung |
| `flexe-pad` (tuỳ chọn, nếu đủ nguồn) | 1 × 66 bit | khối P1/P2 (Hình 15) và khối OH instance không trang bị (Hình 16) – có thể gộp làm vùng mô tả trong khung trên thay vì khung riêng |

### Unit (TMUX), family `flexe`
| id | kind | rateKbps | accepts |
| --- | --- | --- | --- |
| `flexe-client-10g`, `-25g`, `-40g`, `-50g`, `-100g`, `-150g`, `-200g`, `-300g`, `-400g` | client | MAC × 66/64 (vd 10G → 10 312 500) | — (điểm đầu); IA §5.2.1: tốc độ client 10, 40, m × 25 Gb/s |
| `flexe-inst100` | flexe | 103 118 705,750 | TS pool: `tribSlots` n = 20, kbps = khe 5G; slots = 2/5/8/10/20 cho client 10/25/40/50/100G (fit "le" vì client đã thích ứng tốc độ bằng xoá idle ~0,011 %) |
| `flexe-grp-2x100`, `flexe-grp-4x100` (hoặc theo PHY: `flexe-grp-200g` = 1 × 200GBASE-R, `flexe-grp-400g` = 1 × 400GBASE-R) | flexe | n × instance | lịch logic 20n khe: `tribSlots` n = 20n; client > 100G (150/200/300/400G) chỉ vào được nhóm đủ lớn. Nếu mô hình "nhóm chứa instance" cần UI mới thì dùng lịch phẳng 20n và mô tả phân bổ sub-calendar trong desc |
| `100gbase-r-flexe`, `200gbase-r-flexe`, `400gbase-r-flexe` (PHY) | phy | tốc độ PHY | tuỳ chọn: PHY mang 1/2/4 instance (pad P1/P2 trên 200/400G) – chỉ thêm nếu lab hiển thị được, không thì đưa vào desc nhóm |

FlexE qua OTN (G.709 §17.11, §17.12, IA §8): mô tả 3 kiểu – unaware (cả PHY như Ethernet thường → ODU4/ODUflex), termination (từng client → ODUflex IMP, §17.11; client = s × 5G ...), aware (instance bỏ khe "unavailable" → ODUflex, tốc độ 103 125 000 × 240/238 × n/20 kbit/s, §17.12). GD9 thêm unit `oduflex-flexe-aware` (vài n tiêu biểu, vd n = 10, 15, 20) nếu khớp Bảng 7-2/7-9 và vào được lab OTN; phần ODUflex(IMP) cho client Ethernet/FlexE để GD10.

### Lab
`flexe` (mới): roots = các nhóm; palette = client. Điểm học: client chiếm số khe 5G, khe trống, client lớn hơn 100G trải qua nhiều instance, giới hạn 25G granularity (gom 5 khe). Lab OTN: palette thêm `oduflex-flexe-aware` nếu có.

### Schema / validator (orchestrator đã thêm)
FAMILIES += `flexe`; UNIT_KINDS += `flexe`, `phy`. cellBits 66 hợp lệ (số nguyên > 0).

## GD7 — OTUCn + FlexO (file mới `data/transport-b100g.js`) — G.709 (06/2020), G.709.1 (03/2024)

Nguồn text (scratchpad g709new/): `g709_2020_part.txt` (trích từ 10 MB đầu của PDF 15 MB — đủ §11–§15, §19–20 cần thì kiểm; lỗi font nhẹ "ȝs" = µs),
`g7091.txt` (G.709.1 trọn). Trích số mục theo hai bản này. Nếu mục cần thiết không có trong bản dở → ghi CHƯA XÁC MINH, đừng đoán.

Tốc độ (orchestrator đã tính, khớp text): OTUC = ODUC = 239/226 × 99 532 800 ≈ 105 258 138,053 kbit/s (không FEC trong OTUC — FEC ở giao diện FlexO);
OPUC payload = 238/226 × 99 532 800 ≈ 104 817 727,434 (khớp "n × 104 817 727.434 kbit/s (OPUCn Payload)"); TS 5G = OPUC/20 ≈ 5 240 886,372;
khung OTUC 4 × 3824 byte, chu kỳ ≈ 1,1626 µs; FlexO-n = n × 491384/462961 × 99 532 800 ≈ n × 105 643 510,782 (= 4112/4097 × OTUC, G.709.1 Bảng 8-1);
khung FlexO 128 × 5140 bit, chu kỳ ≈ 6,228 µs, đa khung 8 (MFAS 3 bit thấp).
Tỉ lệ ODUk / TS 5G: ODU0 0,24; ODU1 0,48; ODU2 1,92; ODU2e 1,98; ODU3 7,69; ODU4 20,00 → số TS theo bảng chuẩn (ODU0/ODU1 1 TS "không lấp đầy khe").

### Unit (TMUX), family `otn`
| id | kind | rateKbps | accepts |
| --- | --- | --- | --- |
| `opuc1` / `opuc2` / `opuc4` | opu | n × OPUC | TS: `tribSlots` n = 20n, `maxPorts` = 10n (§20, NOTE 3 §7.4), kbps = TS 5G; slots theo chuẩn cho odu0, odu1, odu2, odu2e, odu3, odu4, oduflex-* (GMP) |
| `oduc1` / `oduc2` / `oduc4` | odu | n × ODUC | 1×opucN + ODUC OH (+ OPUC OH) |
| `otuc1` / `otuc2` / `otuc4` | otu | n × OTUC (= ODUCn) | 1×oducN + OTUC OH (overhead.kbps = 0 hoặc đúng theo chuẩn — OTUC không FEC; FA/OTUC OH nằm ở hàng 1 cột 1–14 của mỗi lát) |
| `flexo-1` / `flexo-2` / `flexo-4` | otu (hoặc kind mới nếu cần, báo orchestrator) | n × FlexO | 1×otucN BMP (G.709.1 §10.1), overhead = AM + EOH + BOH + fixed stuff (tỉ lệ 4112/4097; tốc độ FlexO-n KHÔNG gồm FEC – G.709.1 §7.1, Bảng 8-1; sửa theo transport-expert) |

### Frame (TFRAMES), family `otn`, category "OTUCn / FlexO"
| id | Lưới | Ghi chú |
| --- | --- | --- |
| `otuc` | 4 × 3824 byte (một lát OTUC) | FA OH, OTUC OH (SM, GCC0, RES cột 13–14 – OTUCn không có OSMC, Hình 15-12), ODUC OH, OPUC OH (PSI, OMFI, TSOH/JC cho TS 5G), payload 3808 cột; không có vùng FEC. Desc: OTUCn = n lát OTUC ghép xen (theo chuẩn), OH lát #1 khác các lát #2..n ở đâu. unit `otuc1` |
| `opuc-ts` | 4 × 3810 (cột 15–3824) | OPUC 20 TS 5G: bố cục TS theo chuẩn (190,4 cột/TS — nếu không biểu diễn chính xác bằng rect thì mô tả trong desc, không vẽ sai) |
| `flexo` | 128 × 5140 bit (cellBits 1) | AM hàng 1 cột 1–480, EOH 481–960, BOH 961–1280, payload; bitFields BOH/EOH chính theo G.709.1 §9; đa khung 8. unit `flexo-1` |

### Lab
`otn`: roots thêm `otuc1`, `otuc2`, `otuc4`, `flexo-1`, `flexo-2`, `flexo-4`; palette thêm `odu4` (chưa có). Điểm học: ODU0/ODU1 tốn trọn 1 TS 5G;
OTUC4 chở 4 ODU4 hoặc 40 ODU2…; FlexO thêm FEC/AM bên ngoài OTUCn.

## GD5 — ODUflex(GFP) + Ethernet GFP-F vào OTN (thêm vào `data/transport-otn.js`) — G.709 (02/2012) §7, §12.2.5, §17.4, §19; Bảng 7-8, 7-9

ODUflex(GFP) = n × ODUk.ts (Bảng 7-8): ODU2.ts = 1 249 177,230; ODU3.ts = 1 254 470,354; ODU4.ts = 1 301 467,133 kbit/s
(n 1–8 dùng ODU2.ts, 9–32 ODU3.ts, 33–80 ODU4.ts). OPUflex = ODUflex × 238/239, chở GFP-F (PT 0x05).
Số TS: Bảng 7-9 dòng ODUflex(GFP) = n / n / n ở OPU2/3/4 (công thức Ceiling ở NOTE 1–3 chỉ cho ODUflex(CBR)); Phụ lục XI.1: ODUflex co giãn phải chiếm cùng số TS trên mọi tuyến HO.

### Unit (TMUX), family `otn` trừ khi ghi khác

| id | kind | rateKbps | accepts | Vào OPU (slots) |
| --- | --- | --- | --- | --- |
| `eth-10g-gfpf` | client (family sdh như eth-1g-gfpf, đặt trong transport-eos.js) | 10000000 | — | — |
| `eth-40g-gfpf` | client (như trên) | 40000000 | — | — |
| `oduflex-gfp-1` | odu, leafOk | 1 × ODU2.ts | 1×eth-1g-gfpf GFP-F `fit`, carriedKbps ×1526/1538, overhead kbps = ODU OH | OPU2 1, OPU3 1, OPU4 1 |
| `oduflex-gfp-8` | odu, leafOk | 8 × ODU2.ts | 1×eth-10g-gfpf | OPU2 8, OPU3 8, OPU4 8 |
| `oduflex-gfp-32` | odu, leafOk | 32 × ODU3.ts | 1×eth-40g-gfpf | OPU3 32, OPU4 32 (không vào OPU2) |

Thêm phương án ánh xạ trực tiếp GFP-F (PT 0x05, §17.4): `opu2` ← 1×eth-10g-gfpf `fit` (so sánh: 10GBASE-R CBR
không vừa OPU2, khung MAC qua GFP-F thì vừa); `opu3` ← 1×eth-40g-gfpf `fit`.
Kiểm trước (orchestrator): tỉ lệ TS danh định g1/g8/g32 trong OPU2 = 1,00/8,00/32,13; OPU3 = 1,00/7,96/31,99; OPU4 = 0,96/7,68/30,84
→ theo tốc độ chỉ cần 1/8/31 ở OPU4, nhưng chuẩn giữ n TS (Bảng 7-9) — điểm học. (Sửa 2026-10-12: bản đầu catalog ghi nhầm 31, transport-expert phản bác đúng.) Desc nêu HAO (G.7044) thay đổi n không gián đoạn — chỉ mô tả.

### Lab
`otn`: palette thêm `eth-1g-gfpf`, `eth-10g-gfpf`, `eth-40g-gfpf`, `oduflex-gfp-1`, `oduflex-gfp-8`, `oduflex-gfp-32`.
Điểm học: 10GbE CBR (10gbe) → chỉ OTU2e/ODU2e; 10GbE khung MAC (GFP-F) → OPU2 trực tiếp hoặc ODUflex(GFP) 8 TS;
ODUflex(GFP) 32 TS vẫn chiếm 32 TS ở OPU4 dù theo tốc độ chỉ cần ~30,84 (khác ODU3 chiếm 31 TS).

### Tồn đọng
- UI: "Đóng gói từng bước" có chuỗi Ethernet → GFP-F → VCG (SDH) và → ODUflex(GFP)/OPUk (OTN); hộp rỗng do người dùng tạo
  cũng nhận được khi thả đơn vị thường.
- Dữ liệu cũ còn `// CẦN KIỂM`: transport-sdh.js (ô X/Δ hàng 1 và hàng 3 RSOH, phân bổ X hàng 1 STM-N — đối chiếu G.707 01/2007
  Hình 9-6/9-7, bản text có ở scratchpad g707/g707.txt); headers-l2.js XID 0xAF/0xBF (IEEE 802.2 §5.4 — reviewer).

## GD4 — Ethernet qua SDH: VCAT/LCAS (file mới `data/transport-eos.js`) — G.707 §11.2–11.4, G.7042, G.7041

GFP-F (khung) nằm ở mảng IP (`data/headers-gfp.js`, xem protocol-catalog.md). Ở đây là phần truyền dẫn:
ghép chuỗi ẢO — các VC thành viên của một VCG đi **độc lập** qua mạng (mỗi thành viên một AU-4/TU-3/TU-12
bất kỳ, không cần liền kề), đầu thu bù trễ vi sai nhờ MFI và sắp lại theo SQ.

### Unit (TMUX), family `sdh`

| id | kind | rateKbps | members | accepts |
| --- | --- | --- | --- | --- |
| `eth-10m-gfpf` | client | 10000 | — | — (Ethernet 10 Mbit/s, chỉ khung MAC qua GFP-F) |
| `eth-100m-gfpf` | client | 100000 | — | — |
| `eth-1g-gfpf` | client | 1000000 | — | — |
| `vc-12-5v` | vcg | 5 × 2176 | 5 × vc-12 (payloadOf c-12) | 1×eth-10m-gfpf GFP-F `fit`, `carriedKbps` |
| `vc-12-46v` | vcg | 46 × 2176 | 46 × vc-12 | 1×eth-100m-gfpf `fit`, `carriedKbps` |
| `vc-3-2v` | vcg | 2 × 48384 | 2 × vc-3 (payloadOf c-3) | KHÔNG nhận eth-100m-gfpf ở tốc độ đường dây (96 768 < 99 220) — không có accepts, desc giải thích (thực tế dùng được khi chấp nhận giới hạn tốc độ) |
| `vc-3-21v` | vcg | 21 × 48384 | 21 × vc-3 | 1×eth-1g-gfpf |
| `vc-4-7v` | vcg | 7 × 149760 | 7 × vc-4 (payloadOf c-4) | 1×eth-1g-gfpf |

`carriedKbps` cho Ethernet qua GFP-F = tốc độ × 1526 / 1538 (khung 1518 B: bỏ preamble+SFD 8 B và IFG 12 B,
thêm core header 4 + payload header 4; không pFCS) — ghi công thức trong note. Chỉ tốc độ đường dây
khung lớn nhất; khung nhỏ cần ít hơn (64 B: 72/84).
VCG không dùng `accepts` để nằm trong cây: lab rải `members.count` thành viên `members.of` vào các vị trí trống
(AU-4/TU-3/TU-12) của khung đích; dung lượng VCG = count × tốc độ `payloadOf`.

### Frame (TFRAMES), family `sdh`, category "VCAT/LCAS"

| id | Lưới | Chu kỳ | Ghi chú |
| --- | --- | --- | --- |
| `vcat-h4` | 16 hàng × 1 byte (mỗi hàng = byte H4 của một khung VC-4/VC-3 trong đa khung 16) | 16 × 125 = 2000 µs | HO VCAT/LCAS: bit 5–8 MFI-1 (0–15); bit 1–4 theo MFI-1: MFI-2 MSB/LSB, CTRL, GID, CRC-8, MST, RS-Ack, SQ MSB/LSB, dự trữ (G.707 §11.2 Bảng 11-1 không LCAS / §11.2.1 Bảng 11-2 có LCAS, Bảng 11-3 MST; LCAS G.7042). `multiframe` 16 không cần — mỗi hàng đã là một khung; desc nêu đa khung lớn 4096 × 16 (512 ms) |
| `vcat-k4` | 32 hàng × 1 bit (bit 2 của K4 qua 32 đa khung VC-12 500 µs) | 32 × 500 = 16000 µs | LO VCAT/LCAS: MFI 5 bit, SQ 6 bit, CTRL 4, GID 1, RS-Ack, MST, CRC-3 theo vị trí bit (G.707 §11.4 Hình 11-9/11-10, Bảng 11-5) |

### Lab

`sdh`: palette thêm `eth-10m-gfpf`, `eth-100m-gfpf`, `eth-1g-gfpf`, `vc-12-5v`, `vc-12-46v`, `vc-3-2v`, `vc-3-21v`, `vc-4-7v`.
Điểm học: thả GbE vào STM-4 → từ chối "VC-4-7v cần 7 VC-4, STM-4 chỉ có 4; VC-3-21v cần 21 VC-3, STM-4 có 12";
vào STM-16 → 7 thành viên rải vào 7 AU-4 trống bất kỳ, nhãn VCG#n·SQ k; gỡ một thành viên → (LCAS) dung lượng giảm,
hiện còn đủ/không đủ cho client.

### Tồn đọng GD3 (làm kèm)
- `transport-otn.js`: bitFields OMFI (bit 1 = 0, bit 2–8 đếm 0–79, §19.4.4) ở khung otu4 (cột 16 hàng 4 khi PT 21 — hiện ghi RES/OMFI).
- UI: ô chọn khung trong đa khung > 32 khung → bộ chọn gọn (ô số + trước/sau + danh sách khung có nghĩa riêng);
  trạng thái thu gọn trong bể TS khoá theo id ổn định chứ không theo vị trí.

## GD3 — OTN (file mới `data/transport-otn.js`; sửa nhỏ `data/transport-sdh.js`) — ITU-T G.709

Chuỗi: client → OPUk (ánh xạ) → ODUk (+ ODU OH) → OTUk (+ FA/OTU OH + FEC). Khung OTUk luôn 4 × 4080 byte:
cột 1–14 OH (hàng 1: FA OH cột 1–7, OTU OH cột 8–14; hàng 2–4: ODU OH), cột 15–16 OPU OH, cột 17–3824
OPU payload (3808 cột), cột 3825–4080 FEC RS(255,239) (256 cột). Tỉ lệ: OPUk payload : ODUk : OTUk =
3808 : 3824 : 4080 = 238 : 239 : 255. Tốc độ ghi bằng biểu thức (vd `255 / 237 * 9953280`), không làm tròn.

### Unit (TMUX) — theo tốc độ (rateKbps), family `otn`

| id | kind | rateKbps (biểu thức) | accepts |
| --- | --- | --- | --- |
| `1gbe` | client | 1250000 | — (1000BASE-X 8B/10B) |
| `10gbe` | client | 10312500 | — (10GBASE-R 64B/66B) |
| `40gbe` | client | 41250000 | — |
| `100gbe` | client | 103125000 | — |
| `fc-800` | client | 8500000 | — (Fibre Channel 8GFC) |
| `opu0` | opu | 238/239 × 1244160 | 1×1gbe GMP, `fit: "le"`, `carriedKbps` 1171875 (TTT 15/16) |
| `odu0` | odu | 1244160 | 1×opu0 + OH (kbps = hiệu) · `leafOk` |
| `opu1` | opu | 2488320 | 1×stm-16 AMP `fit: "le"` · hoặc TS: `tribSlots` n 2 (PT 20), odu0 `slots` 1 AMP |
| `odu1` / `otu1` | odu / otu | 239/238 × opu1 / 255/239 × odu1 | 1×cấp dưới + OH (otu: OH = 256 cột FEC; FA/OTU OH nằm sẵn ở hàng 1 cột 1–14 của khung ODU) · odu `leafOk` |
| `opu2` | opu | 238/237 × 9953280 | 1×stm-64 AMP/BMP `fit` · hoặc TS n 8 (PT 21): odu0 1 GMP, odu1 2 AMP, oduflex-fc800 7 GMP |
| `odu2` / `otu2` | | 239/238 × / 255/239 × | như trên |
| `opu2e` | opu | 238/237 × 10312500 | 1×10gbe BMP `fit` (G.709 §17.2.4, Bảng 7-2/7-3; chỉ khung OTU2e nằm ngoài G.709 — G.Sup43, IaDI) |
| `odu2e` / `otu2e` | | | như trên |
| `opu3` | opu | 238/236 × 39813120 | 1×stm-256 AMP `fit` · 1×40gbe GMP `fit`, `carriedKbps` = 41250000 × 64/66 × 1027/1024 · TS n 32: odu0 1, odu1 2 AMP, odu2 8 AMP, odu2e 9 GMP, oduflex-fc800 7 GMP |
| `odu3` / `otu3` | | | |
| `opu4` | opu | 238/227 × 99532800 | 1×100gbe GMP `fit` · TS n 80 (dung lượng TS tính trên 3800 cột, 8 cột fixed stuff 3817–3824): odu0 1, odu1 2, odu2 8, odu2e 8, odu3 31, oduflex-fc800 7 (đều GMP) |
| `odu4` / `otu4` | | | |
| `oduflex-fc800` | odu | 239/238 × 8500000 | 1×fc-800 BMP (ODUflex(CBR): OPUflex = tốc độ client) · `leafOk` |

`stm-16`, `stm-64`, `stm-256` (transport-sdh.js): thêm `leafOk: true` để dùng làm client OTN.
Kiểm chứng trước (orchestrator): ODU1/TS OPU2 = 1,99996; ODU2/TS OPU3 = 7,9997; ODU2e/TS OPU3 = 8,29 → 9;
ODU3/TS OPU4 = 30,97 → 31; FC-800 ODUflex/TS = 6,83 (OPU2), 6,56 (OPU4) → 7.

### Frame (TFRAMES), family `otn`

| id | category | Lưới | Chu kỳ | Ghi chú |
| --- | --- | --- | --- | --- |
| `otu2` | Khung OTUk | 4×4080 byte | 4·4080·8·1000 / rate | Chi tiết từng byte (OPU OH kiểu AMP; otu4 dùng biến thể GMP): FAS (OA1×3 0xF6, OA2×3 0x28), MFAS (đa khung 256), SM (TTI/BIP-8/byte 3 bitFields BEI/BIAE·BDI·IAE·RES), GCC0, OTU RES/OSMC theo bản G.709 đang trích; ODU OH (G.709 06/2020 Hình 15-17): RES, PM&TCM, EXP (hàng 2 cột 4, 14; hàng 3 cột 13–14), TCM1–6, PM, GCC1/2, APS/PCC, RES; PM byte 3 bitFields; OPU OH chung (JC/RES, PSI, NJO); payload; FEC. `multiframe` 256 (TTI 64 byte, PSI 256). unit `otu2` |
| `otu1`, `otu2e`, `otu3`, `otu4` | Khung OTUk | 4×4080 | theo tốc độ | Sinh bằng hàm cùng bố cục `otu2`, đổi chu kỳ/tốc độ/ghi chú (OTU4: FEC bắt buộc §11.1, OPU OH kiểu GMP; OTU2e: G.Sup43, OPU2e BMP PT 0x03) |
| `opu1-amp` | Ánh xạ vào OPU | 4×3810 (cột 15–3824) | = OTU1 | OPU1 chở STM-16 AMP (§17.2): JC hàng 1–3 cột 16, NJO hàng 4 cột 16, PJO hàng 4 cột 17, PSI; bitFields JC; không gán `unit` (unit opu1 = chỉ payload) — unit `opu1`.frame trỏ tới |
| `opu2-ts` | Ánh xạ vào OPU | 4×3810 | = OTU2 | OPU2 PT 21, 8 TS 1,25G ghép xen theo cột (step 8 từ cột 17); OH JC theo TS xoay vòng MFAS mod 8 (`multiframe` 8, `perFrame`), PSI (PT + MSI), OMFI không dùng ở OPU2 |
| `opu4-100ge` | Ánh xạ vào OPU | 4×3810 | = OTU4 | OPU4 chở 100GbE GMP (§17.7.5): JC1–JC6 ở hàng 1–3 cột 15–16, PSI, payload 3800 cột + 8 cột fixed stuff 3817–3824 |

### Lab (TLABS)

- `otn`: "Ghép kênh OTN", family otn, roots `otu1`, `otu2`, `otu2e`, `otu3`, `otu4`; palette `1gbe`, `stm-16`,
  `fc-800`, `10gbe`, `stm-64`, `40gbe`, `stm-256`, `100gbe`, `odu0`, `odu1`, `oduflex-fc800`, `odu2`, `odu2e`, `odu3`.
- Điểm học chính: trộn ODU0/ODU1/ODU2/ODUflex trong cùng OPU theo tributary slot; từ chối có giải thích
  (vd "ODU2e cần 9 TS trong OPU3, còn 6 TS trống"; "10GbE không vào OPU2 — dùng OTU2e hoặc ODU2e");
  thấy vì sao 40GbE phải transcode mới vừa OPU3.

## GD2 — PDH + ánh xạ PDH → SDH (file `data/transport-pdh.js`; sửa nhỏ `data/transport-sdh.js`)

### Unit (TMUX) — theo tốc độ (rateKbps), ghép có chèn bit

| id | kind | rateKbps | accepts | leafOk |
| --- | --- | --- | --- | --- |
| `ds0` | client | 64 | — (kênh 64 kbit/s / khe thời gian) | — |
| `e1` | pdh | 2048 | 30×ds0 + 128 kbps (TS0 + TS16 CAS) · hoặc 31×ds0 + 64 kbps (TS0, CCS/không CAS) | có |
| `e2` | pdh | 8448 | 4×e1 + 256 kbps (G.742: FAS, cảnh báo, Cj, cơ hội chèn) | có |
| `e3` | pdh | 34368 | 4×e2 + 576 kbps (G.751) | có |
| `e4` | pdh | 139264 | 4×e3 + 1792 kbps (G.751) | có |

`e1`, `e3`, `e4` HIỆN ĐÃ CÓ trong transport-sdh.js (kind client): **chuyển** định nghĩa sang
transport-pdh.js (giữ nguyên id, rateKbps; đổi kind thành `pdh`, thêm accepts + `leafOk: true`), xoá
bản cũ trong transport-sdh.js. Nạp transport-pdh.js TRƯỚC transport-sdh.js (index.html: frontend lo).
Như vậy lab SDH vẫn thả E1/E3/E4 như cũ (nguyên khối), và có thể mở xem bên trong.

### Frame (TFRAMES), family `pdh` trừ khi ghi khác

| id | category | Lưới | Chu kỳ | Ghi chú |
| --- | --- | --- | --- | --- |
| `e1` | Khung PDH | 1×32 byte | 125 µs | TS0 perFrame FAS (khung chẵn: Si + 0011011) / NFAS (khung lẻ: Si, 1, A, Sa4–Sa8); đa khung CRC-4 16 khung (Si = C1–C4 / MFAS 001011 + E); TS16 CAS (khung 0: 0000 X Y X X; khung 1–15: abcd của 2 kênh); TS1–15, TS17–31 |
| `e2` | Khung PDH | 4×212 bit | 848000/8448 µs | G.742: FAS 1111010000, A, N, bit nhánh ghép xen (step 4), Cj1–Cj3, cơ hội chèn |
| `e3` | Khung PDH | 4×384 bit | 1536000/34368 µs | G.751 §1.4 Bảng 1: FAS 1111010000, A, N, Cj, cơ hội chèn |
| `e4` | Khung PDH | 6×488 bit | 2928000/139264 µs | G.751 §1.5 Bảng 2: FAS 111110100000, A, N×3, Cj1–Cj5, cơ hội chèn |
| `vc-12-e1` | (family sdh) Ánh xạ PDH→SDH | 4×35 byte | 500 µs | VC-12 đa khung chở E1 không đồng bộ (G.707 §10.1.4.1): V5, J2, N2, K4, byte R cố định, C1/C2 (điều khiển chèn), S1/S2 (cơ hội chèn), byte dữ liệu; unit `vc-12` |
| `vc-3-e3` | (family sdh) Ánh xạ PDH→SDH | 9×85 byte | 125 µs | VC-3 chở E3 không đồng bộ (G.707 §10.1.2.2): POH + 3 khung con T1–T3, C1/C2, S1/S2; unit `vc-3` |
| `vc-4-e4` | (family sdh) Ánh xạ PDH→SDH | 9×261 byte | 125 µs | VC-4 chở E4 (G.707 §10.1.1.1): POH + 20 khối/hàng W X Y Y Y X Y Y Z …; unit `vc-4` |

### Lab (TLABS)

- `pdh`: "Ghép kênh PDH", family pdh, roots `e4`, `e3`, `e2`, `e1`; palette `ds0`, `e1`, `e2`, `e3`.
- `sdh`: palette thêm `e2` (để thấy E2 không có đường vào SDH — từ chối có giải thích) và giữ nguyên phần còn lại.

## GD1 — SDH (file `data/transport-sdh.js`)

### Frame (TFRAMES)

| id | category | Lưới (hàng×cột byte) | Chu kỳ | Ghi chú |
| --- | --- | --- | --- | --- |
| `stm-1` | Khung STM-N | 9×270 | 125 µs | Chi tiết từng byte RSOH, AU-4 pointer, MSOH; VC-4 (POH J1…N1 + C-4) với bitFields cho K1, K2, S1, H1/H2 |
| `stm-4` | Khung STM-N | 9×1080 | 125 µs | Mức nhóm (A1 ×12…); sinh bằng hàm từ N |
| `stm-16` | Khung STM-N | 9×4320 | 125 µs | như trên |
| `stm-64` | Khung STM-N | 9×17280 | 125 µs | như trên |
| `stm-256` | Khung STM-N | 9×69120 | 125 µs | như trên |
| `vc-4` | Container bậc cao | 9×261 | 125 µs | POH (1 cột: J1,B3,C2,G1,F2,H4,F3,K3,N1, bitFields cho G1, C2) + C-4 (260 cột) |
| `vc-4-tug3` | Container bậc cao | 9×261 | 125 µs | VC-4 chứa 3×TUG-3: POH + 2 cột fixed stuff + 3 TUG-3 ghép xen (step 3) |
| `tug-3` | Container bậc thấp | 9×86 | 125 µs | 2 cột fixed stuff (NPI đã bỏ khỏi chuẩn) + 7 TUG-2 ghép xen (step 7) |
| `tu-3` | Container bậc thấp | 9×86 | 125 µs | H1/H2/H3 + fixed stuff + VC-3 (9×85 với POH) |
| `tug-2` | Container bậc thấp | 9×12 | 125 µs | 3 TU-12 ghép xen (step 3) |
| `tu-12` | Container bậc thấp | 9×4 | 125 µs | Byte V1/V2/V3/V4 (theo khung trong đa khung 500 µs) + 35 byte VC-12; đa khung 4; bitFields V5 |

Mỗi frame có `unit` trỏ TMUX tương ứng (stm-1…, vc-4, tug-3, tu-3, tug-2, tu-12).

### Unit (TMUX) — kích thước byte/125 µs phải khớp số học

| id | kind | bytesPer125us / rateKbps | accepts |
| --- | --- | --- | --- |
| `e1` | client | 2048 kbps | — |
| `e3` | client | 34368 kbps | — |
| `e4` | client | 139264 kbps | — |
| `c-12` | container | 34 | 1×e1 (asynchronous) |
| `vc-12` | vc | 35 | 1×c-12 + POH 1 (V5,J2,N2,K4 / 500 µs) |
| `tu-12` | tu | 36 | 1×vc-12 + pointer 1 (V1–V4 / 500 µs) |
| `tug-2` | tug | 108 | 3×tu-12 |
| `c-3` | container | 756 | 1×e3 |
| `vc-3` | vc | 765 | 1×c-3 + POH 9 |
| `tu-3` | tu | 774 | 1×vc-3 + pointer 3 (H1–H3) + fixed stuff 6 |
| `tug-3` | tug | 774 | 7×tug-2 + 18 (fixed stuff) · hoặc 1×tu-3 |
| `c-4` | container | 2340 | 1×e4 |
| `vc-4` | vc | 2349 | 1×c-4 + POH 9 · hoặc 3×tug-3 + POH 9 + fixed stuff 18 |
| `au-4` | au | 2358 | 1×vc-4 + pointer 9 |
| `aug-1` | aug | 2358 | 1×au-4 |
| `aug-4` / `aug-16` / `aug-64` / `aug-256` | aug | 4× cấp dưới | 4×aug cấp dưới |
| `stm-1` | stm | 2430 | 1×aug-1 + SOH 72 |
| `stm-4` / `stm-16` / `stm-64` / `stm-256` | stm | 2430×N | 1×aug-N + SOH 72N |

### GD1b — Ghép chuỗi liền kề VC-4-Xc (X = 4, 16, 64, 256) — G.707 §11.1 (con trỏ §8.1.2, §8.1.7)

Byte/125 µs (validator kiểm):

| X | c-4-Xc | vc-4-Xc (= C + POH 9 + FS 9·(X−1)) | au-4-Xc (= VC + pointer 9·X) | = aug-X |
| --- | --- | --- | --- | --- |
| 4 | 9360 | 9396 | 9432 | aug-4 |
| 16 | 37440 | 37584 | 37728 | aug-16 |
| 64 | 149760 | 150336 | 150912 | aug-64 |
| 256 | 599040 | 601344 | 603648 | aug-256 |

- Unit `c-4-4c`, `vc-4-4c`, `au-4-4c` … `au-4-256c` (kind container / vc / au).
- `aug-X` thêm phương án `{ of: "au-4-Xc", count: 1 }` bên cạnh `4×aug cấp dưới`.
- Client lấp đầy C-4-Xc (rateKbps = dung lượng C-4-Xc, khách gói kiểu POS/ATM/GFP):
  `pos-4c` 599040, `pos-16c` 2396160, `10gbase-w` 9584640 (10GBASE-W WAN PHY, IEEE 802.3 cl.50, vào VC-4-64c), `pos-256c` 38338560.
- Frame: `vc-4-4c` (9×1044: POH + 3 cột FS + C-4-4c) và hàm sinh cho 16c/64c/256c (mức nhóm);
  `au-4-xc-ptr` không cần frame riêng — mô tả chỉ thị ghép chuỗi (H1H2 = 1001SS11 11111111) trong desc unit au-4-Xc.
- Lab `sdh`: palette thêm `pos-4c`, `pos-16c`, `10gbase-w`, `pos-256c`, `vc-4-4c`, `vc-4-16c`, `vc-4-64c`.
- Ghép chuỗi ảo (VC-n-Xv, VCAT/LCAS) thuộc giai đoạn "Ethernet qua truyền dẫn", không làm ở đây.

### Lab (TLABS)

`sdh`: roots stm-1…stm-256; palette e1, e3, e4, c-12, vc-12, tu-12, tug-2, c-3, vc-3, tu-3, tug-3, c-4, vc-4, au-4, aug-1, aug-4.

Ghi chú GD7/GD8: G.709 (06/2020) đã bỏ FTFL (§15.8.2.5) và TCM ACT (§15.8.2.2.7); từ GD8 khung OTUk ở transport-otn.js vẽ theo bản 06/2020 (hai byte đó thành EXP), desc giữ một câu lịch sử bản 2012.

## GD14 — Chuyển mạch bảo vệ (phản hồi người dùng 2026-12-23): SNCP, MSP, MS-SPRing, ODUk SNCP — trang `#prot`

Người dùng: "trong truyền dẫn có chuyển mạch bảo vệ với các cơ chế như SNCP, MSP, MSPRing… làm một tab mô phỏng cơ chế chuyển mạch
để dễ hình dung nhất và hiểu rõ cơ chế". Schema: transport-schema.md mục 7. Dữ liệu `data/transport-protect.js` (transport-expert),
giao diện `js/prot-sim.js` (frontend-dev).

Nguồn (tải về scratchpad, ghi phiên bản thật đọc được): ITU-T G.841 (10/1998) + Corr.1 — MSP tuyến tính §7.1 (K1/K2 Bảng 7-1…), MS-SPRing §7.2
(2 sợi/4 sợi, K1/K2 vòng, squelch, Phụ lục A ví dụ), SNCP §8; G.783 (03/2006) — phát hiện defect, chấp nhận K1/K2 sau 3 khung, hold-off/WTR;
G.808.1 (bảo vệ tuyến tính chung: kiểu 1+1/1:n, uni/bi, revertive, SNC/I/N/S); G.873.1 (ODUk linear protection: APS/PCC, mã request,
A/B/D/R) + G.709 (vị trí APS/PCC hàng 4 cột 5–8, MFAS); G.873.2 (ODUk SPRing) chỉ đưa vào bảng so sánh nếu tải được.

### Schemes (TPROT.schemes)
| id | kind | Nội dung |
| --- | --- | --- |
| `sncp-vc` | sncp | SNCP 1+1 VC-n (SNC/I, SNC/N), cầu cố định đầu phát, chọn ở đầu thu, một chiều không APS; mạng mẫu: vòng 4 nút A–B–C–D, luồng A→C đi W qua B, P qua D (bảo vệ luồng trên vòng/ mesh) |
| `msp-1p1` | linear | MSP 1+1 tuyến tính (G.841 §7.1): uni (không cần APS để chọn nhưng vẫn báo K1/K2) và bi (APS); non-revertive mặc định |
| `msp-1n` | linear | MSP 1:n (n ≤ 14), kênh bảo vệ mang extra traffic, revertive, APS bắt buộc; mẫu n = 3 |
| `ms-spring-2f` | ring2f | MS-SPRing 2 sợi: ring switch (bắc cầu + chuyển ở 2 nút kề lỗi → vòng lại), K1/K2 đường ngắn/dài, extra traffic, squelch khi nút hỏng; mẫu 4–6 nút |
| `ms-spring-4f` | ring4f | MS-SPRing 4 sợi: span switch (chỉ sợi W hỏng) và ring switch (cả W và P của nhịp hỏng) |
| `odu-sncp` | linear | ODUk SNC 1+1 / 1:1 (G.873.1): SNC/I, SNC/N, SNC/S; APS/PCC 4 byte (request/state + A B D R, requested signal, bridged signal) |

Bảng `compare`: mọi scheme + hàng: lớp, kiến trúc, kênh APS, dung lượng dùng cho bảo vệ, extra traffic, thời gian, revertive, số nút tối đa, ưu/nhược.
Tuỳ chọn nếu đủ nguồn: ghi chú OLP/OCh quang và G.8032 ERPS trong `pitfalls`/`compare` (không làm scheme riêng).
