// Mảng Truyền dẫn – GD15: preset cho CÔNG CỤ TÍNH Cm (thẻ mới trong #calc) – mọi CBR vào OTN (GMP / AMP / BMP).
// Schema: .claude/skills/transport-frame-spec/references/transport-schema.md, mục 8 "Công cụ tính Cm – TCM".
// Nguồn (đọc nguyên văn, bản PDF tải từ itu.int 2026-12-27):
//   ITU-T G.709/Y.1331 (06/2020): Bảng 7-2/7-3/7-4/7-6/7-7; §17.2 (+ NOTE 2/3), §17.2.1–17.2.4, Bảng 17-1…17-3; §17.7 (công thức 17-1…17-12),
//     §17.7.1 Bảng 17-4, §17.7.1.1 (TTT 1000BASE-X), §17.7.2 Bảng 17-6, §17.7.4 Bảng 17-10 + §17.7.4.1 (TTT 40GBASE-R), §17.7.5 Bảng 17-12,
//     §17.8.2 (FC-1200 TTT 50/51, Hình 17-16), §17.9 Bảng 17-14, §17.13 Bảng 17-16/17-18, §17.13.3 (50GBASE-R 33/34), §19.5 (AMP ODTUjk,
//     Bảng 19-9, NOTE 1), §19.6 (GMP ODTUk.ts), §20.4.3.1/§20.5.1 (GMP ODTUCn.ts), Bảng 15-9 (PT), Annex D Bảng D.1.
//   ITU-T G.7041/Y.1303 (08/2016): §8.1.2 + Hình 8-3 (superblock 8 × 65 bit + CRC-16 = 536 bit; khung GFP-T N × 536 + 64 bit).
// Quy ước: T = period.bits / (period.kbps × (1 + ppmS·1e-6)) ms; ppmS dương = server nhanh. Worst case như công thức 17-3/17-4:
//   cm,min = cm × (1 − ppmC)/(1 + ppmS), cm,max = cm × (1 + ppmC)/(1 − ppmS). File không đọc TMUX/TMAPS lúc nạp.
window.TCM = window.TCM || { presets: [] };

(function () {
  var P = window.TCM.presets;
  var G709 = "ITU-T G.709/Y.1331 (06/2020)";
  var FB = 4 * 3824 * 8;                                     // 122 368 bit / khung ODUk (cột 1–3824)

  // ---------- Tốc độ (kbit/s) – Bảng 7-2 (ODU) / 7-3 (OPU) ----------
  var ODU0 = 1244160, OPU0 = 238 / 239 * ODU0;
  var OPU1 = 2488320, ODU1 = 239 / 238 * 2488320;
  var OPU2 = 238 / 237 * 9953280, ODU2 = 239 / 237 * 9953280;
  var OPU2E = 238 / 237 * 10312500, ODU2E = 239 / 237 * 10312500;
  var OPU3 = 238 / 236 * 39813120, ODU3 = 239 / 236 * 39813120;
  var OPU4 = 238 / 227 * 99532800, ODU4 = 239 / 227 * 99532800;
  var OPUC1 = 238 / 226 * 99532800, ODUC1 = 239 / 226 * 99532800;
  function flex(x) { return 239 / 238 * x; }                // ODUflex(CBR) = 239/238 × tốc độ client (Bảng 7-2)

  var SRV = {
    opu0: { id: "opu0", name: "OPU0", oduName: "ODU0", oduKbps: ODU0, opuKbps: OPU0, ppm: 20 },
    opu1: { id: "opu1", name: "OPU1", oduName: "ODU1", oduKbps: ODU1, opuKbps: OPU1, ppm: 20 },
    opu2: { id: "opu2", name: "OPU2", oduName: "ODU2", oduKbps: ODU2, opuKbps: OPU2, ppm: 20 },
    opu2e: { id: "opu2e", name: "OPU2e", oduName: "ODU2e", oduKbps: ODU2E, opuKbps: OPU2E, ppm: 100 },
    opu3: { id: "opu3", name: "OPU3", oduName: "ODU3", oduKbps: ODU3, opuKbps: OPU3, ppm: 20 },
    opu4: { id: "opu4", name: "OPU4", oduName: "ODU4", oduKbps: ODU4, opuKbps: OPU4, ppm: 20 }
  };
  function per(srv) { return { bits: FB, kbps: srv.oduKbps, label: "1 khung " + srv.oduName }; }
  function flexSrv(id, name, x) { return { id: id, name: "OPUflex (" + name + ")", oduName: "ODUflex (" + name + ")", oduKbps: flex(x), opuKbps: x, ppm: 100,
    note: "OPUflex(CBR) tải = tốc độ client, dung sai = dung sai client, tối đa ±100 ppm (Bảng 7-3); ODUflex = 239/238 × client (Bảng 7-2). BMP: đồng hồ OPUflex lấy từ client." }; }
  function fmt(x) { return String(x).replace(/\B(?=(\d{3})+(?!\d))/g, " "); }   // 212500000 → "212 500 000"
  function push(o) { o.order = P.length + 1; P.push(o); }

  // =====================================================================
  // Ethernet
  // =====================================================================
  var TTT1G = 15 / 16 * 1250000;                              // = 1 171 875 kbit/s (đúng tuyệt đối)
  push({
    id: "1000base-x-opu0", name: "1000BASE-X → OPU0 (GMP, TTT)", group: "Ethernet", method: "GMP", tmap: "gmp-1gbe-opu0",
    client: { id: "1gbe", name: "1000BASE-X (GbE)", lineKbps: 1250000, code: "8B/10B", dataKbps: 1000000, ppm: 100,
      note: "IEEE 802.3 cl. 36: 1 000 Mbit/s dữ liệu × 10/8 (8B/10B) = 1 250 000 kbit/s trên dây, ±100 ppm. Mốc '1,25' đã là tốc độ ĐƯỜNG DÂY (khác 10GBASE-R lấy mốc 10 rồi × 66/64)." },
    transcode: { name: "TTT: 8B/10B → GFP-T 64B/65B (1 superblock / khung GFP-T 75 byte)", ratio: [15, 16], kbps: TTT1G,
      note: "Một superblock = 8 khối 64B/65B, mỗi khối chở 8 ký tự 8B/10B → 64 ký tự × 10 bit = 640 bit trên dây. Superblock = 8 × 65 bit + CRC-16 = 536 bit; thêm core header 4 + payload header 4 byte (không pFCS, không extension) → khung GFP-T = 536 + 64 = 600 bit = 75 byte. 600 / 640 = 15/16. Không dùng 65B_PAD, không GFP Idle, nên luồng GFP-T đồng bộ với client: 15/16 × 1 250 000 ±100 ppm ≈ 1 171 875 kbit/s. Lý do phải nén: 1 250 000 > tải OPU0 1 238 954,31 kbit/s.",
      source: G709 + " §17.7.1.1 ('75-octet GFP-T frame stream … 15/16 × 1 250 000 kbit/s ±100 ppm', 1 superblock/khung, không 65B_PAD, không Idle, không pFCS); ITU-T G.7041 (08/2016) §8.1.2, Hình 8-3 (khung GFP-T dài N × [(65 × 8) + 16] + 8 × 8 bit, N = số superblock)" },
    mappedKbps: TTT1G,
    server: SRV.opu0, period: per(SRV.opu0),
    gmp: { m: 8, P: 15232, word: "1 byte", fsBytes: 0, n: 8, cmBits: 14, cnd: false },
    pt: "0x07", standard: G709 + " §17.7.1, Bảng 17-4 (15/16 × 1 250 000, ±100 ppm, m = 8, n = 8, CnD: No); §17.7.1.1; §17.7 công thức 17-1…17-6; Annex D Bảng D.1 (OPU0 P = 15 232, C8D N/A); Bảng 15-9 (PT 0x07)",
    sample: { ppmC: 120, ppmS: -20, note: "Bài mẫu: client +120 ppm (vượt chuẩn ±100), OPU0 −20 ppm → cm ≈ 14 409,3, Cm xen 14 409/14 410, S = 823/822 (nhỏ nhất 822): sức chứa ĐẠT, chuẩn KHÔNG ĐẠT." },
    note: "cm danh định = 1 171 875 × 98,354 µs / 8 ≈ 14 407,31 byte/khung. Biên ±100/±20 ppm → Cm 14 405…14 410 (luôn ≤ P = 15 232). JC4–JC6 cố định 0 (không cần C1/C8D)."
  });

  var X40 = 1027 / 1024 * 64 / 66 * 41250000;                 // = 40 117 187,5 kbit/s
  push({
    id: "40gbase-r-opu3", name: "40GBASE-R → OPU3 (GMP, TTT 1024B/1027B)", group: "Ethernet", method: "GMP",
    client: { id: "40gbe", name: "40GBASE-R (40GbE)", lineKbps: 41250000, code: "64B/66B", dataKbps: 40000000, ppm: 100,
      note: "IEEE 802.3 cl. 82: 40 Gbit/s × 66/64 = 41 250 000 kbit/s tổng 4 lane PCS, ±100 ppm." },
    transcode: { name: "TTT: 64B/66B → 512B/513B → 1024B/1027B", ratio: [1027, 1056], kbps: X40,
      note: "Gom 8 khối 66B (528 bit) → 1 khối 513B (Annex B), ghép 2 khối 513B → 1 khối 1027B (Annex F): 1027 bit chở 16 khối 66B = 1056 bit trên dây → tỉ lệ 1027/1056; tức 1027/1024 × 40 000 000 = 40 117 187,5 kbit/s ±100 ppm. Lý do: 41 250 000 > tải OPU3 40 150 519,32 kbit/s. Alignment marker PCS lane được chuyển mã cùng (Annex E).",
      source: G709 + " §17.7.4.1 ('1027/1024 × 40 000 000 kbit/s ±100 ppm (40 117 187,500) … 1027/1056 times the bit-rate of the aggregate Ethernet signal'); Annex B, E, F" },
    mappedKbps: X40,
    server: SRV.opu3, period: per(SRV.opu3),
    gmp: { m: 256, P: 476, word: "32 byte", fsBytes: 0, n: 8, cmBits: 14, cnd: true, cndRange: [0, 31] },
    pt: "0x07", standard: G709 + " §17.7.4, Bảng 17-10 (1027/1024 × 64/66 × 41 250 000, ±100 ppm, m = 256, n = 8, CnD: Yes), §17.7.4.1; Annex D Bảng D.1 (OPU3 P = 476, C8D 0…31); Bảng 15-9 (PT 0x07)",
    note: "Từ GMP = 32 byte; 476 từ/khung. cm ≈ 40 117 187,5 × 3,0350 µs / 256 ≈ 475,6 → chỉ dư ≈ 0,4 từ/khung: GMP chạy sát trần (Cm,max = 476 = P)."
  });

  push({
    id: "100gbase-r-opu4", name: "100GBASE-R → OPU4 (GMP, từ 80 byte)", group: "Ethernet", method: "GMP", tmap: "gmp-100gbase-r-opu4",
    client: { id: "100gbe", name: "100GBASE-R (100GbE)", lineKbps: 103125000, code: "64B/66B", dataKbps: 100000000, ppm: 100,
      note: "IEEE 802.3 cl. 82: 100 Gbit/s × 66/64 = 103 125 000 kbit/s tổng 20 lane PCS (kể cả alignment marker), ±100 ppm. Ánh xạ nguyên khối 66B, không chuyển mã." },
    transcode: null, mappedKbps: 103125000,
    server: SRV.opu4, period: per(SRV.opu4),
    gmp: { m: 640, P: 190, word: "80 byte", fsBytes: 32, n: 8, cmBits: 14, cnd: true, cndRange: [0, 79] },
    pt: "0x07", standard: G709 + " §17.7.5, Hình 17-15 (4 × 3800 byte + 4 × 8 FS cột 3817–3824), Bảng 17-12 (103 125 000, ±100 ppm, m = 640, n = 8, CnD: Yes); Annex D Bảng D.1 (OPU4 P = 190, C8D 0…79); Bảng 15-9 (PT 0x07)",
    note: "cm ≈ 103 125 000 × 1,1677 µs / 640 ≈ 188,15 từ 80 byte; Cm 188…189 trên 190. 32 byte FS không bao giờ mang dữ liệu nên P = 15 200 / 80 = 190."
  });

  push({
    id: "10gbase-r-opu2e", name: "10GBASE-R → OPU2e (BMP)", group: "Ethernet", method: "BMP", tmap: "bmp-10gbase-r-opu2e",
    client: { id: "10gbe", name: "10GBASE-R (10GbE LAN PHY)", lineKbps: 10312500, code: "64B/66B", dataKbps: 10000000, ppm: 100,
      note: "IEEE 802.3 cl. 49: 10 Gbit/s × 66/64 = 10 312 500 kbit/s, ±100 ppm. Không vừa OPU2 (9 995 276,96) nên dùng OPU2e ép xung." },
    transcode: null, mappedKbps: 10312500,
    server: SRV.opu2e, period: per(SRV.opu2e),
    amp: { fixedBytes: 15167, nominalBytes: 15168, fsBytes: 64, minBytes: 15168, maxBytes: 15168, locked: true, jc: true },
    pt: "0x03", standard: G709 + " §17.2 (NOTE 3: OPU2e ±100 ppm, không AMP được), §17.2.4, Hình 17-5 (64 FS cột 1905–1920); Bảng 7-3 (OPU2e = 238/237 × 10 312 500 ±100 ppm); Bảng 15-9 (PT 0x03)",
    note: "BMP: OPU2e lấy đồng hồ từ client, mỗi khung luôn đúng 15 232 − 64 = 15 168 byte (= 10 312 500 × 11,767 µs / 8). JC cố định 00, NJO chèn, PJO dữ liệu."
  });

  push({
    id: "25gbase-r-opuflex", name: "25GBASE-R → OPUflex (BMP, khối 66B)", group: "Ethernet", method: "BMP",
    client: { id: "25gbe", name: "25GBASE-R (25GbE)", lineKbps: 25781250, code: "64B/66B", dataKbps: 25000000, ppm: 100,
      note: "IEEE 802.3 cl. 107: 25 Gbit/s × 66/64 = 25 781 250 kbit/s ±100 ppm. Chế độ BASE-R FEC (cl. 74) hoặc RS-FEC (cl. 108) cùng tốc độ dây; bộ ánh xạ sửa lỗi, bỏ FEC, trả lại dòng 66B – trong suốt định thời (§17.13.1)." },
    transcode: null, mappedKbps: 25781250,
    server: flexSrv("oduflex-bmp-25g", "25GBASE-R", 25781250), period: { bits: FB, kbps: flex(25781250), label: "1 khung ODUflex" },
    amp: { fixedBytes: 15232, nominalBytes: 15232, fsBytes: 0, minBytes: 15232, maxBytes: 15232, locked: true, jc: false },
    pt: "0x30", standard: G709 + " §17.13, §17.13.1, Hình 17-23, Bảng 17-16 (25 781 250, ±100 ppm); Bảng 7-2/7-3/7-4 (ODUflex CBR 239/238 × client; chu kỳ 121 856 / client); Bảng 15-9 (PT 0x30)",
    note: "BMP §17.13 không có JC/NJO/PJO (7 byte RES); khối 66B xáo trộn đặt liền, bit đầu sync header ở bit 1/3/5/7. Mỗi khung đúng 15 232 byte."
  });

  push({
    id: "50gbase-r-opuflex", name: "50GBASE-R → OPUflex (BMP, khối 66B)", group: "Ethernet", method: "BMP",
    client: { id: "50gbe", name: "50GBASE-R (50GbE)", lineKbps: 53125000, code: "64B/66B → 256B/257B + RS(544,514)", dataKbps: 50000000, ppm: 100,
      note: "IEEE 802.3cd cl. 133/134: trên dây 53 125 000 kbit/s (một lane, có RS-FEC); PCS 64B/66B có AM = 51 562 500 kbit/s." },
    transcode: { name: "Bỏ RS-FEC + giải mã 257B → 66B (giữ AM)", ratio: [33, 34], kbps: 51562500,
      note: "514/544 (bỏ parity RS(544,514)) × 264/257 (257B → 4 × 66B) = 528/544 = 33/34: 53 125 000 × 33/34 = 51 562 500 kbit/s. ODUflex = 239/238 × 33/34 = 7887/8092 × tốc độ dây.",
      source: G709 + " §17.13.3 ('precise ratio of 33/34 from the 53 125 000 kbit/s … ODUflex rate is 7887/8092 times the physical line rate')" },
    mappedKbps: 51562500,
    server: flexSrv("oduflex-bmp-50g", "50GBASE-R", 51562500), period: { bits: FB, kbps: flex(51562500), label: "1 khung ODUflex" },
    amp: { fixedBytes: 15232, nominalBytes: 15232, fsBytes: 0, minBytes: 15232, maxBytes: 15232, locked: true, jc: false },
    pt: "0x33", standard: G709 + " §17.13, §17.13.3, Bảng 17-16 (51 562 500, ±100 ppm); Bảng 15-9 (PT 0x33)",
    note: "Mỗi khung OPUflex đúng 15 232 byte; chu kỳ khung co giãn theo client."
  });

  [[200, 206250000, 212500000, 16, "0x31", "oduflex-bmp-200g", "8"], [400, 412500000, 425000000, 32, "0x32", "oduflex-bmp-400g", "16"]].forEach(function (r) {
    var g = r[0], X = r[1], Y = r[2];
    push({
      id: g + "gbase-r-opuflex", name: g + "GBASE-R → OPUflex (BMP, khối 66B)", group: "Ethernet", method: "BMP", tmap: g === 400 ? "bmp-400gbase-r-opuflex" : undefined,
      client: { id: g + "gbe", name: g + "GBASE-R (" + g + "GbE)", lineKbps: Y, code: "64B/66B → 256B/257B + RS(544,514) + AM", dataKbps: g * 1000000, ppm: 100,
        note: "IEEE 802.3 cl. 119: Y = " + fmt(Y) + " kbit/s ở giao diện PMA (" + r[6] + " lane PCS × 26 562 500)." },
      transcode: { name: "Bỏ RS-FEC + AM, 257B → 66B, chèn Z = " + r[3] + " khối RC", ratio: [528, 544], kbps: X,
        note: "528/544 × Y (bỏ parity + chuyển mã) × 20479/20480 (bỏ AM) = tín hiệu tham chiếu OTN; chèn " + r[3] + " khối RC (× 20480/20479) → X = 528/544 × Y. Tỉ lệ thực = 528/544.",
        source: G709 + " §17.13.2, Bảng 17-18 (X, Y, Z)" },
      mappedKbps: X,
      server: flexSrv(r[5], g + "GBASE-R", X), period: { bits: FB, kbps: flex(X), label: "1 khung ODUflex" },
      amp: { fixedBytes: 15232, nominalBytes: 15232, fsBytes: 0, minBytes: 15232, maxBytes: 15232, locked: true, jc: false },
      pt: r[4], standard: G709 + " §17.13, §17.13.2, Bảng 17-16/17-18; Bảng 15-9 (PT " + r[4] + ")",
      note: "BMP không bù: mỗi khung đúng 15 232 byte; ±100 ppm chỉ làm co giãn chu kỳ khung."
    });
  });

  // =====================================================================
  // SDH
  // =====================================================================
  [["stm-1", "STM-1", 155520, "0x0A"], ["stm-4", "STM-4", 622080, "0x0B"]].forEach(function (r) {
    push({
      id: r[0].replace("-", "") + "-opu0", name: r[1] + " → OPU0 (GMP)", group: "SDH", method: "GMP",
      client: { id: r[0], name: r[1], lineKbps: r[2], code: "NRZ xáo trộn (khung SDH)", dataKbps: null, ppm: 20,
        note: "G.707: " + r[1] + " = " + (r[2] / 155520) + " × 155 520 kbit/s. Bảng 17-4 cho ±20 ppm." },
      transcode: null, mappedKbps: r[2],
      server: SRV.opu0, period: per(SRV.opu0),
      gmp: { m: 8, P: 15232, word: "1 byte", fsBytes: 0, n: 1, cmBits: 14, cnd: true, cndRange: [0, 7] },
      pt: r[3], standard: G709 + " §17.7.1, Bảng 17-4 (" + r[1] + ": ±20 ppm, m = 8, n = 1, CnD: Yes); Annex D Bảng D.1 (C1D 0…7); Bảng 15-9 (PT " + r[3] + ")",
      note: "n = 1: JC4–JC6 mang C1D (phần lẻ tính theo BIT) để đầu thu dựng lại đồng hồ SDH đủ mịn cho jitter/wander SDH. Nhiều byte chèn vì client nhỏ hơn OPU0 nhiều."
    });
  });

  [["stm-16", "STM-16", 2488320, SRV.opu1, 0, "§17.2.1, Hình 17-2", "amp-stm16-opu1", "bmp-stm16-opu1"],
   ["stm-64", "STM-64", 9953280, SRV.opu2, 64, "§17.2.2, Hình 17-3 (64 FS cột 1905–1920)", "amp-stm64-opu2", "bmp-stm64-opu2"],
   ["stm-256", "STM-256", 39813120, SRV.opu3, 128, "§17.2.3, Hình 17-4 (128 FS cột 1265–1280 và 2545–2560)", null, null]].forEach(function (r) {
    var nom = 15232 - r[4];
    ["AMP", "BMP"].forEach(function (mth) {
      var amp = mth === "AMP";
      push({
        id: r[0].replace("-", "") + "-" + r[3].id + "-" + mth.toLowerCase(), name: r[1] + " → " + r[3].name + " (" + mth + ")", group: "SDH", method: mth,
        tmap: (amp ? r[6] : r[7]) || undefined,
        client: { id: r[0], name: r[1], lineKbps: r[2], code: "NRZ xáo trộn (khung SDH)", dataKbps: null, ppm: amp ? 45 : 20,
          note: amp ? "AMP chịu tổng lệch 65 ppm giữa client và OPU; OPU ±20 ppm nên client tối đa ±45 ppm (§17.2 NOTE 2) – đây là giới hạn AMP chịu được; tín hiệu STM-N thực tế chỉ lệch ±20 ppm." : "BMP cho client tới ±20 ppm (§17.2); OPU bám client." },
        transcode: null, mappedKbps: r[2],
        server: r[3], period: per(r[3]),
        amp: { fixedBytes: nom - 1, nominalBytes: nom, fsBytes: r[4], minBytes: amp ? nom - 1 : nom, maxBytes: amp ? nom + 1 : nom, locked: !amp, jc: true },
        pt: amp ? "0x02" : "0x03",
        standard: G709 + " §17.2 (NOTE 2), " + r[5] + ", Bảng " + (amp ? "17-1" : "17-2") + "/17-3; Bảng 7-3 (" + r[3].name + " ±20 ppm); Bảng 15-9 (PT " + (amp ? "0x02" : "0x03") + ")",
        note: amp
          ? "Danh định đúng " + fmt(nom) + " byte/khung" + (r[4] ? " (= 15 232 − " + r[4] + " FS) vì " + r[3].name + " = " + (r[3].id === "opu2" ? "238/237" : "238/236") + " × " + r[1] : " vì tải OPU1 = đúng STM-16, không có FS") + ". Khả năng " + fmt(nom - 1) + "…" + fmt(nom + 1) + " byte (JC 11 / 00 / 01); 1 byte/khung ≈ " + (1e6 / nom).toFixed(2).replace(".", ",") + " ppm."
          : "Đồng hồ OPU lấy từ client: mỗi khung luôn " + fmt(nom) + " byte, JC cố định 00. Cùng khung (FS, JC, NJO, PJO) với AMP – chỉ khác nguồn đồng hồ và PT."
      });
    });
  });

  // =====================================================================
  // Fibre Channel
  // =====================================================================
  push({
    id: "fc100-opu0", name: "FC-100 → OPU0 (GMP)", group: "Fibre Channel", method: "GMP",
    client: { name: "FC-100 (1GFC)", lineKbps: 1062500, code: "8B/10B", dataKbps: 850000, ppm: 100,
      note: "1 062 500 kbit/s trên dây (8B/10B → 850 Mbit/s dữ liệu). Nhỏ hơn tải OPU0 nên ánh xạ thẳng, KHÔNG cần TTT như 1000BASE-X." },
    transcode: null, mappedKbps: 1062500,
    server: SRV.opu0, period: per(SRV.opu0),
    gmp: { m: 8, P: 15232, word: "1 byte", fsBytes: 0, n: 8, cmBits: 14, cnd: false },
    pt: "0x0C", standard: G709 + " §17.7.1, Bảng 17-4 (FC-100: 1 062 500, ±100 ppm, m = 8, n = 8, CnD: No), §17.7.1.2; Bảng 15-9 (PT 0x0C)",
    note: "So với 1000BASE-X: cùng OPU0, cùng m, nhưng client nhỏ hơn nên S nhiều hơn (≈ 2 170 byte chèn/khung)."
  });

  push({
    id: "fc200-opu1", name: "FC-200 → OPU1 (GMP, từ 2 byte)", group: "Fibre Channel", method: "GMP",
    client: { name: "FC-200 (2GFC)", lineKbps: 2125000, code: "8B/10B", dataKbps: 1700000, ppm: 100,
      note: "2 125 000 kbit/s trên dây, ±100 ppm (Bảng 17-6)." },
    transcode: null, mappedKbps: 2125000,
    server: SRV.opu1, period: per(SRV.opu1),
    gmp: { m: 16, P: 7616, word: "2 byte", fsBytes: 0, n: 8, cmBits: 14, cnd: true, cndRange: [0, 1] },
    pt: "0x0D", standard: G709 + " §17.7.2, Hình 17-12, Bảng 17-6 (FC-200: 2 125 000, ±100 ppm, m = 16, n = 8, CnD: Yes), §17.7.2.1; Annex D Bảng D.1 (OPU1 P = 7616, C8D 0…1); Bảng 15-9 (PT 0x0D)",
    note: "Từ GMP 2 byte → 7616 vị trí/khung; C8D (0…1) báo nửa từ còn lại."
  });

  [["fc400", "FC-400 (4GFC)", 4250000, "0x0E", null], ["fc800", "FC-800 (8GFC)", 8500000, "0x0F", "oduflex-fc800"]].forEach(function (r) {
    push({
      id: r[0] + "-opuflex", name: r[1].split(" ")[0] + " → OPUflex (BMP)", group: "Fibre Channel", method: "BMP",
      client: { id: r[0] === "fc800" ? "fc-800" : undefined, name: r[1], lineKbps: r[2], code: "8B/10B", dataKbps: r[2] * 0.8, ppm: 100, note: "Bảng 17-14: " + fmt(r[2]) + " kbit/s ±100 ppm." },
      transcode: null, mappedKbps: r[2],
      server: flexSrv(r[4], r[1].split(" ")[0], r[2]), period: { bits: FB, kbps: flex(r[2]), label: "1 khung ODUflex" },
      amp: { fixedBytes: 15231, nominalBytes: 15232, fsBytes: 0, minBytes: 15232, maxBytes: 15232, locked: true, jc: true },
      pt: r[3], standard: G709 + " §17.9, Hình 17-18, Bảng 17-14, §17.9.1; Bảng 7-2/7-3; Bảng 15-9 (PT " + r[3] + ")",
      note: "OPUflex §17.9 vẫn giữ JC/NJO/PJO (JC = 00) cho tương thích bộ tách AMP/BMP chung (NOTE §17.9); mỗi khung đúng 15 232 byte."
    });
  });

  var FC1200 = 10518750;
  push({
    id: "fc1200-opu2e", name: "FC-1200 → OPU2e (TTT 50/51, đồng bộ byte)", group: "Fibre Channel", method: "BMP",
    client: { name: "FC-1200 (10GFC)", lineKbps: FC1200, code: "64B/66B", dataKbps: null, ppm: 100, note: "10 518 750 kbit/s ±100 ppm – lớn hơn OPU2e nên phải nén (§17.8.2)." },
    transcode: { name: "TTT: 8 × 66B → 513B; 8 × 513B + CRC-24 = superblock 516 byte; 17 superblock → khung GFP 8800 byte", ratio: [50, 51], kbps: FC1200 * 50 / 51,
      note: "Khung GFP = 4 core + 4 type + 16 RES + 17 × 516 + 4 pFCS = 8800 byte = 70 400 bit, chở 17 × 8 × 8 = 1088 khối 66B = 71 808 bit → 70 400 / 71 808 = 50/51. Không có GFP Idle nên luồng GFP đồng bộ client: 50/51 × 10 518 750 = 10 312 500 kbit/s ±100 ppm (bằng đúng 10GBASE-R).",
      source: G709 + " §17.8.2 + NOTE 1 ('50/51 rate compression … 10 312 500 kbit/s ±100 ppm'), Hình 17-16/17-17" },
    mappedKbps: FC1200 * 50 / 51,
    server: SRV.opu2e, period: per(SRV.opu2e),
    amp: { fixedBytes: 15168, nominalBytes: 15168, fsBytes: 64, minBytes: 15168, maxBytes: 15168, locked: true, jc: false },
    pt: "0x08", standard: G709 + " §17.8.2, Hình 17-16 (OH cột 15–16 chỉ PSI + RES, 64 FS cột 1905–1920), Hình 17-17; Bảng 15-9 (PT 0x08)",
    note: "Ánh xạ đồng bộ byte (không có JC/NJO/PJO), tính chất như BMP: mỗi khung đúng 15 168 byte GFP; khung GFP 8800 byte vắt qua ranh giới khung OPU2e."
  });

  // =====================================================================
  // ODU vào khe TS (ghép ODU) – period = đa khung TS
  // =====================================================================
  function ts(o) {
    var t = o.ts, srv = o.srv;
    return { id: srv.id, name: o.odtu + " (" + t + " TS " + o.tsName + " của " + srv.name + ")", oduName: srv.oduName, oduKbps: srv.oduKbps, opuKbps: srv.opuKbps,
      tribKbps: o.tribKbps, ppm: 20, note: "Tải " + o.odtu + " = " + o.tribNote + " ±20 ppm (Bảng 7-7), chạy cùng đồng hồ OPU của server." };
  }
  function oduClient(id, name, kbps, ppm, note) { return { id: id, name: name, lineKbps: kbps, code: "khung ODU (đã có FA OH mở rộng)", dataKbps: null, ppm: ppm, note: note }; }

  push({
    id: "odu0-odtu2.1", name: "ODU0 → ODTU2.1 → OPU2 (GMP, 1 TS)", group: "ODU vào khe TS", method: "GMP", tmap: "gmp-odu0-odtu21",
    client: oduClient("odu0", "ODU0", ODU0, 20, "ODU0 1 244 160 kbit/s ±20 ppm (Bảng 7-2)."),
    transcode: null, mappedKbps: ODU0,
    server: ts({ ts: 1, srv: SRV.opu2, odtu: "ODTU2.1", tsName: "1,25G", tribKbps: 476 / 3824 * ODU2, tribNote: "1 × 476/3824 × ODU2 ≈ 1 249 409,620 kbit/s" }),
    period: { bits: 8 * FB, kbps: ODU2, label: "đa khung 8 khung ODU2 (TS 1,25G)", frames: 8 },
    gmp: { m: 8, P: 15232, word: "1 byte (M = 1)", fsBytes: 0, n: 8, cmBits: 14, cnd: false },
    pt: "0x21", standard: G709 + " §19.6, §19.6.1 (ODTU2.M 15 232 nhóm M byte); Bảng 7-6 (đa khung 97,531 µs), Bảng 7-7 (ODTU2.ts); Annex D Bảng D.1 (m = 8 × ts, ODTUk.1: C8D N/A); Bảng 15-9 (PT 0x21)",
    note: "cm danh định = 15 168,000 đúng vì ODU0 / ODTU2.1 = 15 168 / 15 232; Cm 15 167…15 169."
  });

  push({
    id: "odu1-odtu12", name: "ODU1 → ODTU12 → OPU2 (AMP, TS 2,5G)", group: "ODU vào khe TS", method: "AMP",
    client: oduClient("odu1", "ODU1", ODU1, 20, "ODU1 = 239/238 × 2 488 320 ±20 ppm (Bảng 7-2)."),
    transcode: null, mappedKbps: ODU1,
    server: ts({ ts: 1, srv: SRV.opu2, odtu: "ODTU12", tsName: "2,5G", tribKbps: (952 + 1 / 16) / 3824 * ODU2, tribNote: "(952 + 1/16)/3824 × ODU2 ≈ 2 498 983,291 kbit/s" }),
    period: { bits: 4 * FB, kbps: ODU2, label: "đa khung 4 khung ODU2 (TS 2,5G)", frames: 4 },
    amp: { fixedBytes: 15230, nominalBytes: 15232, fsBytes: 0, minBytes: 15230, maxBytes: 15233, locked: false, jc: true,
      justNote: "Bảng 19-9: JC 00 = 0 (NJO chèn, PJO1 + PJO2 dữ liệu → 15 232); 01 = −1 (NJO dữ liệu → 15 233); 11 = +1 (PJO1 chèn → 15 231); 10 = +2 (PJO1 + PJO2 chèn → 15 230). Mỗi đa khung 4 khung có 1 cơ hội chèn (TS 2,5G)." },
    pt: "0x20", standard: G709 + " §19.5 (NOTE 1: ODU1 vào OPU2 chịu −113…+83 ppm), §19.5.1, Hình 19-31A, Bảng 19-9; Bảng 7-7 (ODTU12); Bảng 15-9 (PT 0x20 khi OPU2 dùng TS 2,5G – chỉ AMP; 0x21 khi OPU2 dùng TS 1,25G, ODTU12 chiếm 2 TS)",
    note: "ODU1 đến ≈ 15 231,73 byte / đa khung 4 khung. Khả năng 15 230…15 233 → −113,6…+83,2 ppm so với danh định, khớp NOTE 1 §19.5 (−113 đến +83 ppm). Với TS 1,25G (2 TS, đa khung 8) có 2 cơ hội chèn / 8 khung – tương đương."
  });

  push({
    id: "odu2e-odtu3.9", name: "ODU2e → ODTU3.9 → OPU3 (GMP, 9 TS)", group: "ODU vào khe TS", method: "GMP",
    client: oduClient("odu2e", "ODU2e", ODU2E, 100, "ODU2e = 239/237 × 10 312 500 ±100 ppm (Bảng 7-2)."),
    transcode: null, mappedKbps: ODU2E,
    server: ts({ ts: 9, srv: SRV.opu3, odtu: "ODTU3.9", tsName: "1,25G", tribKbps: 9 * 119 / 3824 * ODU3, tribNote: "9 × 119/3824 × ODU3 ≈ 9 × 1 254 703,729 kbit/s" }),
    period: { bits: 32 * FB, kbps: ODU3, label: "đa khung 32 khung ODU3 (TS 1,25G)", frames: 32 },
    gmp: { m: 72, P: 15232, word: "9 byte (M = 9)", fsBytes: 0, n: 8, cmBits: 14, cnd: true, cndRange: [0, 8] },
    pt: "0x21", standard: G709 + " §19.6, §19.6.2 (ODTU3.M, j = 2e), công thức 19-1a (M = ⌈ODU2e × (1 + 100e-6 + 0,00006) / (ODTU3.1 × (1 − 20e-6))⌉ = ⌈8,290⌉ = 9); Bảng 7-6 (97,119 µs), Bảng 7-7; Annex D Bảng D.1 (m = 8 × ts, C8D ODTUk.9: 0…8); Bảng 15-9 (PT 0x21)",
    note: "Ví dụ ODU ±100 ppm qua GMP: biên rộng hơn ODU0 nhưng vẫn dư chỗ vì 9 TS ≈ 11,29 Gbit/s > ODU2e 10,40 Gbit/s."
  });

  push({
    id: "odu2-odtu4.8", name: "ODU2 → ODTU4.8 → OPU4 (GMP, 8 TS)", group: "ODU vào khe TS", method: "GMP",
    client: oduClient("odu2", "ODU2", ODU2, 20, "ODU2 = 239/237 × 9 953 280 ±20 ppm."),
    transcode: null, mappedKbps: ODU2,
    server: ts({ ts: 8, srv: SRV.opu4, odtu: "ODTU4.8", tsName: "1,25G", tribKbps: 8 * 47.5 / 3824 * ODU4, tribNote: "8 × 47,5/3824 × ODU4 ≈ 8 × 1 301 709,251 kbit/s" }),
    period: { bits: 80 * FB, kbps: ODU4, label: "đa khung 80 khung ODU4 (TS 1,25G)", frames: 80 },
    gmp: { m: 64, P: 15200, word: "8 byte (M = 8)", fsBytes: 0, n: 8, cmBits: 14, cnd: true, cndRange: [0, 7] },
    pt: "0x21", standard: G709 + " §19.6, §19.6.3 (ODTU4.M 15 200 nhóm M byte); Bảng 7-6 (93,416 µs), Bảng 7-7 (ODTU4.ts); Annex D Bảng D.1 (ODTU4.ts P = 15 200, C8D ODTUk.8: 0…7); Bảng 15-9 (PT 0x21)",
    note: "OPU4 có 80 TS 1,25G nên TSOH của mỗi TS chỉ xuất hiện 1 lần trong 80 khung → đa khung 80 khung (§19.1.4); mỗi TS 47,5 cột/khung (vẽ thành 95 cột × 160 hàng, Hình 19-4B), 15 200 byte/đa khung (không tính 8 cột FS của OPU4)."
  });

  push({
    id: "odu2e-odtu4.8", name: "ODU2e → ODTU4.8 → OPU4 (GMP, 8 TS)", group: "ODU vào khe TS", method: "GMP",
    client: oduClient("odu2e", "ODU2e", ODU2E, 100, "ODU2e = 239/237 × 10 312 500 ±100 ppm (Bảng 7-2)."),
    transcode: null, mappedKbps: ODU2E,
    server: ts({ ts: 8, srv: SRV.opu4, odtu: "ODTU4.8", tsName: "1,25G", tribKbps: 8 * 47.5 / 3824 * ODU4, tribNote: "8 × 47,5/3824 × ODU4 ≈ 8 × 1 301 709,251 kbit/s" }),
    period: { bits: 80 * FB, kbps: ODU4, label: "đa khung 80 khung ODU4 (TS 1,25G)", frames: 80 },
    gmp: { m: 64, P: 15200, word: "8 byte (M = 8)", fsBytes: 0, n: 8, cmBits: 14, cnd: true, cndRange: [0, 7] },
    pt: "0x21", standard: G709 + " §19.6, §19.6.3 (ODTU4.M, j = 2e), §19.4 (Cm 14 bit), Bảng 7-9 (ODU2e vào OPU4: 8 TS), công thức 19-1a (M = ⌈ODU2e × (1 + 100e-6 + 0,00006) / (ODTU4.1 × (1 − 20e-6))⌉ = ⌈7,991⌉ = 8); Bảng 7-6 (93,416 µs), Bảng 7-7 (ODTU4.ts); Annex D Bảng D.1 (ODTU4.ts P = 15 200, C8D ODTUk.8: 0…7); Bảng 15-9 (PT 0x21)",
    note: "Bước ghép thứ hai của 10GBASE-R (và là bước GMP duy nhất): 10GBASE-R → OPU2e bằng BMP (§17.2.4), rồi ODU2e → 8 TS của OPU4 bằng GMP (§19.6.3). cm danh định ≈ 15 179,35 từ 8 byte/đa khung trên P = 15 200 (dư ≈ 20,65 từ); ở biên ODU2e ±100 ppm và OPU4 ±20 ppm Cm nằm trong 15 177…15 182."
  });

  push({
    id: "oduflex-fc800-odtu2.7", name: "ODUflex (FC-800) → ODTU2.7 → OPU2 (GMP, 7 TS)", group: "ODU vào khe TS", method: "GMP",
    client: oduClient("oduflex-fc800", "ODUflex (FC-800)", flex(8500000), 100, "ODUflex(CBR) = 239/238 × 8 500 000 ±100 ppm (Bảng 7-2 NOTE 2)."),
    transcode: null, mappedKbps: flex(8500000),
    server: ts({ ts: 7, srv: SRV.opu2, odtu: "ODTU2.7", tsName: "1,25G", tribKbps: 7 * 476 / 3824 * ODU2, tribNote: "7 × 476/3824 × ODU2 ≈ 7 × 1 249 409,620 kbit/s" }),
    period: { bits: 8 * FB, kbps: ODU2, label: "đa khung 8 khung ODU2 (TS 1,25G)", frames: 8 },
    gmp: { m: 56, P: 15232, word: "7 byte (M = 7)", fsBytes: 0, n: 8, cmBits: 14, cnd: true, cndRange: [0, 6] },
    pt: "0x21", standard: G709 + " §19.6, §19.6.1 (j = flex), công thức 19-1a (M = ⌈ODUflex × (1 + 100e-6 + 0,00006) / (ODTU2.1 × (1 − 20e-6))⌉ = ⌈6,833⌉ = 7); Bảng 7-7; Annex D Bảng D.1; Bảng 15-9 (PT 0x21)",
    note: "Hai tầng: FC-800 → OPUflex bằng BMP (preset fc800-opuflex), rồi ODUflex → 7 TS của OPU2 bằng GMP."
  });

  push({
    id: "odu4-odtuc1.20", name: "ODU4 → ODTUC1.20 → OPUC1 (GMP, 20 TS 5G)", group: "ODU vào khe TS", method: "GMP",
    client: oduClient("odu4", "ODU4", ODU4, 20, "ODU4 = 239/227 × 99 532 800 ±20 ppm."),
    transcode: null, mappedKbps: ODU4,
    server: { id: "opuc1", name: "ODTUC1.20 (20 TS 5G của OPUC1)", oduName: "ODUC1", oduKbps: ODUC1, opuKbps: OPUC1, tribKbps: 20 * 190.4 / 3824 * ODUC1, ppm: 20,
      note: "Tải ODTUCn.ts = ts × 190,4/3824 × ODUCn/n ±20 ppm (Bảng 7-7)." },
    period: { bits: 20 * FB, kbps: ODUC1, label: "đa khung 20 khung ODUC1 (TS 5G)", frames: 20 },
    gmp: { m: 2560, P: 952, word: "320 byte (M = 20 từ 16 byte)", fsBytes: 0, n: 8, cmBits: 10, cnd: true },
    pt: "0x22", standard: G709 + " §20.4.3.1 (Cm 10 bit, CRC-6; m = 128 × ts; CnD 18 bit), §20.5.1 (952 nhóm M × 16 byte); Bảng 7-6 (23,251 µs), Bảng 7-7 (ODTUCn.ts); Annex D Bảng D.1 (ODTUCn.ts P = 952); Bảng 15-9 (PT 0x22)",
    note: "Cm chỉ 10 bit vì P = 952 < 1024. ODU4 chiếm 20 TS 5G (104 794 445,8 / 5 240 886,4 ≈ 19,996 → 20) – dư rất ít, Cm,max sát P. Dải ΣC8D: CẦN KIỂM – Bảng D.1 bản 06/2020 in 'ODTUCn.20n: 0 to +320n' và 'ODTUCn.4: 0 to +59' (không theo quy luật 16 × ts − 1), nên không ghi cndRange."
  });
})();
