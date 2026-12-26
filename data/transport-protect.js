// Mảng Truyền dẫn – GD14: chuyển mạch bảo vệ (SNCP VC-n, MSP 1+1, MSP 1:n, MS-SPRing 2 sợi / 4 sợi, ODUk SNCP).
// Schema: .claude/skills/transport-frame-spec/references/transport-schema.md (mục 7 "Chuyển mạch bảo vệ (GD14)") → window.TPROT
// Nguồn (đọc nguyên văn PDF ITU-T, hình Phụ lục render thành ảnh để đọc từng ô K1/K2):
//   ITU-T G.841 (10/1998): §6 (kiểu bảo vệ), §7.1 MSP tuyến tính (K1 Bảng 7-1/7-2, K2 Bảng 7-3, Hình 7-1, quy tắc §7.1.1.2–7.1.1.8,
//     lệnh §7.1.2, ví dụ Bảng 7-4/7-5/7-6), §7.2 MS-SPRing (§7.2.2 mục tiêu 50 ms / 1200 km / 16 nút, §7.2.3 kiến trúc + squelch,
//     §7.2.4 lệnh, K1 Bảng 7-7, K2 Bảng 7-8, Bảng 7-10/7-11, quy tắc §7.2.6), §8 SNCP (Bảng 8-1), Phụ lục B (1+1 tối ưu),
//     Phụ lục I (Hình I.1 span SF 4 sợi, I.2 SF-R một chiều, I.3 SF-R hai chiều, I.4 SD-R, I.5 hỏng nút).
//   ITU-T G.783 (03/2006): §6.2.1.1 dLOS, §6.2.5.1 dLOF, Phụ lục A (AU/TU-AIS, LOP), §11.4.1 MSP (WTR 1–12 phút, 50 ms), §11.4.2/11.4.3 MS-SPRing, §12.1.1.1 SNCP.
//   ITU-T G.806 (02/2012): §6.2.1.3 dUNEQ (Bảng 6-1), §6.2.2.2 dTIM, §6.2.3.1.1 dEXC/dDEG (Bảng 6-4/6-5), §6.2.6.2 dAIS (Bảng 6-9).
//   ITU-T G.798 (12/2017): §6.2.1.2 dLOS-P, §6.2.2.1 dTIM, §6.2.3.4 dDEG, §6.2.5.1/6.2.5.2 dLOF/dLOM, §6.2.6.3.2 dAIS, §8.8 chấp nhận STAT.
//   ITU-T G.808.1 (05/2014): §11.2 lớp con SNC/I, SNC/N, SNC/S; §13 mô hình thời gian T1…T5, Tt; §14 hold-off; §15 WTR.
//   ITU-T G.873.1 (10/2017): §6.2 (Tt ≤ 50 ms, ≤ 1200 km), §7 lệnh, §8 kiến trúc, §9 APS (Hình 9-1, Bảng 9-1/9-2/9-3,
//     §9.2 chấp nhận 3 lần, §9.4 kiểu A B D R, §9.9 SF-P, §9.12 hold-off), Phụ lục I (Hình I.1, I.2, I.4).
//   ITU-T G.873.2 (08/2015) (ODU SRP – chỉ dùng cho ghi chú/so sánh), ITU-T G.709 (06/2020) §15.8.2.4 (vị trí APS/PCC, đã dùng ở GD8).
// Nạp độc lập: không đọc TFRAMES/TMUX lúc nạp (chỉ tham chiếu id khung "stm-1", "stm-16", "vc-4", "vc-12-e1", "otu2").
(function () {
  var G841 = "ITU-T G.841 (10/1998)", G783 = "ITU-T G.783 (03/2006)", G8081 = "ITU-T G.808.1 (05/2014)",
    G8731 = "ITU-T G.873.1 (10/2017)", G806 = "ITU-T G.806 (02/2012)", G798 = "ITU-T G.798 (12/2017)", G8732 = "ITU-T G.873.2 (08/2015)", G709 = "ITU-T G.709/Y.1331 (06/2020)";

  function bin(n, w) { var s = n.toString(2); while (s.length < w) s = "0" + s; return s; }

  // ===================================================================================================
  // Mã chung
  // ===================================================================================================
  // MSP tuyến tính: K1 bit 1–4 (G.841 Bảng 7-1, xếp từ cao xuống thấp; mã 1001/0111/0101/0011 "Unused")
  function linearRequests(lowHigh) {
    var r = [
      { code: "1111", abbr: "LP", name: "Lockout of protection", role: "lockout", origin: "external",
        desc: "Khoá bảo vệ: cấm mọi tín hiệu (kể cả extra traffic) dùng đoạn bảo vệ. Chỉ đi với kênh 0 (null) – Bảng 7-1 Chú thích 2." },
      { code: "1101", abbr: "SF-P", name: "Signal fail trên đoạn bảo vệ (kênh 0)", role: "sfp", origin: "auto", codeShared: true, ch: 0,
        desc: "Không có mã riêng: phát K1 = SF (1101) với số kênh 0 (null, ưu tiên cố định mức cao – Bảng 7-2). Ưu tiên cao hơn mọi yêu cầu khiến tín hiệu thường được chọn từ đoạn bảo vệ, kể cả Forced switch (Bảng 7-1 Chú thích 1). Bộ chọn nhả về W (§7.1.1.7.1–7.1.1.7.3 d). Cầu: 1+1 vốn cố định (§7.1.1.6.1); 1:n một chiều giữ nguyên cầu hiện tại (§7.1.1.6.2); chỉ 1:n hai chiều nhả cầu (§7.1.1.6.3 c)." },
      { code: "1110", abbr: "FS", name: "Forced switch", role: "fs", origin: "external",
        desc: "Chuyển cưỡng bức kênh # sang bảo vệ, thực hiện bất kể W đang SF/SD (cao hơn SF/SD đoạn làm việc); không thực hiện nếu đoạn bảo vệ đang SF. FS kênh 0 = đưa lưu lượng từ P về W (§7.1.2.1 mục 3)." }
    ];
    if (lowHigh) {
      r.push({ code: "1101", abbr: "SF-H", name: "Signal fail high priority", role: "sfh", origin: "auto",
        desc: "Đoạn làm việc # hỏng (TSFprot: LOS, LOF, MS-AIS, dEXC) – kênh được cấu hình ưu tiên cao." });
      r.push({ code: "1100", abbr: "SF-L", name: "Signal fail low priority", role: "sfl", origin: "auto",
        desc: "Như SF-H nhưng kênh cấu hình ưu tiên thấp. Bảng 7-5 dùng mã này cho W1 (1100 0001)." });
      r.push({ code: "1011", abbr: "SD-H", name: "Signal degrade high priority", role: "sdh", origin: "auto",
        desc: "Đoạn # suy giảm (TSD: dDEG – lỗi B2 vượt ngưỡng SD) – ưu tiên cao. SD trên đoạn bảo vệ phát với kênh 0." });
      r.push({ code: "1010", abbr: "SD-L", name: "Signal degrade low priority", role: "sdl", origin: "auto",
        desc: "Như SD-H, ưu tiên thấp. Bảng 7-5 dùng mã này cho W2 (1010 0010)." });
    } else {
      r.push({ code: "1101", abbr: "SF", name: "Signal fail (1+1: chỉ mức cao)", role: "sf", origin: "auto",
        desc: "Đoạn làm việc 1 hỏng (TSFprot). 1+1 chỉ dùng kênh 1 với ưu tiên cố định mức cao (Bảng 7-2); nhận nhầm mã mức thấp 1100 thì coi như 1101." });
      r.push({ code: "1011", abbr: "SD", name: "Signal degrade (1+1: chỉ mức cao)", role: "sd", origin: "auto",
        desc: "Suy giảm (TSD). Với kênh 0 = đoạn bảo vệ suy giảm: Bảng 7-6 phát 1011 0000 và chọn lại W." });
    }
    r.push(
      { code: "1000", abbr: "MS", name: "Manual switch", role: "ms", origin: "external",
        desc: "Chuyển nhân công kênh # sang bảo vệ – chỉ thực hiện khi không đoạn nào (kể cả P) đang SF/SD và không có lệnh ưu tiên bằng/cao hơn." },
      { code: "0110", abbr: "WTR", name: "Wait-to-restore", role: "wtr", origin: "state",
        desc: "Chế độ revertive: W đã hết SF/SD nhưng giữ lưu lượng trên P cho tới hết đồng hồ WTR, rồi về No request (§7.1.1.3)." },
      { code: "0100", abbr: "EXER", name: "Exercise", role: "exer", origin: "external",
        desc: "Thử giao thức K1/K2 mà không chuyển thật: bộ chọn vẫn nhả (§7.1.2.1 mục 5)." },
      { code: "0010", abbr: "RR", name: "Reverse request", role: "rr", origin: "remote",
        desc: "Chỉ ở chế độ hai chiều: đầu kia báo đã nhận yêu cầu và ra lệnh bắc cầu ngược lại cho cùng kênh (§7.1.1.2.1 a). RR nhận được không được đưa vào so sánh ưu tiên (§7.1.1.2.1)." },
      { code: "0001", abbr: "DNR", name: "Do not revert", role: "dnr", origin: "state",
        desc: "Chỉ 1+1 non-revertive: W đã lành nhưng vẫn chọn P; thay thế No request (§7.1.1.3)." },
      { code: "0000", abbr: "NR", name: "No request", role: "nr", origin: "state",
        desc: "Không yêu cầu: K1 kênh 0 (null) hoặc 15 (extra traffic, khi có)." });
    return r;
  }
  // K2 bit 6–8 trên đoạn ghép tuyến tính: G.841 §7.1.1.4 – chỉ dùng cho MS-AIS/MS-RDI (G.707); ví dụ Bảng 7-4…7-6 ghi 000.
  var LINEAR_STATUS = [
    { code: "000", abbr: "—", role: "idle", name: "Không MS-RDI/MS-AIS", desc: "Giá trị trong mọi ví dụ Bảng 7-4…7-6 của G.841 (byte đọc trên đoạn bảo vệ)." },
    { code: "110", abbr: "MS-RDI", role: "rdi", name: "Multiplex section RDI", desc: "Đầu thu báo ngược cho đầu phát rằng đoạn ghép đến nó đang hỏng: phát trong K2 của chiều NGƯỢC LẠI của cùng đoạn làm việc đó (từ nút phát hiện về phía nguồn)." },
    { code: "111", abbr: "MS-AIS", role: "ais", name: "Multiplex section AIS", desc: "Tín hiệu chỉ thị cảnh báo: trạm lặp/thiết bị phía trước chèn toàn 1 vào đoạn ghép." }
  ];
  function linearAps(oneplusone) {
    return {
      channel: "K1/K2 (APS đoạn ghép)", where: "K1/K2 trong MSOH của đoạn BẢO VỆ, hàng 5 cột 4 và 7 của STM-1 (STM-N: chỉ STM-1 thứ nhất mang K1/K2)",
      frame: "stm-1", acceptFrames: 3, framePeriodUs: 125,
      bytes: [
        { abbr: "K1", fields: [
          { name: "Request type", abbr: "Req", bits: 4, field: "request", desc: "Loại yêu cầu (Bảng 7-1), xếp ưu tiên từ 1111 xuống 0000. Mã 1001, 0111, 0101, 0011 không dùng (nhà mạng có thể dùng riêng, đầu thu phải bỏ qua)." },
          { name: "Signal number", abbr: "Ch#", bits: 4, field: "channel", desc: "Số tín hiệu xin dùng đoạn bảo vệ (Bảng 7-2).",
            values: [ { v: "0000", m: "0 – null signal (không lưu lượng; điều kiện SF/SD ở kênh này thuộc đoạn bảo vệ)" },
                      { v: "0001–1110", m: "1–14 – tín hiệu thường (1+1: chỉ 1)" },
                      { v: "1111", m: "15 – extra traffic (chỉ 1:n có cấu hình)" } ] }
        ] },
        { abbr: "K2", fields: [
          { name: "Bridged signal", abbr: "Br#", bits: 4, field: "bridged", desc: "Số tín hiệu đang được bắc cầu lên đoạn bảo vệ (Bảng 7-3). Null (0) nếu K1 nhận được chỉ null và không bắc cầu extra traffic (§7.1.1.5). 1+1: luôn 1 trừ khi K1 nhận được là null (§7.1.4.5.1)." },
          { name: "Architecture", abbr: "A", bits: 1, field: "arch", desc: "Bit 5: kiến trúc MSP.",
            values: [ { v: "0", m: "1+1" }, { v: "1", m: "1:n" } ] },
          { name: "MS-RDI / MS-AIS", abbr: "b6–8", bits: 3, field: "status", desc: "Bit 6–8 dùng cho MS-AIS (111) / MS-RDI (110) theo G.707. Một số ứng dụng khu vực dùng 100 = một chiều, 101 = hai chiều khi không phát MS-RDI – ngoài phạm vi G.841 (§7.1.1.4 Chú thích).",
            values: [ { v: "111", m: "MS-AIS" }, { v: "110", m: "MS-RDI" }, { v: "101", m: "Hai chiều (ứng dụng khu vực)" }, { v: "100", m: "Một chiều (ứng dụng khu vực)" }, { v: "000", m: "Không chỉ thị (ví dụ G.841)" } ] }
        ] }
      ],
      note: "K1 và bit 1–5 của K2 phát trên đoạn bảo vệ; có thể phát giống hệt trên đoạn làm việc nhưng đầu thu không được dựa vào đó (§7.1.1.8). Byte APS chỉ được chấp nhận khi nhận giống nhau 3 khung liên tiếp (375 µs). Lệch bit 5 K2 kéo dài 50 ms, hoặc mã K1 không thích hợp kéo dài 50 ms (hai chiều) → lỗi giao thức, nhả bộ chọn. Lệnh ngoài không được đầu xa xác nhận trong 2,5 s → báo thất bại và rút lệnh (§7.1.2)." +
        (oneplusone ? " Phụ lục B mô tả thêm giao thức 1+1 tối ưu (hai chiều, non-revertive, coi cả hai đoạn là 'làm việc' sơ cấp/thứ cấp) – không mô phỏng ở đây." : "")
    };
  }
  function linearCommands(oneplusone) {
    var c = [
      { role: "clear", target: "none", label: "Clear", desc: "Xoá mọi lệnh ngoài đang có hiệu lực và cả WTR ở nút nhận lệnh (§7.1.2.1 mục 1; bản G.783 cũ không xoá WTR)." },
      { role: "lockout", target: "p", label: "Lockout of protection", desc: "Cấm mọi tín hiệu dùng đoạn bảo vệ (K1 = 1111 0000)." },
      { role: "fs", target: "w", label: "Forced switch W" + (oneplusone ? "1" : "#") + " → P", desc: "Cưỡng bức chuyển tín hiệu thường sang P, bất kể W đang SF/SD; bị từ chối nếu P đang SF." },
      { role: "fs", target: "p", label: "Forced switch null (P → W)", desc: "Đưa tín hiệu đang ở P trở về W" + (oneplusone ? "." : " (1:n có extra traffic: lệnh Forced switch extra traffic trả extra traffic lên P).") },
      { role: "ms", target: "w", label: "Manual switch W" + (oneplusone ? "1" : "#") + " → P", desc: "Chuyển nhân công – chỉ khi không đoạn nào đang SF/SD." },
      { role: "ms", target: "p", label: "Manual switch null (P → W)", desc: "Đưa tín hiệu từ P về W khi W không SF/SD." },
      { role: "exer", target: "w", label: "Exercise", desc: "Thử trao đổi K1/K2, không chuyển thật." }
    ];
    if (!oneplusone) c.push({ role: "lockout", target: "w", label: "Lockout W# from protection", desc: "Lệnh điều khiển (không hiện trên K-byte): cấm riêng kênh # dùng P; hai chiều phải đặt ở cả hai đầu (§7.1.2.2)." });
    return c;
  }

  // ---------------------------------------------------------------------------------------------------
  // MS-SPRing: K1 bit 1–4 (Bảng 7-7, cao → thấp), K2 (Bảng 7-8)
  var RING_REQ_ALL = [
    { code: "1111", abbr: "LP-S", name: "Lockout of protection – span", role: "lockout", scope: "span", origin: "external",
      desc: "Cấm dùng nhịp này cho mọi hoạt động bảo vệ và cấm ring switch ở mọi nơi trên vòng (ring switch đang có bị huỷ) (§7.2.4.1.2)." },
    { code: "1111", abbr: "SF-P", name: "Signal fail – protection", role: "sfp", scope: "span", origin: "auto", codeShared: true, fourFibreOnly: true,
      desc: "Chỉ vòng 4 sợi: sợi bảo vệ của nhịp hỏng. Tương đương LP-S cho nhịp đó nên phát CÙNG mã 1111 (§7.2.4.2)." },
    { code: "1110", abbr: "FS-S", name: "Forced switch – span", role: "fs", scope: "span", origin: "external", fourFibreOnly: true,
      desc: "Cưỡng bức chuyển lưu lượng thường của nhịp sang sợi bảo vệ cùng nhịp (không thực hiện nếu sợi P của nhịp đang SF)." },
    { code: "1101", abbr: "FS-R", name: "Forced switch – ring", role: "fs", scope: "ring", origin: "external",
      desc: "Cưỡng bức ring switch cho nhịp giữa nút ra lệnh và nút kề đích, bất kể trạng thái kênh bảo vệ (trừ khi đang phục vụ yêu cầu cao hơn)." },
    { code: "1100", abbr: "SF-S", name: "Signal fail – span", role: "sf", scope: "span", origin: "auto", fourFibreOnly: true,
      desc: "Vòng 4 sợi: chỉ sợi làm việc của nhịp hỏng (TSFprot) → span switch sang sợi P cùng nhịp." },
    { code: "1011", abbr: "SF-R", name: "Signal fail – ring", role: "sf", scope: "ring", origin: "auto",
      desc: "Vòng 2 sợi: mọi SF đều dùng ring switch. Vòng 4 sợi: khi W và P cùng nhịp hỏng (hoặc W hỏng + P suy giảm, W suy giảm + P hỏng, hoặc LOW-S)." },
    { code: "1010", abbr: "SD-P", name: "Signal degrade – protection", role: "sdp", scope: "span", origin: "auto", fourFibreOnly: true,
      desc: "Vòng 4 sợi: sợi bảo vệ suy giảm và không có yêu cầu cao hơn trên W. Chỉ báo hiệu, không bắc cầu/chuyển." },
    { code: "1001", abbr: "SD-S", name: "Signal degrade – span", role: "sd", scope: "span", origin: "auto", fourFibreOnly: true,
      desc: "Vòng 4 sợi: sợi W suy giảm (TSD) → span switch." },
    { code: "1000", abbr: "SD-R", name: "Signal degrade – ring", role: "sd", scope: "ring", origin: "auto",
      desc: "Vòng 2 sợi: mọi SD dùng ring switch. Vòng 4 sợi: W và P cùng nhịp suy giảm, hoặc LOW-S + W suy giảm." },
    { code: "0111", abbr: "MS-S", name: "Manual switch – span", role: "ms", scope: "span", origin: "external", fourFibreOnly: true,
      desc: "Chuyển nhân công sang sợi P cùng nhịp, chỉ khi kênh bảo vệ không SD và không phục vụ yêu cầu bằng/cao hơn." },
    { code: "0110", abbr: "MS-R", name: "Manual switch – ring", role: "ms", scope: "ring", origin: "external",
      desc: "Ring switch nhân công cho nhịp, cùng điều kiện như MS-S." },
    { code: "0101", abbr: "WTR", name: "Wait-to-restore", role: "wtr", origin: "state",
      desc: "Sau khi SF/SD trên W hết: giữ bắc cầu + chuyển tới hết WTR để tránh dao động. Chỉ sau SF/SD, không áp cho lệnh ngoài." },
    { code: "0100", abbr: "EXER-S", name: "Exerciser – span", role: "exer", scope: "span", origin: "external", fourFibreOnly: true,
      desc: "Thử span switch: phát và kiểm phản hồi, không bắc cầu/chuyển thật." },
    { code: "0011", abbr: "EXER-R", name: "Exerciser – ring", role: "exer", scope: "ring", origin: "external",
      desc: "Thử ring switch, không ảnh hưởng lưu lượng thường; không làm rơi extra traffic." },
    { code: "0010", abbr: "RR-S", name: "Reverse request – span", role: "rr", scope: "span", origin: "remote", fourFibreOnly: true,
      desc: "Nút đích trả lời yêu cầu span trên đường ngắn (chỉ phát trên đường ngắn)." },
    { code: "0001", abbr: "RR-R", name: "Reverse request – ring", role: "rr", scope: "ring", origin: "remote",
      desc: "Nút đích trả lời yêu cầu ring trên đường ngắn. RR mang ưu tiên của yêu cầu nó trả lời (Bảng 7-7 Chú thích)." },
    { code: "0000", abbr: "NR", name: "No request", role: "nr", origin: "state",
      desc: "Không cần dùng kênh bảo vệ (trạng thái idle)." }
  ];
  function ringRequests(four) {
    return RING_REQ_ALL.filter(function (r) { return four || !r.fourFibreOnly; }).map(function (r) {
      var o = {}; for (var k in r) if (k !== "fourFibreOnly") o[k] = r[k]; return o;
    });
  }
  var RING_STATUS = [
    { code: "000", abbr: "Idle", role: "idle", name: "Idle", desc: "Không bắc cầu, không chuyển (Bảng 7-10)." },
    { code: "001", abbr: "Br", role: "br", name: "Bridged", desc: "Đã bắc cầu (lưu lượng vào nhịp hỏng được nhân lên kênh bảo vệ đi ngược vòng)." },
    { code: "010", abbr: "Br&Sw", role: "brsw", name: "Bridged and Switched", desc: "Đã bắc cầu và đã chuyển (nhận lưu lượng từ kênh bảo vệ đưa về kênh làm việc)." },
    { code: "011", abbr: "ET", role: "et", name: "Extra traffic on protection channels", desc: "Nhịp này đang mang extra traffic trên kênh bảo vệ (Rule I #1b)." },
    { code: "110", abbr: "MS-RDI", role: "rdi", name: "MS-RDI", desc: "Ghi đè mọi mã khác (trừ MS-AIS) trên nhịp hỏng, bất kể trạng thái cầu/chuyển (Rule Basic #3)." },
    { code: "111", abbr: "MS-AIS", role: "ais", name: "MS-AIS", desc: "Chỉ thị cảnh báo đoạn ghép." }
  ];
  var RING_APS = {
    channel: "K1/K2 (APS vòng)", where: "K1/K2 trong MSOH của STM-N mang kênh bảo vệ, hàng 5 cột 4 và 7 (vòng 4 sợi: chỉ trên sợi bảo vệ); K2 bit 6–8 dùng cho MS-RDI/MS-AIS trên mọi sợi",
    frame: "stm-1", acceptFrames: 3, framePeriodUs: 125,
    bytes: [
      { abbr: "K1", fields: [
        { name: "Bridge request code", abbr: "Req", bits: 4, field: "request", desc: "Mã yêu cầu bắc cầu (Bảng 7-7), xếp ưu tiên giảm dần." },
        { name: "Destination node ID", abbr: "Dest", bits: 4, field: "dest", desc: "ID (0–15) của nút nhận byte này – luôn là nút KỀ bên kia nhịp có vấn đề (trừ mã APS mặc định). Bản tin trên đường dài cũng ghi ID nút kề đó; các nút giữa chỉ chuyển tiếp." }
      ] },
      { abbr: "K2", fields: [
        { name: "Source node ID", abbr: "Src", bits: 4, field: "src", desc: "ID của chính nút phát." },
        { name: "Long/Short path", abbr: "L/S", bits: 1, field: "path", desc: "Bit 5: đường ngắn (qua nhịp hỏng) hay đường dài (vòng quanh).",
          values: [ { v: "0", m: "S – short path" }, { v: "1", m: "L – long path" } ] },
        { name: "Status", abbr: "Status", bits: 3, field: "status", desc: "Trạng thái nút phát (Bảng 7-8). 101, 100: dự trữ.",
          values: [ { v: "111", m: "MS-AIS" }, { v: "110", m: "MS-RDI" }, { v: "101", m: "Dự trữ" }, { v: "100", m: "Dự trữ" },
                    { v: "011", m: "Extra traffic" }, { v: "010", m: "Br&Sw" }, { v: "001", m: "Br" }, { v: "000", m: "Idle" } ] }
      ] }
    ],
    note: "Chấp nhận K-byte khi giống nhau 3 khung liên tiếp (Rule Basic #2). Ring switch chỉ dựng/huỷ bằng yêu cầu đường dài; span switch chỉ bằng yêu cầu đường ngắn (Rule I-S #1c). Mã yêu cầu span + bit L = 'bridge request status' (báo cho cả vòng biết có span switch, không phải yêu cầu – Bảng 7-9). Mã APS mặc định (nút chưa có bản đồ vòng): K1 dest = K2 src, các bit còn lại tuỳ ý (Hình I.5)."
  };
  // Byte vòng từ ký hiệu G.841 Phụ lục I "REQ/dest  src/path/status"
  var RQ = {}; RING_REQ_ALL.forEach(function (r) { if (!RQ[r.abbr]) RQ[r.abbr] = r.code; });
  var RS = { Idle: "000", Br: "001", "Br&Sw": "010", ET: "011", RDI: "110", AIS: "111" };
  function ringByte(ids, node, req, dest, path, st, note, state) {
    var o = { node: node, to: ids[dest], path: path === "L" ? "long" : "short",
      bytes: { K1: RQ[req] + " " + bin(ids[dest], 4), K2: bin(ids[node], 4) + " " + (path === "L" ? "1" : "0") + " " + RS[st] },
      note: req + "/" + dest + "  " + node + "/" + path + "/" + st + (note ? " – " + note : "") };
    if (state) o.state = state;
    return o;
  }

  // ---------------------------------------------------------------------------------------------------
  // ODUk APS/PCC (G.873.1 Hình 9-1, Bảng 9-1/9-2)
  var ODU_REQ = [
    { code: "1111", abbr: "LoP", name: "Lockout of protection", role: "lockout", origin: "external",
      desc: "Cấm chọn tín hiệu làm việc từ P – coi như tắt nhóm bảo vệ; extra traffic (nếu có) bị bỏ. Cao hơn cả SF-P (§9.9)." },
    { code: "1100", abbr: "SF-P", name: "Signal fail – protection", role: "sfp", origin: "auto", codeShared: true, ch: 0,
      desc: "Không có mã riêng: SF (1100) với Requested signal = 0 (null) báo P hỏng (§9.5). Ưu tiên 2, CAO hơn Forced switch khi dùng APS (Bảng 9-2, §9.9)." },
    { code: "1110", abbr: "FS", name: "Forced switch", role: "fs", origin: "external", desc: "Cưỡng bức chọn tín hiệu #n từ P sau khi có cầu (§7.1)." },
    { code: "1100", abbr: "SF", name: "Signal fail – working", role: "sf", origin: "auto", desc: "W hỏng (TSF/SSF theo kiểu giám sát) – ưu tiên 4." },
    { code: "1010", abbr: "SD", name: "Signal degrade", role: "sd", origin: "auto", desc: "Suy giảm (TSD/SSD). Requested signal = 0 nghĩa là P suy giảm (§9.5)." },
    { code: "1000", abbr: "MS", name: "Manual switch", role: "ms", origin: "external", desc: "Chọn #n từ P khi không có hỏng hóc trên W hoặc P." },
    { code: "0110", abbr: "WTR", name: "Wait-to-restore", role: "wtr", origin: "state", desc: "Revertive: sau khi SF/SD trên W hết, giữ trên P tới hết đồng hồ WTR rồi về NR." },
    { code: "0100", abbr: "EXER", name: "Exercise", role: "exer", origin: "external", desc: "Thử kênh APS (chỉ hai chiều): giữ nguyên số requested/bridged của NR hoặc DNR đang thay; trả lời hợp lệ là RR cùng số (§9.13)." },
    { code: "0010", abbr: "RR", name: "Reverse request", role: "rr", origin: "remote", desc: "Hai chiều: đầu xa xác nhận yêu cầu có ưu tiên cao hơn (§9.3)." },
    { code: "0001", abbr: "DNR", name: "Do not revert", role: "dnr", origin: "state", desc: "Non-revertive: giữ chọn P sau khi lỗi hết. DNR được trả lời bằng DNR (không phải RR) để Exercise có ý nghĩa (Hình I.2 chú thích a)." },
    { code: "0000", abbr: "NR", name: "No request", role: "nr", origin: "state", desc: "Mọi tín hiệu thường chọn từ W; P mang null, extra traffic, hoặc bản cầu của tín hiệu 1 (1+1)." }
  ];
  var ODU_RQ = {}; ODU_REQ.forEach(function (r) { if (!ODU_RQ[r.abbr]) ODU_RQ[r.abbr] = r.code; });
  // type = "ABDR" 4 ký tự 0/1
  function oduByte(node, req, rs, bs, type, note, state) {
    var o = { node: node, bytes: { APS1: ODU_RQ[req] + " " + type.split("").join(" "), APS2: bin(rs, 8), APS3: bin(bs, 8) },
      note: req + " " + rs + ", " + bs + " (A B D R = " + type + ")" + (note ? " – " + note : "") };
    if (state) o.state = state;
    return o;
  }

  // ===================================================================================================
  // Kích hoạt (trigger) – mức SF/SD và thời gian phát hiện
  // ===================================================================================================
  var TRIG_MS = [
    { id: "LOS", level: "SF", label: "Mất tín hiệu (cắt sợi)", detectMs: 0.1, source: G783 + " §6.2.1.1 (dLOS)",
      desc: "Ví dụ trong chuẩn (thời gian cụ thể do tiêu chuẩn khu vực quy định): không có chuyển trạng thái trong T, 2,3 µs ≤ T ≤ 100 µs – mô phỏng lấy cận trên 100 µs." },
    { id: "LOF", level: "SF", label: "Mất khung", detectMs: 3, source: G783 + " §6.2.5.1 (dLOF)",
      desc: "Trạng thái OOF (mất A1/A2) kéo dài 3 ms." },
    { id: "MS-AIS", level: "SF", label: "MS-AIS", detectMs: 0.375, source: G806 + " §6.2.6.2 Bảng 6-9 (G.783 §6.2.6.1 dẫn tới)",
      desc: "K2 bit 6–8 = 111 trong z = 3 khung liên tiếp (3 × 125 µs); TSF được đưa ra trong 250 µs (G.783 §11.2.1.2 MSn_TT_Sk)." },
    { id: "EXC", level: "SF", label: "Lỗi B2 quá mức (ngưỡng dEXC 10⁻³)", detectMs: 10, source: G806 + " §6.2.3.1.1 Bảng 6-4",
      desc: "dEXC (ngưỡng 10⁻ˣ, x = 3, 4, 5) là một phần của TSFprot nên kích hoạt SF. Ngưỡng 10⁻³ với BER thực ≥ 10⁻³: phát hiện tối đa 10 ms." },
    { id: "DEG", level: "SD", label: "Suy giảm (ngưỡng dDEG 10⁻⁶)", detectMs: 100, source: G806 + " §6.2.3.1.1 Bảng 6-4",
      desc: "dDEG ngưỡng 10⁻ˣ (x = 5…9) → TSD → SD. Ngưỡng 10⁻⁶: BER thực 10⁻⁴ phát hiện ≤ 100 ms, 10⁻⁵ ≤ 1 s, 10⁻⁶ ≤ 10 s – ngưỡng càng nhỏ càng chậm." }
  ];

  // ===================================================================================================
  window.TPROT = {
    standard: [G841, G783, G806, G8081, G8731, G798, G709, G8732].join("; "),
    intro: "Mạng truyền dẫn mang hàng nghìn cuộc gọi, kênh thuê riêng và đường lên trạm gốc trên một sợi quang, nên một lần đào cáp có thể làm mất cả một vùng. " +
      "Chuyển mạch bảo vệ dành sẵn một đường dự phòng (P – protection) cho đường làm việc (W – working): khi W hỏng (SF) hoặc suy giảm (SD), thiết bị tự chuyển lưu lượng sang P " +
      "trong khoảng 50 ms (tính từ khi xác nhận lỗi) – đủ nhanh để cuộc gọi không rớt. Ở đầu phát có cầu (bridge) nhân bản tín hiệu lên P, ở đầu thu có bộ chọn (selector) lấy tín hiệu tốt hơn. " +
      "Kiểu đơn giản nhất (1+1 một chiều) không cần báo hiệu; các kiểu còn lại dùng giao thức APS (K1/K2 trong SDH, APS/PCC trong OTN) để hai đầu – hoặc cả vòng – phối hợp. " +
      "Hãy cắt thử sợi, gây suy giảm, ra lệnh Forced/Manual/Lockout và quan sát từng byte APS chạy trên sợi, đồng hồ hold-off, WTR và đường đi của lưu lượng.",
    glossary: [
      { abbr: "W / P", name: "Working / Protection", desc: "Thực thể làm việc (mang lưu lượng bình thường) và thực thể bảo vệ (dự phòng). Có thể là sợi, đoạn ghép, kênh AU-4 trong STM-N hay một ODUk." },
      { abbr: "SF", name: "Signal Fail", desc: "Hỏng tín hiệu: LOS, LOF, AIS, lỗi quá mức… – kích hoạt chuyển mạch tự động." },
      { abbr: "SD", name: "Signal Degrade", desc: "Suy giảm: tỉ lệ lỗi bit vượt ngưỡng SD nhưng chưa hỏng hẳn; ưu tiên thấp hơn SF." },
      { abbr: "APS", name: "Automatic Protection Switching", desc: "Giao thức báo hiệu bảo vệ giữa hai đầu (hoặc các nút trên vòng): K1/K2 trong MSOH (SDH), APS/PCC trong ODU OH (OTN)." },
      { abbr: "Bridge", name: "Cầu (đầu phát / head-end)", desc: "Nhân bản tín hiệu thường lên P. 1+1: cầu cố định; 1:n và vòng: chỉ bắc cầu khi cần." },
      { abbr: "Selector", name: "Bộ chọn (đầu thu / tail-end)", desc: "Chọn lấy tín hiệu từ W hay P. Chuyển mạch = đổi vị trí bộ chọn." },
      { abbr: "Head-end / Tail-end", name: "Đầu phát / đầu thu của một chiều", desc: "Tail-end phát hiện lỗi và gửi yêu cầu; head-end bắc cầu và xác nhận." },
      { abbr: "Uni / Bi", name: "Một chiều / hai chiều", desc: "Một chiều: chỉ chiều bị lỗi chuyển. 1+1 một chiều không cần phối hợp; 1:n một chiều vẫn cần APS để đầu phát bắc cầu đúng kênh (G.841 §7.1.1.6.2; G.873.1 §8.2). Hai chiều: cả hai chiều cùng chuyển sang P nhờ APS." },
      { abbr: "Revertive", name: "Hoàn nguyên", desc: "Khi W lành, lưu lượng tự quay về W sau thời gian WTR." },
      { abbr: "Non-revertive", name: "Không hoàn nguyên", desc: "Khi W lành, lưu lượng ở lại P (trạng thái DNR hoặc NR)." },
      { abbr: "WTR", name: "Wait-to-restore", desc: "Đồng hồ chờ khôi phục sau khi W lành, chống chuyển qua lại khi lỗi chập chờn: thường 5–12 phút (G.841 §8.6.1.2.1, G.808.1 §15); MSP theo G.783 §11.4.1: 1–12 phút." },
      { abbr: "Hold-off", name: "Đồng hồ trì hoãn", desc: "Chờ 0–10 s (bước 100 ms) sau khi phát hiện lỗi rồi mới chuyển, để lớp bảo vệ bên dưới (server) kịp sửa trước; chỉ trạng thái lúc hết giờ mới tính." },
      { abbr: "LP / LoP", name: "Lockout of protection", desc: "Lệnh khoá: cấm dùng P. Ưu tiên cao nhất." },
      { abbr: "FS", name: "Forced switch", desc: "Lệnh chuyển cưỡng bức, cao hơn SF trên W." },
      { abbr: "MS", name: "Manual switch", desc: "Lệnh chuyển nhân công, thấp hơn SF/SD – bị lỗi thật chiếm quyền." },
      { abbr: "EXER", name: "Exercise", desc: "Thử giao thức APS mà không chuyển thật." },
      { abbr: "RR", name: "Reverse request", desc: "Phản hồi của đầu xa: 'đã nhận, hãy bắc cầu cùng kênh'." },
      { abbr: "DNR", name: "Do not revert", desc: "Trạng thái giữ lưu lượng trên P ở chế độ không hoàn nguyên." },
      { abbr: "NR", name: "No request", desc: "Không có yêu cầu nào." },
      { abbr: "Extra traffic", name: "Lưu lượng phụ", desc: "Lưu lượng ưu tiên thấp tận dụng P khi rảnh (1:n, MS-SPRing); bị cắt (pre-empt) ngay khi cần P." },
      { abbr: "Null signal", name: "Tín hiệu rỗng (kênh 0)", desc: "Số kênh 0 trong K1/K2 hay APS: không có lưu lượng nào trên P; điều kiện SF/SD với kênh 0 là của chính P." },
      { abbr: "Span / Ring switch", name: "Chuyển nhịp / chuyển vòng", desc: "Span: dùng sợi P cùng nhịp (chỉ vòng 4 sợi). Ring: vòng lưu lượng ngược lại quanh vòng tránh nhịp hỏng." },
      { abbr: "Short / Long path", name: "Đường ngắn / đường dài", desc: "Trên vòng, bản tin K1/K2 đi thẳng qua nhịp hỏng (S) và đi vòng quanh qua các nút khác (L) – K2 bit 5." },
      { abbr: "Pass-through", name: "Chuyển tiếp", desc: "Nút không liên quan tới nhịp hỏng: chuyển tiếp K1/K2 (K-byte pass-through) hoặc cả kênh bảo vệ (full pass-through)." },
      { abbr: "Squelch", name: "Chặn (chèn AU-AIS)", desc: "Khi một nút bị cô lập, hai nút chuyển mạch chèn AU-AIS vào các khe lẽ ra đi tới/từ nút đó để tránh nối nhầm (misconnection). Cũng chèn AU-AIS vào các kênh extra traffic bị chiếm (pre-empt) khi kênh bảo vệ được dùng để bảo vệ (G.841 §7.2.3.1, cuối §7.2.3.2)." },
      { abbr: "NUT", name: "Non-pre-emptible unprotected traffic", desc: "Kênh làm việc (và kênh bảo vệ tương ứng) cấu hình không bảo vệ, không bị chiếm – không phải extra traffic." },
      { abbr: "SNC/I", name: "SNCP giám sát kế thừa (inherent)", desc: "Chỉ dùng thông tin lỗi của lớp server (SSF: AU/TU-AIS, LOP… hay lỗi OTUk) – không xét lỗi trong lớp được bảo vệ." },
      { abbr: "SNC/N", name: "SNCP giám sát không xâm nhập (non-intrusive)", desc: "Đọc thêm OH của chính lớp được bảo vệ (J1/B3/C2, V5; ODU PM) để bắt cả UNEQ, TIM, SD." },
      { abbr: "SNC/S", name: "SNCP giám sát lớp con (sublayer)", desc: "Dùng TCM (ODUkT) đặt riêng cho từng W/P → chỉ chuyển khi lỗi nằm trong miền được bảo vệ." },
      { abbr: "MS-RDI / MS-AIS", name: "Chỉ thị lỗi đoạn ghép", desc: "K2 bit 6–8 = 110 / 111." },
      { abbr: "Tt", name: "Transfer time", desc: "Thời gian từ lúc xác nhận SF/SD (sau phát hiện + hold-off) tới khi chuyển xong (G.808.1 §13.7) – chính là con số ≤ 50 ms." }
    ],
    schemes: []
  };
  var SCH = window.TPROT.schemes;

  // ===================================================================================================
  // 1. SNCP VC-n (G.841 §8)
  // ===================================================================================================
  SCH.push({
    id: "sncp-vc", order: 10, family: "sdh", kind: "sncp", layer: "VC-12 / VC-4",
    name: "SNCP 1+1 cho VC-n (bảo vệ kết nối mạng con)", short: "SNCP VC", standard: G841 + " §6.6, §8; " + G8081 + " §11.2",
    summary: "Bảo vệ từng luồng VC-12/VC-3/VC-4 riêng lẻ: đầu phát gửi đồng thời hai bản trên hai tuyến khác nhau (cầu cố định), đầu thu tự chọn bản tốt hơn dựa trên thông tin cục bộ – không cần giao thức APS khi chuyển một chiều. Dùng được trên vòng, mesh hay hỗn hợp; mỗi luồng tự quyết định độc lập.",
    steps: [
      "Bình thường: nút A nhân bản VC lên cả tuyến W (qua B) và tuyến P (qua D); bộ chọn ở nút C lấy bản từ W.",
      "Sợi B→C bị cắt: nút C mất tín hiệu, lớp đoạn ghép chèn AU-AIS/TU-AIS → báo SSF (SNC/I) hoặc TSF (SNC/N) cho bộ chọn.",
      "Nếu hold-off = 0, bộ chọn ở C chuyển ngay sang bản đến từ P (qua D). Không có byte APS nào được gửi.",
      "Chiều ngược lại (C→A) không bị ảnh hưởng nên bộ chọn ở A vẫn ở W – đó là chuyển mạch một chiều.",
      "Sửa xong: chế độ revertive chờ WTR (5–12 phút) rồi quay về W; non-revertive ở lại P (NR) cho tới khi có yêu cầu mới.",
      "Nếu W và P cùng có lỗi ngang mức (SF/SF hoặc SD/SD) thì không chuyển (§8.6.1.2)."
    ],
    arch: "1+1", direction: ["uni"],
    revertive: { allowed: ["non-revertive", "revertive"], default: "non-revertive", note: "Mặc định của mô phỏng (G.841 không quy định mặc định). 1+1 một chiều hỗ trợ cả hai (G.841 §8.2 mục 7). Non-revertive về NR (không có DNR); revertive về W sau WTR (§8.6.1.2.1–2)." },
    monitoring: { default: "SNC/I", types: [
      { id: "SNC/I", name: "Inherent", desc: "SF = SSF từ chức năng thích ứng server (AU-AIS, AU-LOP với HO VC; TU-AIS, TU-LOP với LO VC). Không có SD (§8.4.1.2).",
        sees: "Thấy: LOS, AU/TU-AIS, AU/TU-LOP do lớp server báo. Không thấy: TIM, UNEQ, lỗi bit." },
      { id: "SNC/N", name: "Non-intrusive", desc: "SF = TSFprot của chức năng kết cuối đường (thêm UNEQ, TIM); SD = TSD (lỗi B3 với HO VC, BIP-2 trong V5 với LO VC) (§8.4.1.2).",
        sees: "Thấy: mọi lỗi SNC/I thấy, cộng thêm TIM, UNEQ và suy giảm (lỗi bit B3/BIP-2)." }
    ] },
    triggers: [
      { id: "LOS", level: "SF", types: ["SNC/I", "SNC/N"], label: "Cắt sợi trên tuyến W (LOS → AU-AIS / TU-AIS)", detectMs: 0.1, source: G783 + " §6.2.1.1",
        desc: "Mất tín hiệu ở đoạn ghép phía trước; thiết bị chèn AU-AIS xuống các VC → bộ chọn thấy SSF." },
      { id: "AU-AIS", level: "SF", types: ["SNC/I", "SNC/N"], label: "AU-AIS (HO VC)", detectMs: 0.375, source: G783 + " Phụ lục A.1.1 (máy trạng thái con trỏ AU)",
        desc: "3 lần liên tiếp AIS_ind (H1/H2 = 11111111 11111111) → AIS_state; mỗi khung một con trỏ AU nên 3 × 125 µs." },
      { id: "AU-LOP", level: "SF", types: ["SNC/I", "SNC/N"], label: "Mất con trỏ AU", detectMs: 1.25, source: G783 + " Phụ lục A.1.1",
        desc: "N con trỏ không hợp lệ (inv_point) hoặc N NDF_enable liên tiếp, 8 ≤ N ≤ 10 → LOP_state; mô phỏng lấy N = 10 (1,25 ms)." },
      { id: "TU-AIS", level: "SF", types: ["SNC/I", "SNC/N"], label: "TU-AIS (LO VC)", detectMs: 1.5, source: G783 + " Phụ lục A.1.2 (máy trạng thái con trỏ TU)",
        desc: "3 lần liên tiếp AIS_ind ở V1/V2; con trỏ TU-12 lặp mỗi đa khung 500 µs nên ≈ 1,5 ms." },
      { id: "UNEQ", level: "SF", types: ["SNC/N"], label: "VC không trang bị (C2 / V5 bit 5–7 = 0)", detectMs: 0.625, source: G806 + " §6.2.1.3 Bảng 6-1",
        desc: "Nhãn tín hiệu = 0 trong z = 5 khung liên tiếp: VC-3/4 (C2) 5 × 125 µs = 0,625 ms; VC-12 (V5) 5 đa khung = 2,5 ms. Chỉ SNC/N thấy." },
      { id: "TIM", level: "SF", types: ["SNC/N"], label: "Sai nhận dạng đường (J1/J2)", detectMs: 2, source: G806 + " §6.2.2.2 Bảng 6-3",
        desc: "So TTI chấp nhận được với TTI mong đợi – chỉ SNC/N thấy. Chuẩn không định thời gian phát hiện (tiêu chí chấp nhận TTI 'để nghiên cứu', Chú thích 1); mô phỏng lấy 2 ms = một bản tin J1 16 byte (CẦN KIỂM)." },
      { id: "DEG", level: "SD", types: ["SNC/N"], label: "Suy giảm (lỗi B3 / BIP-2 vượt ngưỡng)", detectMs: 1000, source: G806 + " §6.2.3.1.1 Bảng 6-4 (VC-4) / 6-5 (VC-12)",
        desc: "dDEG → TSD. Ngưỡng 10⁻⁶, BER thực 10⁻⁵: VC-4 phát hiện ≤ 1 s (Bảng 6-4), VC-12 (luồng s1) ≤ 4 s (Bảng 6-5); mô phỏng lấy 1 s. SNC/I không có tiêu chí SD (G.841 §8.4.1.2)." }
    ],
    aps: null,
    requests: [
      { abbr: "LP", name: "Lockout of protection", role: "lockout", origin: "external", desc: "Cấm bộ chọn chuyển sang P. (Bảng 8-1 đặt lệnh Clear ở trên cùng – xem commands.)" },
      { abbr: "FS", name: "Forced switch (FS-P / FS-W)", role: "fs", origin: "external", desc: "Cưỡng bức chọn P (FS-P) hoặc W (FS-W). KHÔNG bị SF trên P ghi đè (Bảng 8-1 Chú thích 1) – P hỏng thì luồng mất!" },
      { abbr: "SF", name: "Signal fail", role: "sf", origin: "auto", desc: "SSF (SNC/I) hoặc TSFprot (SNC/N) trên W hoặc P." },
      { abbr: "SD", name: "Signal degrade", role: "sd", origin: "auto", desc: "Chỉ SNC/N: TSD trên W hoặc P." },
      { abbr: "MS", name: "Manual switch (MS-P / MS-W)", role: "ms", origin: "external", desc: "Chọn nhân công: MS-P chỉ thực hiện khi P không SF/SD và không có yêu cầu bằng/cao hơn; MS-W chỉ khi W không SF/SD (G.841 §8.4.1.1, Bảng 8-1)." },
      { abbr: "WTR", name: "Wait-to-restore", role: "wtr", origin: "state", desc: "Revertive: W đã lành, chờ hết WTR; SF/SD ghi đè WTR." },
      { abbr: "NR", name: "No request", role: "nr", origin: "state", desc: "Không yêu cầu: revertive chọn W; non-revertive giữ nguyên vị trí." }
    ],
    status: [],
    commands: [
      { role: "clear", target: "none", label: "Clear", desc: "Xoá mọi lệnh ngoài và WTR (bản G.841 1995 không xoá WTR) – §8.4.1.1." },
      { role: "lockout", target: "p", label: "Lockout of protection (LP)", desc: "Giữ bộ chọn ở W." },
      { role: "fs", target: "p", label: "Forced switch to protection (FS-P)", desc: "Chọn P bất kể trạng thái W." },
      { role: "fs", target: "w", label: "Forced switch to working (FS-W)", desc: "Chọn W bất kể trạng thái W (chỉ khác LP ở hệ non-revertive)." },
      { role: "ms", target: "p", label: "Manual switch to protection (MS-P)", desc: "Chọn P – chỉ khi P không SF/SD và không có yêu cầu bằng/cao hơn (G.841 §8.4.1.1)." },
      { role: "ms", target: "w", label: "Manual switch to working (MS-W)", desc: "Chọn W nếu W không SF/SD (chỉ khác Clear ở hệ non-revertive)." }
    ],
    timers: {
      holdOffMs: { min: 0, max: 10000, step: 100, default: 0 },
      wtrS: { min: 300, max: 720, default: 300 },
      switchMs: 50, propUsPerKm: 5,
      note: "Hold-off 0–10 s bước 100 ms, đặt riêng từng VC, không reset, chỉ xét trạng thái lúc hết giờ (§8.2 mục 3). WTR 5–12 phút, chỉnh được theo bước 1 s (§8.6.1.2.1); G.783 §12.1.1.1 ghi dải rộng hơn 1–12 phút. 50 ms là mục tiêu đề xuất, KHÔNG gồm thời gian phát hiện và hold-off (§8.2 mục 1). 1+1 một chiều không cần APS nên không có trễ báo hiệu (§8.2 mục 2). propUsPerKm 5 là trễ vật lý gần đúng của sợi (chiết suất ≈ 1,47 → 4,9 µs/km), không phải số của chuẩn."
    },
    topology: {
      nodes: [
        { id: "A", label: "Nút A", x: 15, y: 20 }, { id: "B", label: "Nút B", x: 85, y: 20 },
        { id: "C", label: "Nút C", x: 85, y: 80 }, { id: "D", label: "Nút D", x: 15, y: 80 }
      ],
      links: [
        { id: "AB", a: "A", b: "B", km: 30, fibers: [ { id: "AB-cw", role: "wp", dir: "a2b" }, { id: "AB-ccw", role: "wp", dir: "b2a" } ] },
        { id: "BC", a: "B", b: "C", km: 45, fibers: [ { id: "BC-cw", role: "wp", dir: "a2b" }, { id: "BC-ccw", role: "wp", dir: "b2a" } ] },
        { id: "CD", a: "C", b: "D", km: 25, fibers: [ { id: "CD-cw", role: "wp", dir: "a2b" }, { id: "CD-ccw", role: "wp", dir: "b2a" } ] },
        { id: "DA", a: "D", b: "A", km: 50, fibers: [ { id: "DA-cw", role: "wp", dir: "a2b" }, { id: "DA-ccw", role: "wp", dir: "b2a" } ] }
      ],
      note: "Vòng 4 nút mang STM-16; SNCP không cần sợi riêng cho P – W và P chỉ là hai tuyến khác nhau của cùng luồng VC (trường protPath)."
    },
    services: [
      { id: "s1", from: "A", to: "C", path: ["AB", "BC"], protPath: ["DA", "CD"], ch: 1, kind: "normal", label: "VC-12 #1 A↔C (E1 trạm gốc)" },
      { id: "s2", from: "B", to: "D", path: ["BC", "CD"], protPath: ["AB", "DA"], ch: 2, kind: "normal", label: "VC-4 #2 B↔D" }
    ],
    examples: [
      { id: "cut-uni", title: "Cắt một sợi B→C (chuyển mạch một chiều)",
        desc: "Chỉ sợi B→C của nhịp BC đứt. Luồng s1 chiều A→C mất trên W; chiều C→A vẫn tốt.",
        setup: { direction: "uni", revertive: "non-revertive", holdOffMs: 0, monitoring: "SNC/I" },
        events: [ { atMs: 0, type: "cut", link: "BC", fiber: "BC-cw" } ],
        expect: [
          { node: "C", state: "switched", note: "Bộ chọn s1 (chiều A→C) ở C chuyển sang P (đi qua D) sau phát hiện LOS→AU/TU-AIS; không có byte APS." },
          { node: "A", state: "idle", note: "Bộ chọn s1 (chiều C→A) ở A vẫn chọn W." },
          { node: "D", state: "switched", note: "Bộ chọn s2 (chiều B→D) ở D chuyển sang P (qua A) vì s2 cũng đi qua sợi B→C." }
        ],
        result: "s1 chiều A→C và s2 chiều B→D sống nhờ P, gián đoạn ≈ thời gian phát hiện + < 50 ms; chiều ngược lại không chuyển.",
        source: G841 + " §8.3.2, Hình 7-12 b); §8.6.1.2" },
      { id: "revert-wtr", title: "Cắt cả nhịp B–C, sửa xong → WTR → quay về W (revertive)",
        desc: "Cáp B–C đứt cả hai sợi rồi được hàn lại; chế độ revertive, WTR 5 phút.",
        setup: { direction: "uni", revertive: "revertive", holdOffMs: 0, monitoring: "SNC/I" },
        events: [ { atMs: 0, type: "cut", link: "BC" }, { atMs: 60000, type: "repair", link: "BC" } ],
        expect: [
          { node: "C", state: "switched", note: "Sau khi cắt: s1 chiều A→C chọn P." },
          { node: "A", state: "switched", note: "Sau khi cắt: s1 chiều C→A chọn P (cả hai chiều cùng hỏng nên cả hai bộ chọn chuyển, nhưng mỗi bên tự quyết)." },
          { node: "D", state: "switched", note: "Sau khi cắt: s2 chiều B→D chọn P (qua A)." },
          { node: "B", state: "switched", note: "Sau khi cắt: s2 chiều D→B chọn P (qua A)." },
          { node: "C", state: "wtr", note: "t = 60 s: W lành, bắt đầu WTR 300 s, vẫn chọn P." },
          { node: "C", state: "idle", note: "t = 360 s: hết WTR → NR → chọn lại W (một lần gián đoạn ngắn nữa)." },
          { node: "A", state: "idle", note: "t = 360 s: tương tự ở A." },
          { node: "D", state: "idle", note: "t = 360 s: bộ chọn s2 ở D về W." },
          { node: "B", state: "idle", note: "t = 360 s: bộ chọn s2 ở B về W." }
        ],
        result: "s1 và s2 (cả hai đi qua nhịp B–C) chuyển sang P ở cả hai đầu; hai lần gián đoạn ngắn: lúc cắt và lúc quay về W sau WTR.",
        source: G841 + " §8.6.1.2.1" },
      { id: "snc-n-sd", title: "Lỗi bit trên cả nhịp B–C (hai chiều): SNC/N chuyển, SNC/I đứng yên",
        desc: "Cả hai sợi của nhịp B–C (B→C và C→B) bị suy giảm: BER cao nhưng không mất tín hiệu. Hai chiều của s1 (VC-12) và hai chiều của s2 (VC-4) đều có tuyến W đi qua nhịp này. Chạy với SNC/N; đổi sang SNC/I để thấy không có gì xảy ra. Muốn xem suy giảm chỉ một chiều, chọn ví dụ kế tiếp.",
        setup: { direction: "uni", revertive: "non-revertive", holdOffMs: 0, monitoring: "SNC/N" },
        events: [ { atMs: 0, type: "sd", link: "BC" } ],
        expect: [
          { node: "C", svc: "s1", state: "switched", note: "SNC/N: TSD (lỗi BIP-2 trong V5 của s1 chiều A→C vượt ngưỡng) → chọn P (A→D→C). Với SNC/I: vẫn idle vì SNC/I không có tiêu chí SD." },
          { node: "A", svc: "s1", state: "switched", note: "Chiều C→A của s1 đi sợi C→B cũng bị suy giảm nên bộ chọn ở A cũng chuyển (SNC/N), độc lập với C." },
          { node: "D", svc: "s2", state: "switched", note: "s2 chiều B→D đi sợi B→C: lỗi B3 của VC-4 vượt ngưỡng → bộ chọn ở D chuyển sang P (B→A→D)." },
          { node: "B", svc: "s2", state: "switched", note: "s2 chiều D→B đi sợi C→B: bộ chọn ở B chuyển sang P (D→A→B)." }
        ],
        result: "Suy giảm cả hai chiều: cả 4 bộ chọn (s1 ở A và C, s2 ở B và D) tự chuyển sang P, không cần APS. Chỉ SNC/N bảo vệ được suy giảm chất lượng; SNC/I chỉ phản ứng với hỏng hẳn của lớp server.",
        source: G841 + " §8.4.1.2" },
      { id: "snc-n-sd-uni", title: "Lỗi bit chỉ một chiều (sợi B→C): chỉ đầu thu chiều đó chuyển",
        desc: "Chỉ sợi B→C bị suy giảm; sợi C→B vẫn tốt. Trên sợi B→C có s1 chiều A→C và s2 chiều B→D. Chiều ngược lại của cả hai luồng đi sợi C→B nên không bị gì. SNCP 1+1 một chiều không có APS, nên A và B không được báo và cũng không cần làm gì.",
        setup: { direction: "uni", revertive: "non-revertive", holdOffMs: 0, monitoring: "SNC/N" },
        events: [ { atMs: 0, type: "sd", link: "BC", fiber: "BC-cw" } ],
        expect: [
          { node: "C", svc: "s1", state: "switched", note: "SNC/N: TSD trên s1 chiều A→C → bộ chọn ở C chọn P (A→D→C)." },
          { node: "D", svc: "s2", state: "switched", note: "SNC/N: TSD trên s2 chiều B→D → bộ chọn ở D chọn P (B→A→D)." },
          { node: "A", svc: "s1", state: "idle", note: "s1 chiều C→A đi sợi C→B, không suy giảm → bộ chọn ở A vẫn ở W. Sau sự cố, hai chiều của s1 đi hai tuyến khác nhau (trễ hai chiều khác nhau)." },
          { node: "B", svc: "s2", state: "idle", note: "s2 chiều D→B đi sợi C→B, không suy giảm → bộ chọn ở B vẫn ở W." }
        ],
        result: "Suy giảm một chiều chỉ làm chuyển bộ chọn ở đầu thu của chiều bị suy giảm (C và D); đầu kia (A và B) đứng yên. Đây là chuyển mạch một chiều đúng nghĩa. Muốn hai đầu cùng chuyển thì phải dùng chuyển mạch hai chiều có APS (như ODUk SNCP hoặc MSP hai chiều).",
        source: G841 + " §8.3.2, §8.4.1.2" },
      { id: "snc-n-tim", title: "DXC đấu nhầm (TIM) trên W: SNC/N chuyển, SNC/I đứng yên",
        desc: "Tại B, DXC đấu nhầm: VC-12 s1 trên tuyến W (B→C) mang nhận dạng đường (J2 của VC-12; VC-4 thì J1) của luồng khác nên C thấy TIM. Tín hiệu vẫn liên tục, lớp đoạn ghép không báo lỗi, AU/TU không bị AIS. Chạy với SNC/N; đổi sang SNC/I để thấy bộ chọn không nhúc nhích. Lỗi chỉ gắn với luồng s1, không phải cả sợi B→C: s2 đi cùng sợi nhưng đấu đúng.",
        setup: { direction: "uni", revertive: "non-revertive", holdOffMs: 0, monitoring: "SNC/N" },
        events: [ { atMs: 0, type: "defect", link: "BC", fiber: "BC-cw", svc: "s1", trigger: "TIM" },
                  { atMs: 10000, type: "clear-defect", link: "BC", fiber: "BC-cw", svc: "s1", trigger: "TIM" } ],
        expect: [
          { node: "C", svc: "s1", state: "switched", note: "SNC/N: TSF do TIM (so J1/J2 nhận được với mong đợi) → bộ chọn s1 chiều A→C chọn P (A→D→C). Với SNC/I: bộ chọn vẫn ở W vì SNC/I chỉ dựa vào AIS/LOP của lớp server, không đọc J1/J2." },
          { node: "A", svc: "s1", state: "idle", note: "Chiều C→A của s1 đi tuyến C→B→A, không có TIM nên bộ chọn ở A vẫn ở W." },
          { node: "D", svc: "s2", state: "idle", note: "s2 (VC-4) đi cùng sợi B→C nhưng đấu đúng nên J1 đúng: bộ chọn s2 ở D vẫn ở W." },
          { node: "C", svc: "s1", state: "switched", note: "t = 10 s: hết TIM; non-revertive nên C ở lại P (NR), không quay về W." }
        ],
        result: "Chỉ SNC/N cứu được lỗi nhận dạng đường (TIM) và VC không trang bị (UNEQ); SNC/I không thấy gì vì lớp đoạn ghép vẫn lành. Lỗi chỉ tác động đúng luồng s1.",
        source: G841 + " §8.4.1.2; " + G806 + " §6.2.2.2 Bảng 6-3; " + G8081 + " §11.2" },  // CẦN KIỂM: thời gian phát hiện TIM (2 ms) do mô phỏng chọn, chuẩn không định
      { id: "snc-i-ais", title: "TU-AIS trên W: SNC/I lẫn SNC/N đều chuyển",
        desc: "Con trỏ TU-12 của s1 trên tuyến W (B→C) vào trạng thái AIS (ví dụ khối thích ứng ở B lỗi hoặc lớp server chèn AIS riêng cho luồng này), trong khi tuyến P vẫn bình thường. Đây là lỗi của lớp server nên SNC/I thấy; SNC/N cũng thấy. Với VC-4 như s2, dấu hiệu tương ứng là AU-AIS. Nếu AIS đến từ phía trước miền bảo vệ thì cả W và P cùng lỗi nên không chuyển.",
        setup: { direction: "uni", revertive: "non-revertive", holdOffMs: 0, monitoring: "SNC/I" },
        events: [ { atMs: 0, type: "defect", link: "BC", fiber: "BC-cw", svc: "s1", trigger: "TU-AIS" },
                  { atMs: 10000, type: "clear-defect", link: "BC", fiber: "BC-cw", svc: "s1", trigger: "TU-AIS" } ],
        expect: [
          { node: "C", svc: "s1", state: "switched", note: "SNC/I: SSF từ chức năng thích ứng TU (TU-AIS) → bộ chọn s1 chiều A→C chọn P. SNC/N cũng chuyển vì TSF gồm cả AIS." },
          { node: "A", svc: "s1", state: "idle", note: "Chiều C→A của s1 không bị AIS nên bộ chọn ở A vẫn ở W." },
          { node: "C", svc: "s1", state: "switched", note: "t = 10 s: hết TU-AIS; non-revertive nên C ở lại P." }
        ],
        result: "Lỗi do lớp server (AIS/LOP) được cả SNC/I và SNC/N bảo vệ; khác biệt giữa hai kiểu chỉ lộ ra với TIM, UNEQ và lỗi bit.",
        source: G841 + " §8.4.1.2, §8.6.1.2; " + G783 + " Phụ lục A.1.2; " + G8081 + " §11.2" },
      { id: "fs-p-fail", title: "Forced switch sang P rồi P bị cắt – luồng mất!",
        desc: "Ra lệnh FS-P ở C (ví dụ để bảo dưỡng tuyến W). Lệnh chỉ ép bộ chọn của s1 (VC-12, chiều A→C) tại C: một nhóm bảo vệ SNCP là một luồng, một chiều. Sau đó sợi D→C đứt – sợi này nằm trên tuyến P của s1 (A→D→C) và cũng trên tuyến W của s2 (D→C→B). Kết quả: s1 chiều A→C mất, s2 (VC-4) vẫn sống.",
        setup: { direction: "uni", revertive: "non-revertive", holdOffMs: 0, monitoring: "SNC/I" },
        events: [ { atMs: 0, type: "cmd", node: "C", cmd: { role: "fs", target: "p", svc: "s1" } }, { atMs: 5000, type: "cut", link: "CD", fiber: "CD-ccw" } ],
        expect: [
          { node: "C", svc: "s1", state: "switched", note: "FS-P chỉ ép bộ chọn của s1 chiều A→C tại C. s2 (VC-4) chỉ đi xuyên C, C không có bộ chọn cho s2 nên không bị ép; chiều C→A của s1 là bộ chọn khác (ở A) cũng không bị ép." },
          { node: "C", svc: "s1", state: "switched", note: "P hỏng nhưng FS cao hơn SF và không bị SF trên P ghi đè (Bảng 8-1 Chú thích 1) → bộ chọn s1 vẫn ở P, s1 chiều A→C mất cho tới khi Clear." },
          { node: "B", svc: "s2", state: "switched", note: "Sợi D→C là tuyến W của s2 chiều D→B (D→C→B): B nhận AU-AIS (SNC/I) nên tự chuyển bộ chọn s2 sang P (D→A→B). Việc này độc lập với lệnh FS ở C, nên s2 vẫn sống." }
        ],
        result: "Chỉ s1 (VC-12 chiều A→C) mất vì bộ chọn bị ép FS-P mà P lại hỏng. s2 (VC-4) không mất: C không có bộ chọn s2 nên lệnh không chạm tới nó, và B tự chuyển s2 chiều D→B sang P. Khác MSP/ODU có APS (SF-P cao hơn FS), SNCP 1+1 không APS giữ Forced switch dù P hỏng – phải Clear lệnh trước khi rời trạm.",
        source: G841 + " §6.6 (SNCP áp dụng riêng từng VC-n), §8.4.1.1, Bảng 8-1 Chú thích 1; " + G8081 + " §11.2" }
    ],
    pitfalls: [
      "SNCP 1+1 một chiều KHÔNG dùng K1/K2 hay bất kỳ byte APS nào – K1/K2 là của đoạn ghép (MSP/MS-SPRing).",
      "Hai chiều của cùng một luồng có thể đi trên hai tuyến khác nhau sau sự cố (một chiều trên W, một chiều trên P) → trễ hai chiều khác nhau.",
      "SNC/I không thấy lỗi bit (SD), UNEQ hay TIM; muốn bảo vệ cả các lỗi đó phải chọn SNC/N.",
      "Forced switch không bị SF trên P ghi đè (Bảng 8-1 Chú thích 1): quên Clear lệnh FS-P có thể làm mất luồng khi P hỏng.",
      "Non-revertive ở SNCP dùng NR (G.841 §8.6.1.2.2), không có trạng thái DNR như MSP.",
      "Hold-off dùng khi có bảo vệ lồng nhau (vd SNCP chạy trên MS-SPRing): để lớp dưới chuyển trước, hoặc để bù chênh lệch trễ giữa tuyến ngắn và tuyến dài (G.808.1 §14).",
      "SNCP bảo vệ được cả hỏng nút trung gian (B hỏng → C chọn tuyến qua D) vì W và P đi qua các nút khác nhau – MSP tuyến tính thì không."
    ],
    frames: ["vc-4", "vc-12-e1"], related: ["odu-sncp", "ms-spring-2f"]
  });

  // ===================================================================================================
  // 2. MSP 1+1 (G.841 §7.1)
  // ===================================================================================================
  function linearNodes(left, right) {
    return [ { id: "A", label: left, x: 15, y: 50 }, { id: "C", label: right, x: 85, y: 50 } ];
  }
  function lf(id, role, dir, ch) { return { id: id, role: role, dir: dir, ch: ch }; }
  function L(node, k1, k2, note, state) { var o = { node: node, bytes: { K1: k1, K2: k2 }, note: note }; if (state) o.state = state; return o; }
  // Một dòng bảng G.841: [C→A K1, K2, A→C K1, K2] → hai dòng expect
  function row(n, tbl, cK1, cK2, aK1, aK2, cNote, aNote, cState, aState) {
    return [ L("C", cK1, cK2, tbl + " dòng " + n + " (C→A)" + (cNote ? ": " + cNote : ""), cState),
             L("A", aK1, aK2, tbl + " dòng " + n + " (A→C)" + (aNote ? ": " + aNote : ""), aState) ];
  }
  function flat(a) { return [].concat.apply([], a); }

  SCH.push({
    id: "msp-1p1", order: 20, family: "sdh", kind: "linear", layer: "MS (đoạn ghép)",
    name: "MSP 1+1 tuyến tính (bảo vệ đoạn ghép)", short: "MSP 1+1", standard: G841 + " §7.1; " + G783 + " §11.4.1",
    summary: "Một đoạn ghép bảo vệ dành riêng cho một đoạn làm việc giữa hai thiết bị kề nhau (thường là hai cổng STM-N trên hai card quang). Cầu cố định: tín hiệu luôn gửi trên cả W và P; đầu thu chọn. Một chiều: mỗi đầu tự chọn, K1 chỉ để thông báo. Hai chiều: K1/K2 phối hợp để hai đầu cùng chọn P.",
    steps: [
      "Bình thường: A và C gửi STM-N trên cả W1 và P (cầu cố định); bộ chọn lấy W1; K1 = 0000 0000 (NR, null).",
      "Sợi W1 hướng A→C đứt: C phát hiện SF (LOS/LOF/MS-AIS/dEXC), phát K1 = 1101 0001 (SF, kênh 1) trên đoạn P.",
      "A nhận K1 giống nhau 3 khung liên tiếp, trả K1 = 0010 0001 (RR) và K2 = 0001 0 000 (đang bắc cầu kênh 1; bit 5 = 0 nghĩa là 1+1).",
      "C thấy K2 nhận được (kênh 1) khớp K1 mình gửi (kênh 1) → chọn P; A cũng thấy khớp → chọn P: chuyển hai chiều xong.",
      "Sửa W1: non-revertive (mặc định) → C phát DNR 0001 0001, lưu lượng ở lại P; revertive → WTR rồi NR, quay về W1.",
      "Chế độ một chiều: chỉ C chọn P; A không phát RR (K1 luôn là yêu cầu cục bộ)."
    ],
    arch: "1+1", direction: ["bi", "uni"],
    revertive: { allowed: ["non-revertive", "revertive"], default: "non-revertive", note: "Mặc định của mô phỏng (G.841 không quy định mặc định). Non-revertive chỉ áp dụng cho kiến trúc 1+1 (§7.1.1.3). Bảng 7-6 là ví dụ hai chiều non-revertive." },
    triggers: TRIG_MS,
    aps: linearAps(true),
    requests: linearRequests(false),
    status: LINEAR_STATUS,
    commands: linearCommands(true),
    timers: {
      holdOffMs: { min: 0, max: 0, step: 100, default: 0 },
      wtrS: { min: 60, max: 720, default: 300 },
      switchMs: 50, propUsPerKm: 5,
      note: "G.841 §7.1 và G.783 §11.4.1 không định nghĩa hold-off cho MSP (giữ 0). Thời gian chuyển: G.783 §11.4.1.1 dẫn về G.841; mục tiêu mạng 50 ms có thể không đạt trên đoạn ghép rất dài (vệ tinh, cáp biển, nhiều trạm lặp) do trễ lan truyền (G.783 §11.4.1 NOTE 1). WTR 1–12 phút, chỉnh được (G.783 §11.4.1.1). Mismatch K1/K2 kéo dài 50 ms → báo lỗi giao thức. propUsPerKm 5 là trễ vật lý gần đúng của sợi."
    },
    topology: {
      nodes: linearNodes("ADM A", "ADM C"),
      links: [ { id: "AC", a: "A", b: "C", km: 60, fibers: [ lf("W1-ac", "w", "a2b", 1), lf("W1-ca", "w", "b2a", 1), lf("P-ac", "p", "a2b", 0), lf("P-ca", "p", "b2a", 0) ] } ],
      note: "Tên trạm A và C giữ đúng như các bảng ví dụ của G.841. Kênh 0 = đoạn bảo vệ / null signal."
    },
    services: [ { id: "w1", from: "A", to: "C", path: ["AC"], ch: 1, kind: "normal", label: "STM-16 W1 (63 × 16 E1, …)" } ],
    examples: [
      { id: "t7-6", title: "Bảng 7-6: W1 đứt, sửa (non-revertive), rồi P suy giảm",
        desc: "1+1 hai chiều tương thích 1:n, non-revertive. W1 hướng A→C hỏng; sửa xong lưu lượng ở lại P (DNR); sau đó P hướng A→C suy giảm nên quay về W1; cuối cùng P lành.",
        setup: { direction: "bi", revertive: "non-revertive", holdOffMs: 0 },
        events: [ { atMs: 0, type: "cut", link: "AC", fiber: "W1-ac" }, { atMs: 2000, type: "repair", link: "AC", fiber: "W1-ac" },
                  { atMs: 4000, type: "sd", link: "AC", fiber: "P-ac" }, { atMs: 6000, type: "clear-sd", link: "AC", fiber: "P-ac" } ],
        expect: flat([
          row(1, "Bảng 7-6", "0000 0000", "0000 0 000", "0000 0000", "0000 0 000", "bộ chọn nhả (W1)", "bộ chọn nhả", "idle", "idle"),
          row(2, "Bảng 7-6", "1101 0001", "0000 0 000", "0000 0000", "0000 0 000", "phát hiện SF – yêu cầu bắc cầu kênh 1"),
          row(3, "Bảng 7-6", "1101 0001", "0000 0 000", "0010 0001", "0001 0 000", "", "báo đã bắc cầu kênh 1, RR"),
          row(4, "Bảng 7-6", "1101 0001", "0001 0 000", "0010 0001", "0001 0 000", "báo bắc cầu kênh 1, chọn P", "", "switched"),
          row(5, "Bảng 7-6", "1101 0001", "0001 0 000", "0010 0001", "0001 0 000", "", "chọn P – chuyển hai chiều xong", "switched", "switched"),
          row(6, "Bảng 7-6", "0001 0001", "0001 0 000", "0010 0001", "0001 0 000", "W1 lành – gửi DNR, giữ P", "", "switched", "switched"),
          row(7, "Bảng 7-6", "1011 0000", "0001 0 000", "0010 0001", "0001 0 000", "P suy giảm hướng A→C – SD null, chọn W1", "", "idle"),
          row(8, "Bảng 7-6", "1011 0000", "0001 0 000", "0010 0000", "0000 0 000", "", "RR null, bỏ báo bắc cầu, chọn W1", "idle", "idle"),
          row(9, "Bảng 7-6", "1011 0000", "0000 0 000", "0010 0000", "0000 0 000", "bỏ báo bắc cầu"),
          row(10, "Bảng 7-6", "0000 0000", "0000 0 000", "0010 0000", "0000 0 000", "P lành – NR"),
          row(11, "Bảng 7-6", "0000 0000", "0000 0 000", "0000 0000", "0000 0 000", "", "NR", "idle", "idle")
        ]),
        result: "W1 hỏng: lưu lượng hai chiều sang P; W1 lành vẫn ở P (non-revertive); P suy giảm thì quay về W1. K2 bit 5 = 0 (1+1) suốt quá trình.",
        source: G841 + " §7.1.4.5.1, Bảng 7-6" },
      { id: "uni-sf", title: "1+1 một chiều: W1 A→C đứt, chỉ C chuyển",
        desc: "Cùng sự cố nhưng chế độ một chiều: C tự chọn P theo yêu cầu cục bộ; K1 chỉ để báo cho A biết; A không trả RR và không chuyển.",
        setup: { direction: "uni", revertive: "non-revertive", holdOffMs: 0 },
        events: [ { atMs: 0, type: "cut", link: "AC", fiber: "W1-ac" }, { atMs: 2000, type: "repair", link: "AC", fiber: "W1-ac" } ],
        expect: [
          L("C", "1101 0001", "0000 0 000", "SF kênh 1; K2 = null vì K1 nhận từ A là null (§7.1.1.5); C chọn P ngay theo yêu cầu cục bộ", "switched"),
          L("A", "0000 0000", "0001 0 000", "K1 vẫn là yêu cầu cục bộ NR (không RR – §7.1.1.2.2); K2 báo bắc cầu kênh 1 vì K1 nhận được chỉ kênh 1", "idle"),
          L("C", "0001 0001", "0000 0 000", "W1 lành – non-revertive: DNR, vẫn chọn P", "switched")
        ],
        result: "Chỉ hướng A→C chuyển sang P; hướng C→A vẫn trên W1. Không cần chờ đầu xa nên nhanh hơn hai chiều.",
        source: G841 + " §7.1.4.4, §7.1.1.2.2, §7.1.1.5 (chuỗi byte suy ra từ quy tắc, không phải bảng nguyên văn)" },
      { id: "bi-revert", title: "1+1 hai chiều revertive: sửa xong → WTR → về W1",
        desc: "Như Bảng 7-6 nhưng chế độ revertive: sau khi W1 lành, C chờ WTR rồi phát NR; hai đầu nhả bộ chọn về W1.",
        setup: { direction: "bi", revertive: "revertive", holdOffMs: 0 },
        events: [ { atMs: 0, type: "cut", link: "AC", fiber: "W1-ac" }, { atMs: 2000, type: "repair", link: "AC", fiber: "W1-ac" } ],
        expect: [
          L("C", "1101 0001", "0001 0 000", "đã chuyển hai chiều (như Bảng 7-6 dòng 5)", "switched"),
          L("A", "0010 0001", "0001 0 000", "RR kênh 1", "switched"),
          L("C", "0110 0001", "0001 0 000", "W1 lành – WTR, giữ P", "wtr"),
          L("A", "0010 0001", "0001 0 000", "RR trả lời WTR (§7.1.1.3)", "switched"),
          L("C", "0000 0000", "0001 0 000", "hết WTR – NR null: K1 gửi (0) ≠ K2 nhận (1) → nhả bộ chọn về W1", "idle"),
          L("A", "0000 0000", "0000 0 000", "nhận NR null → NR, K2 null; nhả bộ chọn", "idle"),
          L("C", "0000 0000", "0000 0 000", "K1 nhận là null → K2 null; khôi phục xong", "idle")
        ],
        result: "Hai lần gián đoạn ngắn (lúc hỏng và lúc quay về sau WTR). Revertive giữ lưu lượng trên đoạn W đã quy hoạch.",
        source: G841 + " §7.1.4.5.1 (revertive như §7.1.4.1), §7.1.1.3, §7.1.1.5 (chuỗi byte suy ra từ quy tắc)" }
    ],
    pitfalls: [
      "MSP chỉ bảo vệ một đoạn ghép giữa hai thiết bị kề nhau – không bảo vệ được hỏng nút (G.841 §6.7).",
      "K1/K2 được đọc trên đoạn BẢO VỆ; MS-RDI (K2 bit 6–8 = 110) gửi ở chiều ngược lại của chính đoạn làm việc bị hỏng (từ nút phát hiện về đầu kia), không phải trên P – nên bảng ví dụ (đọc trên P) vẫn ghi 000.",
      "1+1 một chiều vẫn gửi K1 để báo trạng thái, nhưng đầu thu chọn hoàn toàn theo yêu cầu cục bộ – không chờ đầu xa.",
      "Một đầu cấu hình một chiều, đầu kia hai chiều → yêu cầu/xác nhận không khớp trong 50 ms, bộ chọn nhả và báo lỗi giao thức.",
      "Nối 1+1 với 1:1 (bit 5 K2 khác nhau) cũng gây mismatch; 1:1 có thể cấu hình để chạy như 1+1 (§7.1.4.1).",
      "SF trên đoạn bảo vệ phát bằng mã SF với kênh 0 và có ưu tiên cao hơn Forced switch (Bảng 7-1 Chú thích 1) – khác SNCP không APS.",
      "Lệnh Clear ở G.841 (1998) xoá cả WTR; thiết bị theo định nghĩa G.783 cũ thì không."
    ],
    frames: ["stm-1"], related: ["msp-1n", "ms-spring-2f"]
  });

  // ===================================================================================================
  // 3. MSP 1:n (G.841 §7.1, Bảng 7-5)
  // ===================================================================================================
  SCH.push({
    id: "msp-1n", order: 30, family: "sdh", kind: "linear", layer: "MS (đoạn ghép)",
    name: "MSP 1:n tuyến tính có extra traffic", short: "MSP 1:n", standard: G841 + " §7.1; " + G783 + " §11.4.1",
    summary: "Một đoạn bảo vệ dùng chung cho n đoạn làm việc (n ≤ 14). Lúc bình thường đoạn bảo vệ mang extra traffic (kênh 15). Khi một đoạn W hỏng, extra traffic bị cắt, tín hiệu của đoạn hỏng được bắc cầu lên P. APS bắt buộc (kể cả một chiều, vì đầu phát phải biết bắc cầu kênh nào – §7.1.1.6.2); hai chiều: ba pha (yêu cầu → bắc cầu + RR → chọn); một chiều: không có RR (§7.1.4.3). Nếu nhiều đoạn cùng hỏng, yêu cầu ưu tiên cao hơn thắng.",
    steps: [
      "Bình thường: P mang extra traffic; K1 = 0000 1111 (NR, kênh 15), K2 = 1111 1 000 (bắc cầu extra traffic, bit 5 = 1 nghĩa là 1:n).",
      "W2 suy giảm hướng A→C: C (tail-end) phát K1 = 1010 0010 (SD ưu tiên thấp, kênh 2), nhả cầu và bộ chọn extra traffic (K2 = 0000).",
      "A (head-end) xác nhận sau 3 khung, so ưu tiên, bắc cầu kênh 2 lên P, trả K1 = 0010 0010 (RR) và K2 = 0010 1 000.",
      "C thấy K2 = 2 khớp K1 = 2 → chọn kênh 2 từ P và bắc cầu kênh 2; A thấy K2 = 2 → chọn: xong ba pha.",
      "W1 hỏng hướng C→A (SF cao hơn SD): A phát 1100 0001; C trả RR kênh 1; kênh 2 mất bảo vệ cho tới khi W1 lành.",
      "Sửa xong: WTR (revertive) → hết giờ phát NR kênh 15 → hai đầu nhả kênh thường, bắc cầu lại và chọn extra traffic."
    ],
    arch: "1:n", nMax: 14, direction: ["bi", "uni"],
    revertive: { allowed: ["revertive"], default: "revertive", note: "Non-revertive chỉ áp dụng cho 1+1 (§7.1.1.3); có extra traffic thì luôn revertive để trả lại extra traffic." },
    triggers: TRIG_MS,
    aps: linearAps(false),
    requests: linearRequests(true),
    status: LINEAR_STATUS,
    commands: linearCommands(false),
    timers: {
      holdOffMs: { min: 0, max: 0, step: 100, default: 0 },
      wtrS: { min: 60, max: 720, default: 300 },
      switchMs: 50, propUsPerKm: 5,
      note: "Như MSP 1+1. Mẫu cấu hình: các đoạn W1–W3 ưu tiên thấp (như Bảng 7-5: SF-L 1100, SD-L 1010). G.841 §7.1 không nêu thời gian riêng cho trường hợp có extra traffic; suy luận: có thể dài hơn vì phải gỡ extra traffic trước (chuẩn chỉ nói điều này cho vòng, §7.2.2 mục 1)."
    },
    topology: {
      nodes: linearNodes("ADM A", "ADM C"),
      links: [ { id: "AC", a: "A", b: "C", km: 80, fibers: [
        lf("W1-ac", "w", "a2b", 1), lf("W1-ca", "w", "b2a", 1), lf("W2-ac", "w", "a2b", 2), lf("W2-ca", "w", "b2a", 2),
        lf("W3-ac", "w", "a2b", 3), lf("W3-ca", "w", "b2a", 3), lf("P-ac", "p", "a2b", 0), lf("P-ca", "p", "b2a", 0) ] } ],
      note: "n = 3 đoạn làm việc + 1 đoạn bảo vệ (kênh 0); extra traffic dùng số kênh 15."
    },
    services: [
      { id: "w1", from: "A", to: "C", path: ["AC"], ch: 1, kind: "normal", label: "W1 – STM-16 lưu lượng thường #1" },
      { id: "w2", from: "A", to: "C", path: ["AC"], ch: 2, kind: "normal", label: "W2 – STM-16 lưu lượng thường #2" },
      { id: "w3", from: "A", to: "C", path: ["AC"], ch: 3, kind: "normal", label: "W3 – STM-16 lưu lượng thường #3" },
      { id: "et", from: "A", to: "C", path: ["AC"], ch: 15, kind: "extra", label: "Extra traffic trên P (kênh 15)" }
    ],
    examples: [
      { id: "t7-5", title: "Bảng 7-5: SD trên W2, SF trên W1 chiếm quyền, sửa → WTR → trả extra traffic",
        desc: "1:n hai chiều có extra traffic. W2 suy giảm hướng A→C; sau đó W1 hỏng hướng C→A (ưu tiên cao hơn) chiếm P; W1 lành → WTR bị SD W2 chiếm → W2 lên lại P; W2 lành → WTR → extra traffic về P.",
        setup: { direction: "bi", revertive: "revertive", holdOffMs: 0 },
        events: [ { atMs: 0, type: "sd", link: "AC", fiber: "W2-ac" }, { atMs: 1000, type: "cut", link: "AC", fiber: "W1-ca" },
                  { atMs: 3000, type: "repair", link: "AC", fiber: "W1-ca" }, { atMs: 5000, type: "clear-sd", link: "AC", fiber: "W2-ac" } ],
        expect: flat([
          row(1, "Bảng 7-5", "0000 1111", "1111 1 000", "0000 1111", "1111 1 000", "extra traffic bắc cầu và được chọn", "extra traffic bắc cầu và được chọn", "idle", "idle"),
          row(2, "Bảng 7-5", "1010 0010", "0000 1 000", "0000 1111", "1111 1 000", "SD W2 – yêu cầu bắc cầu W2; nhả cầu, nhả bộ chọn (extra traffic bị cắt)"),
          row(3, "Bảng 7-5", "1010 0010", "0000 1 000", "0010 0010", "0010 1 000", "", "nhả bộ chọn; RR W2; bắc cầu W2", "", "bridged"),
          row(4, "Bảng 7-5", "1010 0010", "0010 1 000", "0010 0010", "0010 1 000", "chọn W2 từ P; bắc cầu W2", "", "switched"),
          row(5, "Bảng 7-5", "1010 0010", "0010 1 000", "0010 0010", "0010 1 000", "", "chọn W2 – chuyển hai chiều xong", "switched", "switched"),
          row(6, "Bảng 7-5", "1010 0010", "0010 1 000", "1100 0001", "0000 1 000", "", "W1 hỏng hướng C→A – SF W1 (chiếm quyền); nhả bộ chọn, nhả cầu"),
          row(7, "Bảng 7-5", "0010 0001", "0001 1 000", "1100 0001", "0000 1 000", "nhả bộ chọn W2; RR W1; bắc cầu W1", "", "bridged"),
          row(8, "Bảng 7-5", "0010 0001", "0001 1 000", "1100 0001", "0001 1 000", "", "chọn W1; bắc cầu W1", "", "switched"),
          row(9, "Bảng 7-5", "0010 0001", "0001 1 000", "1100 0001", "0001 1 000", "chọn W1 – xong (W2 mất bảo vệ)", "", "switched", "switched"),
          row(10, "Bảng 7-5", "0010 0001", "0001 1 000", "0110 0001", "0001 1 000", "", "W1 lành – WTR", "", "wtr"),
          row(11, "Bảng 7-5", "1010 0010", "0000 1 000", "0110 0001", "0001 1 000", "W2 vẫn suy giảm – yêu cầu W2 (SD cao hơn WTR); nhả bộ chọn, nhả cầu"),
          row(12, "Bảng 7-5", "1010 0010", "0000 1 000", "0010 0010", "0010 1 000", "", "RR W2; bắc cầu W2; nhả bộ chọn"),
          row(13, "Bảng 7-5", "1010 0010", "0010 1 000", "0010 0010", "0010 1 000", "bắc cầu W2; chọn W2", "", "switched"),
          row(14, "Bảng 7-5", "1010 0010", "0010 1 000", "0010 0010", "0010 1 000", "", "chọn W2 – xong", "switched", "switched"),
          row(15, "Bảng 7-5", "0110 0010", "0010 1 000", "0010 0010", "0010 1 000", "W2 lành – WTR W2", "", "wtr", "switched"),
          row(16, "Bảng 7-5", "0000 1111", "0000 1 000", "0010 0010", "0010 1 000", "hết WTR – NR kênh 15 (yêu cầu bắc cầu extra traffic); nhả bộ chọn, nhả cầu", "", "idle"),
          row(17, "Bảng 7-5", "0000 1111", "0000 1 000", "0000 1111", "1111 1 000", "", "NR kênh 15; bắc cầu extra traffic; nhả bộ chọn", "", "idle"),
          row(18, "Bảng 7-5", "0000 1111", "1111 1 000", "0000 1111", "1111 1 000", "bắc cầu extra traffic; chọn extra traffic"),
          row(19, "Bảng 7-5", "0000 1111", "1111 1 000", "0000 1111", "1111 1 000", "", "chọn extra traffic – xong", "idle", "idle")
        ]),
        result: "Extra traffic bị cắt suốt thời gian P bận; W2 được bảo vệ, bị W1 (SF) chiếm quyền rồi được bảo vệ lại; cuối cùng extra traffic trở về P.",
        source: G841 + " §7.1.4.2, Bảng 7-5" },
      { id: "fs-w3", title: "Forced switch W3 rồi Clear (không có WTR)",
        desc: "Ra lệnh Forced switch W3 tại A (ví dụ trước khi thay card W3), sau đó Clear. Lệnh ngoài không qua WTR.",
        setup: { direction: "bi", revertive: "revertive", holdOffMs: 0 },
        events: [ { atMs: 0, type: "cmd", node: "A", cmd: { role: "fs", target: "w", ch: 3 } }, { atMs: 10000, type: "cmd", node: "A", cmd: { role: "clear", target: "none" } } ],
        expect: [
          L("A", "1110 0011", "0000 1 000", "FS W3: yêu cầu bắc cầu W3; nhả cầu và bộ chọn extra traffic"),
          L("C", "0010 0011", "0011 1 000", "RR W3; bắc cầu W3", "bridged"),
          L("A", "1110 0011", "0011 1 000", "K2 nhận = 3 khớp K1 gửi = 3 → chọn W3; bắc cầu W3 theo K1 nhận", "switched"),
          L("C", "0010 0011", "0011 1 000", "K2 nhận = 3 → chọn W3 – xong", "switched"),
          L("A", "0000 1111", "0000 1 000", "Clear: NR kênh 15 ngay (không WTR); nhả bộ chọn, nhả cầu", "idle"),
          L("C", "0000 1111", "1111 1 000", "NR kênh 15; bắc cầu extra traffic", "idle"),
          L("A", "0000 1111", "1111 1 000", "bắc cầu và chọn extra traffic", "idle")
        ],
        result: "W3 chạy trên P suốt thời gian lệnh FS; Clear trả ngay về W3 và extra traffic về P (WTR chỉ áp cho SF/SD).",
        source: G841 + " §7.1.2.1 mục 3, §7.1.1.3, §7.1.1.6.3, §7.1.1.7.3 (chuỗi byte suy ra theo cùng trình tự Bảng 7-5)" }
    ],
    pitfalls: [
      "Extra traffic không có bảo vệ: nó bị cắt ngay khi bất kỳ đoạn W nào cần P, và chỉ trở lại sau khi WTR hết.",
      "Một đoạn P chỉ cứu được một đoạn W tại một thời điểm: hai đoạn cùng hỏng thì đoạn có yêu cầu ưu tiên cao hơn (SF > SD, mức cao > mức thấp, cùng mức thì số kênh nhỏ hơn) thắng.",
      "Ưu tiên cao/thấp là cấu hình theo từng đoạn: Bảng 7-5 dùng mức thấp (1100, 1010); 1+1 chỉ có mức cao.",
      "Bộ chọn chỉ chuyển khi số kênh trong K2 nhận được khớp số kênh trong K1 mình gửi – đó là lý do 1:n cần ba pha (yêu cầu → bắc cầu → chọn).",
      "Khi bị chiếm quyền, bộ chọn tạm nhả rồi mới chọn kênh mới (mismatch tạm thời giữa K1 gửi và K2 nhận) – Bảng 7-4/7-5.",
      "Lệnh 'Lockout W# from protection' không hiện trên K-byte và phải đặt ở cả hai đầu khi chạy hai chiều.",
      "Thiết bị theo định nghĩa 1:n của G.783 cũ bỏ extra traffic khi P bị SD và có thể báo mismatch K1/K2 khi nối với thiết bị theo G.841 – quản lý được bỏ qua cảnh báo này (§7.1.1.7.3 Chú thích)."
    ],
    frames: ["stm-1"], related: ["msp-1p1"]
  });

  // ===================================================================================================
  // 4. MS-SPRing 2 sợi (G.841 §7.2)
  // ===================================================================================================
  function ringNodes(names, pos) {
    return names.map(function (n, i) { return { id: n, label: "Nút " + n + " (ID " + (i + 1) + ")", x: pos[i][0], y: pos[i][1], nodeId: i + 1 }; });
  }
  function ringLinks(names, kms, four) {
    return names.map(function (a, i) {
      var b = names[(i + 1) % names.length], id = a + b;
      var f = four
        ? [ { id: id + "-w1", role: "w", dir: "a2b" }, { id: id + "-w2", role: "w", dir: "b2a" }, { id: id + "-p1", role: "p", dir: "a2b" }, { id: id + "-p2", role: "p", dir: "b2a" } ]
        : [ { id: id + "-cw", role: "wp", dir: "a2b" }, { id: id + "-ccw", role: "wp", dir: "b2a" } ];
      return { id: id, a: a, b: b, km: kms[i], fibers: f };
    });
  }
  var N2 = ["A", "B", "C", "D", "E", "F"], ID2 = { A: 1, B: 2, C: 3, D: 4, E: 5, F: 6 };
  function rb2(node, req, dest, path, st, note, state) { return ringByte(ID2, node, req, dest, path, st, note, state); }
  function idle2(node, left, right, etRight) {
    return [ rb2(node, "NR", left, "S", "Idle", "idle", "idle"), rb2(node, "NR", right, "S", etRight ? "ET" : "Idle", etRight ? "idle, nhịp này mang extra traffic" : "idle", "idle") ];
  }
  var RING_TIMERS = function (four) {
    return {
      holdOffMs: { min: 0, max: 0, step: 100, default: 0 },
      wtrS: { min: 60, max: 720, default: 300 },
      switchMs: 50, propUsPerKm: 5,
      note: "Cam kết < 50 ms cho hỏng một nhịp chỉ khi: vòng không có extra traffic, mọi nút đang idle (chỉ nhận K-byte Idle), tổng sợi < 1200 km (§7.2.2 mục 1); giao thức hỗ trợ tối đa 16 nút (§7.2.2 mục 6a). Các trường hợp khác có thể > 50 ms (để gỡ extra traffic, thương lượng yêu cầu cùng tồn tại). G.841 không đặt mục tiêu hold-off cho vòng (§7.2.2 mục 3) → giữ 0. Thời lượng WTR không ghi trong G.841 §7.2; G.783 §11.4.2/§11.4.3 chỉ có tham số MI_WTRTime – dải 1–12 phút lấy theo chức năng MSP G.783 §11.4.1.1 (CẦN KIỂM cho vòng)." +
        " propUsPerKm 5 là trễ vật lý gần đúng của sợi; G.841 không nêu thời gian xử lý mỗi nút."
    };
  };
  SCH.push({
    id: "ms-spring-2f", order: 40, family: "sdh", kind: "ring2f", layer: "MS (AU-4 trên vòng)",
    name: "MS-SPRing 2 sợi (vòng chia sẻ bảo vệ đoạn ghép)", short: "MS-SPRing 2F", standard: G841 + " §6.1, §7.2, Phụ lục I",
    summary: "Vòng tới 16 nút, mỗi nhịp 2 sợi ngược chiều; trên mỗi sợi nửa số AU-4 (1…N/2) là kênh làm việc, nửa còn lại (N/2+1…N) là kênh bảo vệ dùng chung cho cả vòng. Khi một nhịp đứt, hai nút kề nhịp đó bắc cầu lưu lượng lên kênh bảo vệ đi ngược vòng và chuyển nó về lại kênh làm việc ở phía bên kia (ring switch); các nút khác chỉ chuyển tiếp. K1/K2 mang ID nút đích/nguồn và mã đường ngắn/dài.",
    steps: [
      "Idle: mỗi nút gửi về hai phía K1 = NR/ID nút kề, K2 = ID mình/S/Idle (Bảng 7-10); nhịp mang extra traffic ghi mã 011.",
      "Sợi C→D đứt: D phát hiện SF, gửi SF-R tới C trên đường ngắn (K2 bit 5 = 0, kèm MS-RDI) và trên đường dài qua E, F, A, B (bit 5 = 1).",
      "Các nút E, F, A, B thấy yêu cầu không phải cho mình → bỏ extra traffic, vào full pass-through (chuyển tiếp K-byte và kênh bảo vệ).",
      "C nhận yêu cầu đường ngắn trước → trả RR-R trên đường ngắn, phát SF-R trên đường dài; khi nhận yêu cầu đường dài của D thì bắc cầu + chuyển (Br&Sw).",
      "D nhận SF-R đường dài của C → cũng Br&Sw. Lưu lượng C→D giờ đi C→B→A→F→E→D trên kênh bảo vệ (và ngược lại).",
      "Nếu một nút bị cô lập (hỏng nút), hai nút chuyển mạch so ID trong K1/K2 với bản đồ vòng và chèn AU-AIS (squelch) vào các khe đi tới/từ nút đó.",
      "Sửa xong: nút phát hiện lỗi vào WTR, nút kia trả RR-R ngắn + WTR dài; hết WTR → NR + Br → Idle: cả vòng trở về idle, extra traffic được khôi phục."
    ],
    arch: "1:1", direction: ["bi"],
    revertive: { allowed: ["revertive"], default: "revertive", note: "Bắt buộc revertive và chỉ quay về kênh làm việc, không sang bộ kênh bảo vệ khác (§7.2.2 mục 7a). Bắt buộc hai chiều (mục 5)." },
    triggers: TRIG_MS,
    aps: RING_APS,
    requests: ringRequests(false),
    status: RING_STATUS,
    commands: [
      { role: "clear", target: "none", label: "Clear", desc: "Xoá lệnh ngoài và WTR ở nút nhận lệnh; báo hiệu tiếp theo dùng NR (§7.2.4.1.1)." },
      { role: "lockout", scope: "span", target: "span", label: "Lockout of protection – span (LP-S)", desc: "Cấm dùng nhịp cho bảo vệ và cấm ring switch trên toàn vòng." },
      { role: "fs", scope: "ring", target: "span", label: "Forced switch – ring (FS-R)", desc: "Ring switch cưỡng bức cho nhịp (vd trước khi cắt cáp để bảo dưỡng)." },
      { role: "ms", scope: "ring", target: "span", label: "Manual switch – ring (MS-R)", desc: "Ring switch nhân công nếu kênh bảo vệ không SD và không bận yêu cầu cao hơn." },
      { role: "exer", scope: "ring", target: "span", label: "Exerciser – ring (EXER-R)", desc: "Thử ring switch, không bắc cầu/chuyển thật." }
    ],
    timers: RING_TIMERS(false),
    topology: {
      nodes: ringNodes(N2, [[50, 8], [88, 30], [88, 70], [50, 92], [12, 70], [12, 30]]),
      links: ringLinks(N2, [40, 55, 30, 60, 45, 50], false),
      note: "STM-16 hai sợi: AU-4 #1–8 làm việc, #9–16 bảo vệ trên mỗi sợi; kênh làm việc m được bảo vệ bởi kênh 8 + m của sợi ngược chiều (§7.2.3). Sợi '-cw' chạy A→B→C→D→E→F→A. Tổng 280 km < 1200 km, nhưng vòng mẫu CÓ extra traffic s5 nên cam kết < 50 ms (§7.2.2 mục 1) không áp dụng – thời gian có thể dài hơn để gỡ extra traffic. ID nút đặt 1–6 cho dễ đọc; trong thực tế ID không phụ thuộc thứ tự nút."
    },
    services: [
      { id: "s1", from: "A", to: "C", path: ["AB", "BC"], ch: 1, kind: "normal", label: "AU-4 #1 A↔C" },
      { id: "s2", from: "B", to: "E", path: ["BC", "CD", "DE"], ch: 2, kind: "normal", label: "AU-4 #2 B↔E (đi xuyên D)" },
      { id: "s3", from: "C", to: "D", path: ["CD"], ch: 1, kind: "normal", label: "AU-4 #1 C↔D" },
      { id: "s4", from: "D", to: "E", path: ["DE"], ch: 1, kind: "normal", label: "AU-4 #1 D↔E" },
      { id: "s5", from: "E", to: "A", path: ["EF", "FA"], ch: 9, kind: "extra", label: "Extra traffic AU-4 #9 E↔A (kênh bảo vệ)" }
    ],
    examples: [
      { id: "i2-uni-sfr", title: "Phụ lục I.2: sợi C→D đứt (SF-R một chiều), sửa → WTR → idle",
        desc: "Ánh xạ Hình I.2: nút E (head-end) của chuẩn = C ở đây, nút F (phát hiện lỗi) = D. Chỉ sợi C→D hỏng.",
        setup: { direction: "bi", revertive: "revertive", holdOffMs: 0 },
        events: [ { atMs: 0, type: "cut", link: "CD", fiber: "CD-cw" }, { atMs: 60000, type: "repair", link: "CD", fiber: "CD-cw" } ],
        expect: [].concat(
          idle2("C", "B", "D"), idle2("D", "C", "E"),
          [
            rb2("D", "SF-R", "C", "S", "RDI", "8a: phát hiện SF, vào trạng thái chuyển mạch"),
            rb2("D", "SF-R", "C", "L", "Idle", "8b"),
            { node: "E", state: "passthrough", note: "I-P #1: E, F, A, B vào full pass-through, bỏ extra traffic s5" },
            { node: "A", state: "passthrough", note: "full pass-through" },
            rb2("C", "RR-R", "D", "S", "Idle", "9a: nhận yêu cầu đường ngắn"),
            rb2("C", "SF-R", "D", "L", "Idle", "9b"),
            rb2("C", "RR-R", "D", "S", "Br&Sw", "10a: nhận yêu cầu đường dài → ring bridge & switch", "switched"),
            rb2("C", "SF-R", "D", "L", "Br&Sw", "10b", "switched"),
            rb2("D", "SF-R", "C", "S", "RDI", "11a: MS-RDI ghi đè trên nhịp hỏng", "switched"),
            rb2("D", "SF-R", "C", "L", "Br&Sw", "11b: nhận SF-R đường dài của C → ring bridge & switch", "switched"),
            rb2("D", "WTR", "C", "S", "Br&Sw", "12a: SF hết, WTR bắt đầu (S-S #3a)", "wtr"),
            rb2("D", "WTR", "C", "L", "Br&Sw", "12b", "wtr"),
            rb2("C", "WTR", "D", "L", "Br&Sw", "13b: RR trên đường ngắn (vẫn 10a), WTR trên đường dài (S-S #3b)", "switched"),
            rb2("D", "NR", "C", "S", "Br", "14a: hết WTR – bỏ switch (I-S #2 bước 1)"),
            rb2("D", "NR", "C", "L", "Br", "14b")
          ],
          idle2("C", "B", "D"), idle2("D", "C", "E")),
        result: "s2 và s3 (đi qua C→D) được vòng ngược qua B, A, F, E; s1, s4 không ảnh hưởng; extra traffic s5 bị cắt rồi được khôi phục khi vòng về idle.",
        source: G841 + " Phụ lục I.2, Hình I.2 (cả phần tiếp theo)" },
      { id: "i3-bi-sfr", title: "Phụ lục I.3: cắt cáp C–D (hai sợi)",
        desc: "Ánh xạ Hình I.3: E → C, F → D. Cả hai nút cùng phát hiện SF và cùng là nút chuyển mạch.",
        setup: { direction: "bi", revertive: "revertive", holdOffMs: 0 },
        events: [ { atMs: 0, type: "cut", link: "CD" }, { atMs: 60000, type: "repair", link: "CD" } ],
        expect: [].concat([
          rb2("C", "SF-R", "D", "S", "RDI", "8a"), rb2("C", "SF-R", "D", "L", "Idle", "8b"),
          rb2("D", "SF-R", "C", "S", "RDI", "9a"), rb2("D", "SF-R", "C", "L", "Idle", "9b"),
          { node: "B", state: "passthrough", note: "B, A, F, E vào full pass-through" },
          rb2("C", "SF-R", "D", "L", "Br&Sw", "10b: nhận SF-R đường dài của D → Br&Sw (đường ngắn vẫn 8a)", "switched"),
          rb2("D", "SF-R", "C", "L", "Br&Sw", "11b: nhận SF-R đường dài của C → Br&Sw", "switched"),
          rb2("C", "RR-R", "D", "S", "Br&Sw", "10a: SF hết – trả RR-R trên đường ngắn (S #3)", "switched"),
          rb2("D", "RR-R", "C", "S", "Br&Sw", "11a: RR-R cắt chéo", "switched"),
          rb2("C", "WTR", "D", "S", "Br&Sw", "12a: nhận RR-R cắt chéo → WTR", "wtr"), rb2("C", "WTR", "D", "L", "Br&Sw", "12b", "wtr"),
          rb2("D", "WTR", "C", "S", "Br&Sw", "13a", "wtr"), rb2("D", "WTR", "C", "L", "Br&Sw", "13b", "wtr"),
          rb2("C", "RR-R", "D", "S", "Br&Sw", "12c: hết WTR – head-end trả RR-R trên đường ngắn (S #3), đường dài vẫn WTR (12b)", "switched"),
          rb2("D", "RR-R", "C", "S", "Br&Sw", "13c: RR-R cắt chéo (đường dài vẫn 13b)", "switched"),
          rb2("C", "NR", "D", "S", "Br", "14a: nhận RR-R → bỏ ring switch (I-S #2)", "bridged"), rb2("C", "NR", "D", "L", "Br", "14b", "bridged"),
          rb2("D", "NR", "C", "S", "Br", "15a: nhận RR-R → bỏ ring switch (I-S #2)", "bridged"), rb2("D", "NR", "C", "L", "Br", "15b", "bridged")
        ], idle2("C", "B", "D"), idle2("D", "C", "E")),
        result: "Mọi lưu lượng qua nhịp C–D (hai chiều) đi vòng; khi sửa xong cả hai nút cùng WTR, hết WTR trao RR-R cắt chéo, bỏ switch (NR + Br) rồi bỏ cầu về idle.",
        source: G841 + " Phụ lục I.3, Hình I.3 (cả phần concluded)" },
      { id: "i5-node-fail", title: "Phụ lục I.5: nút D hỏng → ring switch + squelch",
        desc: "Ánh xạ Hình I.5: nút F hỏng của chuẩn = D, hai nút kề E, G = C, E. C và E đều gửi yêu cầu cho D; mỗi bên thấy yêu cầu đường dài của bên kia cũng hướng tới D → biết D bị cô lập → squelch.",
        setup: { direction: "bi", revertive: "revertive", holdOffMs: 0 },
        events: [ { atMs: 0, type: "node-fail", node: "D" }, { atMs: 60000, type: "node-repair", node: "D" } ],
        expect: [].concat([
          rb2("C", "SF-R", "D", "S", "RDI", "8a"), rb2("C", "SF-R", "D", "L", "Idle", "8b"),
          rb2("E", "SF-R", "D", "S", "RDI", "9a"), rb2("E", "SF-R", "D", "L", "Idle", "9b"),
          { node: "F", state: "passthrough", note: "F, A, B vào full pass-through; extra traffic s5 bị cắt" },
          rb2("C", "SF-R", "D", "L", "Br&Sw", "10b: squelch (AU-AIS cho s3) + ring bridge & switch", "switched"),
          rb2("E", "SF-R", "D", "L", "Br&Sw", "11b: squelch (AU-AIS cho s4) + ring bridge & switch", "switched"),
          { node: "C", state: "idle", note: "D phục hồi: trong lúc D phát mã APS mặc định, C và E chưa coi lỗi đã hết (I-S #4); khi D báo hiệu đúng, WTR của C/E bị yêu cầu đường dài của nhau chiếm → C, E bỏ chuyển và vào full pass-through (S-P #1f), D nhận lại đúng byte mình gửi → Idle (I-S #6), cả vòng về idle không chờ WTR" }
        ], idle2("C", "B", "D"), idle2("E", "D", "F", true)),
        result: "s2 (B↔E, chỉ đi xuyên D) được cứu bằng ring switch; s3 (C↔D) và s4 (D↔E) kết cuối tại D nên mất – C và E chèn AU-AIS vào khe AU-4 #1 để s3 không bị nối nhầm sang s4 (cùng khe #1, Hình 7-8). Extra traffic s5 bị cắt, trở lại khi vòng về idle (E phát lại mã ET 011 về phía F).",
        source: G841 + " Phụ lục I.5, Hình I.5; §7.2.3.2 (squelch, Hình 7-8)" },
      { id: "i4-sdr", title: "Phụ lục I.4: sợi C→D suy giảm (SD-R) – bắc cầu rồi mới chuyển",
        desc: "Ánh xạ Hình I.4: E → C, F → D. Với SD (khác SF) hai nút bắc cầu trước (Br), chỉ chuyển khi thấy đầu kia đã bắc cầu; không có MS-RDI.",
        setup: { direction: "bi", revertive: "revertive", holdOffMs: 0 },
        events: [ { atMs: 0, type: "sd", link: "CD", fiber: "CD-cw" } ],
        expect: [
          rb2("D", "SD-R", "C", "S", "Idle", "8a"), rb2("D", "SD-R", "C", "L", "Idle", "8b"),
          rb2("C", "RR-R", "D", "S", "Idle", "9a"), rb2("C", "SD-R", "D", "L", "Idle", "9b"),
          rb2("C", "RR-R", "D", "S", "Br", "10a: nhận yêu cầu đường dài → ring bridge", "bridged"), rb2("C", "SD-R", "D", "L", "Br", "10b", "bridged"),
          rb2("D", "SD-R", "C", "S", "Br", "11a: ring bridge", "bridged"), rb2("D", "SD-R", "C", "L", "Br", "11b", "bridged"),
          rb2("D", "SD-R", "C", "S", "Br&Sw", "12a: thấy C đã Br → ring switch", "switched"), rb2("D", "SD-R", "C", "L", "Br&Sw", "12b", "switched"),
          rb2("C", "RR-R", "D", "S", "Br&Sw", "13a: thấy D đã Br → ring switch", "switched"), rb2("C", "SD-R", "D", "L", "Br&Sw", "13b", "switched")
        ],
        result: "Lưu lượng qua C→D chuyển sang kênh bảo vệ; trình tự gỡ giống SF-R (Hình I.2 T2/T3).",
        source: G841 + " Phụ lục I.4, Hình I.4; Rule I-S #1b" }
    ],
    pitfalls: [
      "Vòng 2 sợi chỉ có ring switch; mã span (FS-S, SF-S, SD-S, MS-S, EXER-S, RR-S, SD-P, SF-P) chỉ dùng cho vòng 4 sợi (§7.2.4) – trừ LP-S.",
      "K1 bit 5–8 luôn ghi ID nút KỀ bên kia nhịp hỏng, kể cả bản tin đi đường dài; các nút giữa không đổi K1 mà chỉ chuyển tiếp.",
      "ID nút (0–15) không phụ thuộc thứ tự nút trên vòng (§7.2.3) – bản đồ vòng (ring map) mới cho biết thứ tự.",
      "Hỏng nút mà không squelch sẽ nối nhầm: hai dịch vụ cùng khe AU-4 (một tới nút hỏng từ phía này, một từ phía kia) bị nối thẳng với nhau qua kênh bảo vệ (Hình 7-8).",
      "Squelch chỉ chèn AU-AIS vào lưu lượng đi vào/ra kênh bảo vệ tại nút chuyển mạch; lưu lượng trên kênh làm việc không bao giờ bị squelch (§7.2.3.2).",
      "Cam kết 50 ms chỉ đúng khi không có extra traffic, vòng đang idle và tổng sợi < 1200 km; có extra traffic phải gỡ nó trước nên có thể lâu hơn.",
      "Dung lượng bảo vệ của vòng là dùng chung: lưu lượng có thể dùng lại cùng khe AU-4 trên nhiều nhịp khác nhau, nên tổng dung lượng thường lớn hơn vòng 1+1 (SNCP) khi lưu lượng phân tán giữa các nút kề (§6.1, Hình 6-1).",
      "ODU SRP (" + G8732 + ") là phiên bản vòng của OTN với cùng ý tưởng (mã yêu cầu 5 bit, 16 nút (tuỳ chọn 128), < 50 ms dưới 1200 km – Phụ lục A); không mô phỏng ở đây."
    ],
    frames: ["stm-1", "stm-16"], related: ["ms-spring-4f", "sncp-vc"]
  });

  // ===================================================================================================
  // 5. MS-SPRing 4 sợi
  // ===================================================================================================
  var N4 = ["A", "B", "C", "D", "E"], ID4 = { A: 1, B: 2, C: 3, D: 4, E: 5 };
  function rb4(node, req, dest, path, st, note, state) { return ringByte(ID4, node, req, dest, path, st, note, state); }
  function idle4(node, left, right) { return [ rb4(node, "NR", left, "S", "Idle", "idle", "idle"), rb4(node, "NR", right, "S", "Idle", "idle", "idle") ]; }
  SCH.push({
    id: "ms-spring-4f", order: 50, family: "sdh", kind: "ring4f", layer: "MS (sợi W / sợi P)",
    name: "MS-SPRing 4 sợi: span switch và ring switch", short: "MS-SPRing 4F", standard: G841 + " §7.2, Phụ lục I",
    summary: "Mỗi nhịp 4 sợi: hai sợi làm việc (hai chiều) và hai sợi bảo vệ (hai chiều), K1/K2 chỉ hoạt động trên sợi bảo vệ. Nếu chỉ sợi làm việc hỏng, nhịp tự cứu bằng span switch sang sợi bảo vệ cùng nhịp (như 1:1 tuyến tính) – nhiều span switch ở các nhịp khác nhau tồn tại cùng lúc. Nếu cả W và P của nhịp hỏng (cắt cáp, hỏng nút), dùng ring switch như vòng 2 sợi.",
    steps: [
      "Idle: K1/K2 NR/Idle trên sợi bảo vệ; sợi bảo vệ có thể mang extra traffic.",
      "Chỉ sợi W C→D hỏng: D gửi SF-S tới C trên đường ngắn và 'bridge request status' SF-S với bit L trên đường dài.",
      "Các nút E, A, B chỉ vào K-byte pass-through (kênh bảo vệ của chúng không bị đụng, extra traffic ở nhịp khác vẫn chạy).",
      "C span-bridge lên sợi P của nhịp C–D, trả RR-S (ngắn) + SF-S (dài) với Br; D thấy Br → span bridge & switch; C thấy Br&Sw → switch.",
      "Nếu cả sợi W và P của nhịp hỏng: SF-R và ring switch giống vòng 2 sợi; mọi span switch ưu tiên thấp hơn ở chỗ khác bị huỷ.",
      "Cùng loại yêu cầu thì span có ưu tiên cao hơn ring (Bảng 7-7: SF-S 1100 trên SF-R 1011) – vòng ưu tiên span switch để nhiều nhịp cùng được cứu.",
      "Sửa xong: WTR → NR + Br → Idle (giống vòng 2 sợi nhưng dùng đường ngắn cho span)."
    ],
    arch: "1:1", direction: ["bi"],
    revertive: { allowed: ["revertive"], default: "revertive", note: "Như vòng 2 sợi; ring switch đang dùng đường dài không tự chuyển sang span khi sợi P ngắn hết hỏng (§7.2.3)." },
    triggers: TRIG_MS,
    aps: RING_APS,
    requests: ringRequests(true),
    status: RING_STATUS,
    commands: [
      { role: "clear", target: "none", label: "Clear", desc: "Xoá lệnh ngoài và WTR ở nút nhận lệnh." },
      { role: "lockout", scope: "span", target: "span", label: "Lockout of protection – span (LP-S)", desc: "Cấm nhịp dùng bảo vệ, cấm mọi ring switch." },
      { role: "fs", scope: "span", target: "span", label: "Forced switch – span (FS-S)", desc: "Span switch cưỡng bức (không làm nếu sợi P của nhịp SF)." },
      { role: "fs", scope: "ring", target: "span", label: "Forced switch – ring (FS-R)", desc: "Ring switch cưỡng bức." },
      { role: "ms", scope: "span", target: "span", label: "Manual switch – span (MS-S)", desc: "Span switch nhân công." },
      { role: "ms", scope: "ring", target: "span", label: "Manual switch – ring (MS-R)", desc: "Ring switch nhân công." },
      { role: "exer", scope: "span", target: "span", label: "Exerciser – span (EXER-S)", desc: "Thử span switch." },
      { role: "exer", scope: "ring", target: "span", label: "Exerciser – ring (EXER-R)", desc: "Thử ring switch." }
    ],
    timers: RING_TIMERS(true),
    topology: {
      nodes: ringNodes(N4, [[50, 8], [90, 38], [75, 88], [25, 88], [10, 38]]),
      links: ringLinks(N4, [35, 60, 40, 55, 45], true),
      note: "Mỗi nhịp: -w1 (W, A→B→…), -w2 (W, ngược), -p1 (P, A→B→…), -p2 (P, ngược). Tổng 235 km."
    },
    services: [
      { id: "s1", from: "B", to: "D", path: ["BC", "CD"], ch: 1, kind: "normal", label: "AU-4 #1 B↔D trên sợi W" },
      { id: "s2", from: "C", to: "E", path: ["CD", "DE"], ch: 2, kind: "normal", label: "AU-4 #2 C↔E trên sợi W (đi xuyên D)" },
      { id: "s3", from: "E", to: "A", path: ["EA"], ch: 1, kind: "normal", label: "AU-4 #1 E↔A" },
      { id: "x1", from: "A", to: "B", path: ["AB"], ch: 1, kind: "extra", label: "Extra traffic AU-4 #1 A↔B trên sợi P" }
    ],
    examples: [
      { id: "i1-span-sf", title: "Phụ lục I.1: chỉ sợi W C→D hỏng → span switch, sửa → WTR → idle",
        desc: "Ánh xạ Hình I.1: E → C, F → D. Sợi bảo vệ nhịp C–D còn tốt nên chỉ C và D tham gia; extra traffic A↔B không bị ảnh hưởng.",
        setup: { direction: "bi", revertive: "revertive", holdOffMs: 0 },
        events: [ { atMs: 0, type: "cut", link: "CD", fiber: "CD-w1" }, { atMs: 60000, type: "repair", link: "CD", fiber: "CD-w1" } ],
        expect: [].concat(idle4("C", "B", "D"), idle4("D", "C", "E"), [
          rb4("D", "SF-S", "C", "S", "Idle", "8a: phát hiện SF chỉ trên W"),
          rb4("D", "SF-S", "C", "L", "Idle", "8b: bridge request status trên đường dài"),
          { node: "E", state: "passthrough", note: "E, A, B: K-byte pass-through (I-P #1b)" },
          rb4("C", "RR-S", "D", "S", "Br", "9a: span bridge", "bridged"),
          rb4("C", "SF-S", "D", "L", "Br", "9b", "bridged"),
          rb4("D", "SF-S", "C", "S", "Br&Sw", "10a: thấy Br trên đường ngắn → span bridge & switch", "switched"),
          rb4("D", "SF-S", "C", "L", "Br&Sw", "10b", "switched"),
          rb4("C", "RR-S", "D", "S", "Br&Sw", "11a: span switch", "switched"),
          rb4("C", "SF-S", "D", "L", "Br&Sw", "11b", "switched"),
          rb4("D", "WTR", "C", "S", "Br&Sw", "12a: SF hết – WTR", "wtr"),
          rb4("D", "WTR", "C", "L", "Br&Sw", "12b", "wtr"),
          rb4("C", "WTR", "D", "L", "Br&Sw", "13b: RR-S trên đường ngắn (vẫn 11a), WTR đường dài", "switched"),
          rb4("D", "NR", "C", "S", "Br", "14a: hết WTR – bỏ span switch"),
          rb4("D", "NR", "C", "L", "Br", "14b")
        ], idle4("C", "B", "D"), idle4("D", "C", "E")),
        result: "s1, s2 chạy trên sợi P của chính nhịp C–D; không nút nào khác bắc cầu; extra traffic A↔B vẫn sống.",
        source: G841 + " Phụ lục I.1, Hình I.1" },
      { id: "i2-ring-sf", title: "Phụ lục I.2 (4 sợi): cả sợi W và P C→D hỏng → ring switch",
        desc: "Ánh xạ Hình I.2: E → C, F → D. Span switch không dùng được vì sợi P của nhịp cũng hỏng.",
        setup: { direction: "bi", revertive: "revertive", holdOffMs: 0 },
        events: [ { atMs: 0, type: "cut", link: "CD", fiber: "CD-w1" }, { atMs: 0, type: "cut", link: "CD", fiber: "CD-p1" } ],
        expect: [
          rb4("D", "SF-R", "C", "S", "RDI", "8a"), rb4("D", "SF-R", "C", "L", "Idle", "8b"),
          { node: "A", state: "passthrough", note: "E, A, B: full pass-through, extra traffic A↔B bị cắt" },
          rb4("C", "RR-R", "D", "S", "Idle", "9a"), rb4("C", "SF-R", "D", "L", "Idle", "9b"),
          rb4("C", "RR-R", "D", "S", "Br&Sw", "10a", "switched"), rb4("C", "SF-R", "D", "L", "Br&Sw", "10b", "switched"),
          rb4("D", "SF-R", "C", "S", "RDI", "11a", "switched"), rb4("D", "SF-R", "C", "L", "Br&Sw", "11b", "switched")
        ],
        result: "Lưu lượng C→D trên sợi W được bắc cầu lên sợi P hướng C→B, đi vòng qua B, A, E rồi D chuyển về sợi W hướng D→E (§7.2.3); extra traffic bị cắt.",
        source: G841 + " Phụ lục I.2, Hình I.2; §7.2.3 (ví dụ bridge/switch 4 sợi)" },
      { id: "i5-node-fail-4f", title: "Phụ lục I.5 (4 sợi): nút D hỏng",
        desc: "Hình I.5 vẽ cho vòng 4 sợi: hai nút kề C và E gửi SF-R tới D, squelch, ring bridge & switch.",
        setup: { direction: "bi", revertive: "revertive", holdOffMs: 0 },
        events: [ { atMs: 0, type: "node-fail", node: "D" } ],
        expect: [
          rb4("C", "SF-R", "D", "S", "RDI", "8a"), rb4("C", "SF-R", "D", "L", "Idle", "8b"),
          rb4("E", "SF-R", "D", "S", "RDI", "9a"), rb4("E", "SF-R", "D", "L", "Idle", "9b"),
          { node: "A", state: "passthrough", note: "A, B: full pass-through" },
          rb4("C", "SF-R", "D", "L", "Br&Sw", "10b: squelch + Br&Sw", "switched"),
          rb4("E", "SF-R", "D", "L", "Br&Sw", "11b: squelch + Br&Sw", "switched")
        ],
        result: "s2 (C↔E đi xuyên D) được cứu qua C→B→A→E; s1 (B↔D) kết cuối tại D nên mất và bị squelch (AU-AIS) tại C.",
        source: G841 + " Phụ lục I.5, Hình I.5" }
    ],
    pitfalls: [
      "Span switch chỉ có ở vòng 4 sợi; cùng loại yêu cầu thì span ưu tiên hơn ring (SF-S 1100 > SF-R 1011) để nhiều nhịp cùng được cứu (§7.2.3).",
      "SF-P (sợi bảo vệ hỏng) dùng chung mã 1111 với LP-S vì tác dụng như khoá bảo vệ nhịp đó (§7.2.4.2).",
      "Trên đường dài, mã span kèm bit L chỉ là 'bridge request status' để báo cho cả vòng biết – nó chặn ring switch ưu tiên thấp hơn, không yêu cầu ai bắc cầu (Bảng 7-9).",
      "Span switch không chiếm extra traffic ở các nhịp khác; ring switch (trừ EXER-R) thì chiếm toàn bộ extra traffic trên vòng.",
      "Hai SF-R (hoặc FS-R + SF-R) ở hai nhịp khác nhau cùng tồn tại → vòng tách thành hai đoạn; hai SD-R/MS-R/EXER-R ngang ưu tiên ở hai nhịp → không thực hiện cái nào (Rule S #4).",
      "Vòng 4 sợi hỏng cả W lẫn P của một nhịp (cắt cáp) xử lý y như vòng 2 sợi – lợi thế 4 sợi chỉ thể hiện khi lỗi chỉ ở sợi/cổng làm việc."
    ],
    frames: ["stm-1", "stm-16"], related: ["ms-spring-2f"]
  });

  // ===================================================================================================
  // 6. ODUk SNCP (G.873.1)
  // ===================================================================================================
  SCH.push({
    id: "odu-sncp", order: 60, family: "otn", kind: "linear", layer: "ODUk",
    name: "ODUk SNCP tuyến tính (1+1 / 1:n) với APS/PCC", short: "ODUk SNCP", standard: G8731 + "; " + G709 + " §15.8.2.4; " + G8081,
    summary: "Bảo vệ từng ODUk (hoặc nhóm) giữa hai điểm của mạng OTN. 1+1 một chiều không cần APS; các kiểu còn lại dùng 3 byte APS/PCC trong hàng 4 cột 5–8 của ODU OH: Request/State 4 bit + kiểu bảo vệ A B D R, Requested signal 8 bit, Bridged signal 8 bit. Có 8 kênh APS độc lập luân phiên theo MFAS bit 6–8 (PM, TCM1–6, SNC/I). Kiểu giám sát SNC/I, SNC/N, SNC/S quyết định lỗi nào kích hoạt chuyển.",
    steps: [
      "Bình thường: A gửi ODU2 trên cả W và P (cầu cố định 1+1); APS = NR 0, 1 (requested null, bridged 1) với A B D R = 1 0 1 0 (có APS, 1+1, hai chiều, không hoàn nguyên).",
      "W hướng B→A hỏng: A phát hiện SF (theo kiểu giám sát), chọn P ngay và phát SF 1, 1.",
      "B nhận cùng giá trị APS 3 lần liên tiếp (của đúng mức MFAS) → trả RR 1, 1 và chọn P – chuyển một pha vì cầu đã có sẵn.",
      "Sửa xong (non-revertive): A phát DNR 1, 1; B trả DNR 1, 1 (không phải RR) – lưu lượng ở lại P.",
      "Revertive: A vào WTR 1, 1, hết giờ phát NR 0, 1 và hai đầu quay về W.",
      "1:n (có extra traffic 255) cần chuyển ba pha như MSP 1:n; SF trên P (SF với requested = 0) có ưu tiên cao hơn Forced switch."
    ],
    arch: "1+1", direction: ["bi", "uni"],
    revertive: { allowed: ["non-revertive", "revertive"], default: "non-revertive", note: "Mặc định của mô phỏng. 1+1 thường non-revertive (tránh lần gián đoạn thứ hai); 1:n thường revertive, có extra traffic thì luôn revertive (§8.3). Hai đầu lệch R vẫn chạy được: một bên về WTR, một bên về DNR (§9.4)." },
    monitoring: { default: "SNC/N", types: [
      { id: "SNC/I", name: "Inherent (ODUk SNC/I)", desc: "SSF/SSD từ lớp server OTUk (hoặc HO ODUk) – chỉ một kết nối liên kết; APS trên mức MFAS 111 (Bảng 8-1).",
        sees: "Thấy: LOS, LOF của lớp OTUk bên dưới và suy giảm. Không thấy: ODUk-AIS/OCI/LCK, TIM." },
      { id: "SNC/N", name: "Non-intrusive (SNC/Ne, ODUkP)", desc: "Giám sát không xâm nhập PM của ODUk: TSF/TSD, bắt cả ODUk-AIS, OCI, LCK; APS mức MFAS 000.",
        sees: "Thấy: LOS/LOF, ODUk-AIS/OCI/LCK, TIM (PM) và suy giảm; lỗi từ phía trước thì W và P cùng thấy nên không chuyển." },
      { id: "SNC/S", name: "Sublayer (ODUkT)", desc: "TCM riêng cho W và P → chỉ chuyển khi lỗi trong miền bảo vệ; APS mức MFAS 001–110 (TCM1–6). Khuyến nghị dùng 1+1 bidir SNC/S thay SNC/N (Bảng 8-1 Chú thích 1).",
        sees: "Thấy: như SNC/N nhưng đọc TCM riêng của W/P, nên chỉ lỗi bên trong miền bảo vệ mới kích chuyển." }
    ] },
    triggers: [
      { id: "LOS", level: "SF", types: ["SNC/I", "SNC/N", "SNC/S"], label: "Mất tín hiệu OTUk (cắt sợi)", detectMs: 0.1, source: G798 + " §6.2.1.2 (dLOS-P)",
        desc: "dLOS-P → SSF xuống ODUk, ODUk-AIS phía sau. Chuẩn ghi 'quá trình phát hiện, kể cả thời gian, để nghiên cứu' – mô phỏng lấy 100 µs như SDH (CẦN KIỂM)." },
      { id: "LOF", level: "SF", types: ["SNC/I", "SNC/N", "SNC/S"], label: "Mất khung / đa khung OTUk", detectMs: 3, source: G798 + " §6.2.5.1 (dLOF), §6.2.5.2 (dLOM)",
        desc: "Quá trình căn khung ở trạng thái OF (hoặc căn đa khung ở OM) kéo dài 3 ms. Con số chưa gồm thời gian để vào OF (với SDH ≤ 625 µs, G.783 §8.2.1); mô phỏng lấy tròn 3 ms." },
      { id: "ODU-AIS", level: "SF", types: ["SNC/N", "SNC/S"], label: "ODUk-AIS / OCI / LCK", detectMs: 0.037, source: G798 + " §6.2.6.3.2, §8.8",
        desc: "dAIS khi STAT chấp nhận = 111; STAT chấp nhận khi giống nhau X = 3 khung liên tiếp (ODUk) → ODU2: 3 × 12,19 µs ≈ 0,037 ms. SNC/I không thấy ODUk-AIS từ phía trên (" + G8731 + " §6.1 Chú thích 1)." },
      { id: "TIM", level: "SF", types: ["SNC/N", "SNC/S"], label: "Sai TTI (SAPI/DAPI của PM hoặc TCM)", detectMs: 3, source: G798 + " §6.2.2.1, §8.6",
        desc: "So SAPI/DAPI trong TTI 64 byte với giá trị mong đợi. TTI lặp mỗi 64 khung; chuẩn chỉ yêu cầu 'kiểm tra bền vững' khi chấp nhận, không định thời gian – mô phỏng lấy ≈ 4 bản tin ODU2 (CẦN KIỂM)." },
      { id: "DEG", level: "SD", types: ["SNC/I", "SNC/N", "SNC/S"], label: "Suy giảm (khối lỗi BIP-8 vượt DEGTHR)", detectMs: 2000, source: G798 + " §6.2.3.4 → " + G806 + " §6.2.3.1.2",
        desc: "Lỗi kiểu cụm: dDEG khi DEGM giây xấu liên tiếp (DEGM 2–10, mỗi giây xấu khi số khối lỗi ≥ DEGTHR); mô phỏng DEGM = 2 → 2 s. Không có dEXC (SF chỉ do hỏng hẳn)." }
    ],
    aps: {
      channel: "APS/PCC (ODUk OH)", where: "APS/PCC hàng 4 cột 5–8 của ODUk overhead; 3 byte đầu mang APS, byte 4 dự trữ; 8 kênh độc lập theo MFAS bit 6–8 (000 PM, 001–110 TCM1–6, 111 SNC/I server)",
      frame: "otu2", acceptFrames: 3, framePeriodUs: 97.53,
      bytes: [
        { abbr: "APS1", fields: [
          { name: "Request/State", abbr: "Req/State", bits: 4, field: "request", desc: "Yêu cầu/trạng thái (Bảng 9-1). Mã khác: dự trữ." },
          { name: "Protection type A", abbr: "A", bits: 1, field: "type", desc: "0 = không có kênh APS; 1 = có kênh APS.", values: [ { v: "0", m: "Không APS" }, { v: "1", m: "Có APS" } ] },
          { name: "Protection type B", abbr: "B", bits: 1, field: "type", desc: "0 = 1+1 (cầu cố định); 1 = 1:n.", values: [ { v: "0", m: "1+1" }, { v: "1", m: "1:n" } ] },
          { name: "Protection type D", abbr: "D", bits: 1, field: "type", desc: "0 = một chiều; 1 = hai chiều.", values: [ { v: "0", m: "Một chiều" }, { v: "1", m: "Hai chiều" } ] },
          { name: "Protection type R", abbr: "R", bits: 1, field: "type", desc: "0 = non-revertive; 1 = revertive.", values: [ { v: "0", m: "Non-revertive" }, { v: "1", m: "Revertive" } ] }
        ] },
        { abbr: "APS2", fields: [ { name: "Requested signal", abbr: "Req sig", bits: 8, field: "reqsig", desc: "Tín hiệu đầu gần xin mang trên P: 0 = null (với SF/SD: chính P hỏng/suy giảm), 1–254 = tín hiệu thường, 255 = extra traffic (§9.5)." } ] },
        { abbr: "APS3", fields: [ { name: "Bridged signal", abbr: "Br sig", bits: 8, field: "bridged", desc: "Tín hiệu đang bắc cầu lên P: 1+1 luôn 1 (cầu cố định → chuyển một pha); 1:n = cái thật sự bắc cầu (0, 1–254, 255) (§9.6)." } ] },
        { abbr: "APS4", fields: [ { name: "Reserved", abbr: "RES", bits: 8, field: "reserved", desc: "Byte thứ tư dự trữ, không tính trong quá trình chấp nhận (§9.2 Chú thích 2)." } ] }
      ],
      note: "Chấp nhận giá trị mới khi 3 byte đầu của cùng một mức giống nhau 3 lần liên tiếp (§9.2). Mỗi mức chỉ xuất hiện 1 trong 8 khung (MFAS bit 6–8) nên framePeriodUs ở đây = 8 × chu kỳ khung ODU2 (12,191 µs) = 97,53 µs; chuẩn ghi thời gian chấp nhận khi không lỗi: ODU0 2 360 µs, ODU1 1 175 µs, ODU2 298 µs, ODU3 72 µs, ODU4 28 µs (§9.2 Chú thích 1). Kiểu bảo vệ hợp lệ: 000x 1+1 một chiều không APS, 100x 1+1 một chiều có APS, 101x 1+1 hai chiều, 110x 1:n một chiều, 111x 1:n hai chiều (§9.4). Lệch bit B → nhả bộ chọn + cảnh báo; lệch A → bên chờ APS lùi về 1+1 một chiều; lệch D → bên hai chiều lùi về một chiều. Không có phản hồi > 1 s → dFOP (§9.14). Vị trí byte: " + G709 + " §15.8.2.4 Bảng 15-8."
    },
    requests: ODU_REQ,
    status: [],
    commands: [
      { role: "clear", target: "none", label: "Clear", desc: "Xoá LoP, FS, MS, EXER hoặc WTR ở đầu gần (§7.1, §9.11)." },
      { role: "lockout", target: "p", label: "Lockout of protection", desc: "Cấm chọn từ P." },
      { role: "fs", target: "w", label: "Force switch #n → P", desc: "Chọn #n từ P sau khi có cầu." },
      { role: "fs", target: "p", label: "Force switch null (về W)", desc: "1+1: chọn tín hiệu từ W." },
      { role: "ms", target: "w", label: "Manual switch #n → P", desc: "Chỉ khi W và P không hỏng." },
      { role: "ms", target: "p", label: "Manual switch null (về W)", desc: "1+1: chọn từ W." },
      { role: "exer", target: "w", label: "Exercise", desc: "Thử kênh APS (chỉ hai chiều)." },
      { role: "freeze", target: "none", label: "Freeze (cục bộ)", desc: "Đóng băng trạng thái nhóm bảo vệ; bỏ qua điều kiện mới và APS nhận được cho tới khi Clear freeze (§7.2)." }
    ],
    timers: {
      holdOffMs: { min: 0, max: 10000, step: 100, default: 0 },
      wtrS: { min: 300, max: 720, default: 300 },
      switchMs: 50, propUsPerKm: 5,
      note: "Tt (thời gian từ khi xác nhận SF/SD tới khi chuyển xong) ≤ 50 ms khi chiều dài nhịp bảo vệ ≤ 1 200 km (§6.2). Hold-off gợi ý: 0, 20 ms và 100 ms–10 s bước 100 ms, sai số ±5 ms, kiểu 'nhìn hai lần' (§9.12) – giá trị 20 ms không biểu diễn được bằng step 100 của holdOffMs (UI có thể thêm riêng). SF persistency ≤ 10 ms cho SNC/S nối tầng (§9.15). WTR 5–12 phút (" + G8081 + " §15; G.873.1 không ghi dải). propUsPerKm 5 là trễ vật lý gần đúng."
    },
    topology: {
      nodes: [ { id: "A", label: "OTN A", x: 15, y: 50 }, { id: "B", label: "OTN B", x: 85, y: 50 } ],
      links: [
        { id: "W", a: "A", b: "B", km: 300, fibers: [ lf("W-ab", "w", "a2b", 1), lf("W-ba", "w", "b2a", 1) ] },
        { id: "P", a: "A", b: "B", km: 450, fibers: [ lf("P-ab", "p", "a2b", 0), lf("P-ba", "p", "b2a", 0) ] }
      ],
      note: "W và P là hai kết nối ODU2 đi hai tuyến khác nhau qua mạng (vẽ gộp thành hai nhịp A–B dài khác nhau). Chênh lệch trễ (150 km ≈ 0,75 ms) là lý do có hold-off cho SNC/I/N (G.808.1 §14)."
    },
    services: [ { id: "o1", from: "A", to: "B", path: ["W"], protPath: ["P"], ch: 1, kind: "normal", label: "ODU2 #1 (10GE khách hàng)" } ],
    examples: [
      { id: "i2-bi", title: "Phụ lục I.2: 1+1 hai chiều non-revertive – W B→A hỏng",
        desc: "Chuyển một pha nhờ cầu cố định đã báo trong APS: A chọn P ngay, B chọn P khi nhận SF.",
        setup: { direction: "bi", revertive: "non-revertive", holdOffMs: 0, monitoring: "SNC/N" },
        events: [ { atMs: 0, type: "cut", link: "W", fiber: "W-ba" }, { atMs: 3000, type: "repair", link: "W", fiber: "W-ba" } ],
        expect: [
          oduByte("A", "NR", 0, 1, "1010", "bình thường", "idle"), oduByte("B", "NR", 0, 1, "1010", "bình thường", "idle"),
          oduByte("A", "SF", 1, 1, "1010", "Signal fail 1 – chọn P", "switched"),
          oduByte("B", "RR", 1, 1, "1010", "chọn P (Switch)", "switched"),
          oduByte("A", "DNR", 1, 1, "1010", "Clear SF 1 – non-revertive", "switched"),
          oduByte("B", "DNR", 1, 1, "1010", "trả lời DNR bằng DNR (Hình I.2 chú thích a)", "switched")
        ],
        result: "Hai chiều cùng chạy trên P; sau khi sửa vẫn ở P (DNR ở cả hai đầu).",
        source: G8731 + " Phụ lục I.2, Hình I.2" },
      { id: "i1-uni", title: "Phụ lục I.1: 1+1 một chiều có APS – SF và SD chồng nhau, cấu hình R lệch",
        desc: "A cấu hình non-revertive, B revertive (lệch R vẫn chạy được). APS chỉ để thông báo, mỗi đầu tự chọn theo yêu cầu cục bộ.",
        setup: { direction: "uni", revertive: "revertive", holdOffMs: 0, monitoring: "SNC/N", nodeOverride: { A: { revertive: "non-revertive" } } },
        events: [ { atMs: 0, type: "cut", link: "W", fiber: "W-ba" }, { atMs: 1000, type: "sd", link: "W", fiber: "W-ab" },
                  { atMs: 4000, type: "repair", link: "W", fiber: "W-ba" }, { atMs: 6000, type: "clear-sd", link: "W", fiber: "W-ab" } ],
        expect: [
          oduByte("A", "NR", 0, 1, "1000", "bình thường (A: non-revertive)", "idle"), oduByte("B", "NR", 0, 1, "1001", "bình thường (B: revertive)", "idle"),
          oduByte("A", "SF", 1, 1, "1000", "Signal fail 1 – A chọn P", "switched"),
          oduByte("B", "SD", 1, 1, "1001", "Signal degrade 1 – B chọn P (không trả RR vì một chiều)", "switched"),
          oduByte("A", "DNR", 1, 1, "1000", "Clear SF 1 – A giữ P", "switched"),
          oduByte("B", "WTR", 1, 1, "1001", "Clear SD 1 – B đặt đồng hồ WTR", "wtr"),
          oduByte("B", "NR", 0, 1, "1001", "hết WTR – B quay về W", "idle")
        ],
        result: "Hai chiều chuyển độc lập; cuối cùng chiều B→A vẫn ở P (A non-revertive), chiều A→B về W (B revertive).",
        source: G8731 + " Phụ lục I.1, Hình I.1; §9.4" },
      { id: "i4-exer", title: "Phụ lục I.4: lệnh Exercise từ trạng thái NR (1+1)",
        desc: "Thử kênh APS mà không đụng bộ chọn: số requested/bridged giữ nguyên của NR; trả lời hợp lệ là RR cùng số.",
        setup: { direction: "bi", revertive: "non-revertive", holdOffMs: 0, monitoring: "SNC/N" },
        events: [ { atMs: 0, type: "cmd", node: "A", cmd: { role: "exer", target: "w", svc: "o1" } }, { atMs: 1000, type: "cmd", node: "A", cmd: { role: "clear", target: "none", svc: "o1" } } ],
        expect: [
          oduByte("A", "EXER", 0, 1, "1010", "Exercise command", "idle"),
          oduByte("B", "RR", 0, 1, "1010", "Reply – bộ chọn không đổi", "idle"),
          oduByte("A", "NR", 0, 1, "1010", "Clear exercise", "idle"),
          oduByte("B", "NR", 0, 1, "1010", "Reply", "idle")
        ],
        result: "Kênh APS được kiểm tra; lưu lượng không bị chạm. (OTN định nghĩa Exercise khác SDH – §9.13 Chú thích.)",
        source: G8731 + " Phụ lục I.4, Hình I.4; §9.13" },
      { id: "fs-then-sfp", title: "Forced switch rồi P hỏng: SF-P thắng FS (có APS)",
        desc: "Ra lệnh FS ở A, sau đó tuyến P hướng B→A đứt. Với APS, SF trên P cao hơn FS nên A quay về W – ngược với SNCP VC 1+1 không APS.",
        setup: { direction: "bi", revertive: "non-revertive", holdOffMs: 0, monitoring: "SNC/N" },
        events: [ { atMs: 0, type: "cmd", node: "A", cmd: { role: "fs", target: "w", svc: "o1" } }, { atMs: 5000, type: "cut", link: "P", fiber: "P-ba" } ],
        expect: [
          oduByte("A", "FS", 1, 1, "1010", "Forced switch – chọn P", "switched"),
          oduByte("B", "RR", 1, 1, "1010", "chọn P", "switched"),
          oduByte("A", "SF", 0, 1, "1010", "P hỏng: SF với requested = 0 (SF-P, ưu tiên 2 > FS) – lệnh FS bị ghi đè và bị quên (§9.11), chọn W", "idle"),
          oduByte("B", "RR", 0, 1, "1010", "chọn W", "idle")
        ],
        result: "Lưu lượng được cứu về W; lệnh FS bị huỷ. Đây là khác biệt quan trọng giữa nhóm có APS và SNCP 1+1 không APS.",
        source: G8731 + " §9.5, §9.9, §9.11, Bảng 9-2 (chuỗi byte suy ra từ quy tắc, không phải hình nguyên văn)" }
    ],
    pitfalls: [
      "APS/PCC có 8 kênh độc lập (MFAS bit 6–8): phải đọc đúng mức – SNC/N dùng 000 (PM), SNC/S dùng mức TCM, SNC/I dùng 111. Đọc nhầm mức sẽ thấy APS 'không đổi'.",
      "ODUk SNC/I chỉ trải được một kết nối liên kết (một OTUk/HO ODUk) vì ODUk-AIS từ phía trên không được phát hiện ở chức năng thích ứng (§6.1 Chú thích 1).",
      "Mã APS ODU khác K1 SDH: SF = 1100, SD = 1010 (không có mức cao/thấp), và số tín hiệu dùng cả byte (0, 1–254, 255 = extra traffic).",
      "1+1 hai chiều ODU chuyển một pha (bridged signal luôn 1), trong khi 1:n chuyển ba pha.",
      "Nhóm có APS: SF trên P cao hơn Forced switch; SNCP 1+1 không APS (G.841 Bảng 8-1) thì ngược lại.",
      "Nút không hỗ trợ APS gửi APS/PCC toàn 0 = '1+1 một chiều không APS' (§9.4 Chú thích 1) – bên kia chỉ lùi về chế độ đó khi bit B khớp (cùng 1+1); nếu lệch B (bên kia là 1:n) thì nhả bộ chọn và báo cảnh báo (§9.4).",
      "ODU SRP (vòng chia sẻ OTN, " + G8732 + ") dùng TCM mức 6 (MFAS 110) cho SRP-1, mã yêu cầu 5 bit – khác hẳn bảng mã ở đây."
    ],
    frames: ["otu2"], related: ["sncp-vc"]
  });

  // ===================================================================================================
  // Bảng so sánh
  // ===================================================================================================
  window.TPROT.compare = {
    cols: SCH.map(function (s) { return { id: s.id, label: s.short }; }),
    rows: [
      { label: "Lớp được bảo vệ", values: { "sncp-vc": "Từng VC-12/VC-3/VC-4 (lớp đường)", "msp-1p1": "Đoạn ghép (MS) giữa 2 nút kề", "msp-1n": "Đoạn ghép (MS) giữa 2 nút kề", "ms-spring-2f": "Đoạn ghép trên vòng (theo AU-4)", "ms-spring-4f": "Đoạn ghép trên vòng (theo sợi)", "odu-sncp": "Từng ODUk / ODUflex (hoặc nhóm)" },
        source: G841 + " §6; " + G8731 + " §8.5" },
      { label: "Kiến trúc", values: { "sncp-vc": "1+1, cầu cố định", "msp-1p1": "1+1, cầu cố định", "msp-1n": "1:n (n ≤ 14), cầu chọn", "ms-spring-2f": "Chia sẻ: nửa dung lượng mỗi sợi làm bảo vệ", "ms-spring-4f": "Chia sẻ: 2 sợi P dùng chung cho vòng; span 1:1 từng nhịp", "odu-sncp": "1+1 hoặc 1:n (n ≤ 254)" },
        source: G841 + " §7.1, §7.2.1; " + G8731 + " §8" },
      { label: "Kênh APS", values: { "sncp-vc": "Không (1+1 một chiều)", "msp-1p1": "K1/K2 (một chiều chỉ để báo)", "msp-1n": "K1/K2 bắt buộc", "ms-spring-2f": "K1/K2 định dạng vòng (ID đích/nguồn, S/L)", "ms-spring-4f": "K1/K2 vòng, chỉ trên sợi P", "odu-sncp": "APS/PCC 3 byte, 8 mức theo MFAS" },
        source: G841 + " §7.1.1, §7.2.5, §8.5; " + G8731 + " §9.1" },
      { label: "Dung lượng dành cho bảo vệ", values: { "sncp-vc": "100 % (mỗi luồng 2 bản)", "msp-1p1": "100 %", "msp-1n": "1/n", "ms-spring-2f": "50 % mỗi sợi, dùng lại theo nhịp", "ms-spring-4f": "50 % (2/4 sợi), dùng lại theo nhịp", "odu-sncp": "100 % (1+1) hoặc 1/n" },
        source: G841 + " §6.1, §7.2.3; " + G8731 + " §8" },
      { label: "Extra traffic", values: { "sncp-vc": "Không (1:1 để nghiên cứu)", "msp-1p1": "Không", "msp-1n": "Có (kênh 15)", "ms-spring-2f": "Có trên kênh bảo vệ (K2 = 011)", "ms-spring-4f": "Có trên sợi P", "odu-sncp": "1:n: có (tín hiệu 255)" },
        source: G841 + " §7.1.1.1, §7.2.3.1, §8.3.3; " + G8731 + " §8" },
      { label: "Thời gian chuyển mạch", values: { "sncp-vc": "Mục tiêu 50 ms, không gồm phát hiện + hold-off", "msp-1p1": "50 ms", "msp-1n": "50 ms", "ms-spring-2f": "< 50 ms nếu không extra traffic, idle, < 1 200 km", "ms-spring-4f": "< 50 ms cùng điều kiện (span và ring)", "odu-sncp": "Tt ≤ 50 ms khi ≤ 1 200 km" },
        source: G841 + " §7.2.2, §8.2; " + G783 + " §11.4.1 NOTE 1; " + G8731 + " §6.2" },
      { label: "Một chiều / hai chiều", values: { "sncp-vc": "Một chiều", "msp-1p1": "Cả hai", "msp-1n": "Cả hai (mẫu: hai chiều)", "ms-spring-2f": "Bắt buộc hai chiều", "ms-spring-4f": "Bắt buộc hai chiều", "odu-sncp": "Cả hai" },
        source: G841 + " §6.4, §7.2.2 mục 5, §8.2; " + G8731 + " §8.1" },
      { label: "Revertive", values: { "sncp-vc": "Tuỳ chọn", "msp-1p1": "Tuỳ chọn (mô phỏng mặc định non-revertive)", "msp-1n": "Revertive", "ms-spring-2f": "Bắt buộc revertive", "ms-spring-4f": "Bắt buộc revertive", "odu-sncp": "Tuỳ chọn" },
        source: G841 + " §7.1.1.3, §7.2.2 mục 7, §8.2; " + G8731 + " §8.3" },
      { label: "Số nút tối đa", values: { "sncp-vc": "Không giới hạn (đầu cuối – đầu cuối)", "msp-1p1": "2 (một đoạn)", "msp-1n": "2 (một đoạn)", "ms-spring-2f": "16 (ID 4 bit)", "ms-spring-4f": "16", "odu-sncp": "Không giới hạn" },
        source: G841 + " §7.2.2 mục 6a, §7.2.3; " + G8081 + " §11.2" },
      { label: "Chống hỏng nút", values: { "sncp-vc": "Có (nút trung gian)", "msp-1p1": "Không", "msp-1n": "Không", "ms-spring-2f": "Có, kèm squelch", "ms-spring-4f": "Có, kèm squelch", "odu-sncp": "Có (nút trung gian)" },
        source: G841 + " §6.7, §7.2.3.2; " + G8081 + " §11.2" },
      { label: "Ưu điểm", values: { "sncp-vc": "Đơn giản, không giao thức, chọn từng luồng, chạy trên mọi cấu trúc", "msp-1p1": "Đơn giản, nhanh, chống hỏng card/sợi", "msp-1n": "Tiết kiệm (1 P cho n W), tận dụng P bằng extra traffic", "ms-spring-2f": "Dùng lại dung lượng bảo vệ, phù hợp lưu lượng giữa các nút kề", "ms-spring-4f": "Nhiều span switch cùng lúc, dung lượng gấp đôi 2 sợi", "odu-sncp": "Chọn kiểu giám sát (I/N/S), 1+1 chuyển một pha" },
        source: G841 + " §6; " + G8731 + " §8" },
      { label: "Nhược điểm", values: { "sncp-vc": "Tốn gấp đôi dung lượng; hai chiều có thể khác tuyến", "msp-1p1": "Tốn gấp đôi; không chống hỏng nút", "msp-1n": "Chỉ cứu 1 lỗi một lúc; extra traffic bị cắt", "ms-spring-2f": "Phức tạp (bản đồ vòng, squelch), giới hạn 16 nút", "ms-spring-4f": "4 sợi mỗi nhịp, thiết bị đắt", "odu-sncp": "Phải đọc đúng mức APS; SNC/I chỉ một liên kết" },
        source: G841 + " §6.4, §7.2.3.2; " + G8731 + " §6.1" }
    ]
  };

  // ===================================================================================================
  // GD14b – lời thường cho chế độ "Từng bước" (chỉ THÊM trường plain / say; không đổi dữ liệu trên)
  // plain: ≤ 40 ký tự; say: ≤ 90 ký tự. Tra theo abbr (requests/status), chỉ số (commands), field (+ giá trị).
  // ===================================================================================================
  var PL_REQ = {"sncp":{"LP":"Khoá, giữ ở đường làm việc","FS":"Ép chọn đường chỉ định, bỏ qua lỗi","SF":"Tín hiệu hỏng – tự chọn bản kia","SD":"Chất lượng kém – chọn bản tốt hơn","MS":"Xin chọn đường chỉ định nếu an toàn","WTR":"Đã sửa, chờ cho chắc rồi quay về","NR":"Bình thường, không yêu cầu"},"lin":{"LP":"Khoá, cấm dùng đường bảo vệ","SF-P":"Đường bảo vệ hỏng, đừng chuyển sang","FS":"Ép chuyển sang đường bảo vệ","SF":"Sợi đứt – xin chuyển sang bảo vệ","SF-H":"Sợi đứt, kênh quan trọng – xin chuyển","SF-L":"Sợi đứt, kênh thường – xin chuyển","SD":"Sợi yếu đi – xin chuyển sang bảo vệ","SD-H":"Sợi yếu, kênh quan trọng – xin chuyển","SD-L":"Sợi yếu, kênh thường – xin chuyển","MS":"Người vận hành xin chuyển nhẹ nhàng","WTR":"Đã sửa, chờ cho chắc rồi quay về","EXER":"Chạy thử thông báo, không chuyển thật","RR":"Đã nhận yêu cầu, đang làm","DNR":"Đã sửa nhưng ở lại đường bảo vệ","NR":"Bình thường, không yêu cầu"},"ring":{"LP-S":"Khoá nhịp, cấm dùng bảo vệ","SF-P":"Sợi bảo vệ của nhịp cũng hỏng","FS-S":"Ép chuyển sang sợi bảo vệ cùng nhịp","FS-R":"Ép chuyển vòng quanh nhịp này","SF-S":"Sợi đứt – xin chuyển trong nhịp","SF-R":"Sợi đứt – xin chuyển vòng","SD-P":"Sợi bảo vệ yếu đi – chỉ báo","SD-S":"Sợi yếu – xin chuyển trong nhịp","SD-R":"Sợi yếu – xin chuyển vòng","MS-S":"Xin chuyển nhẹ trong nhịp","MS-R":"Xin chuyển nhẹ vòng quanh nhịp","WTR":"Đã sửa, chờ cho chắc rồi quay về","EXER-S":"Chạy thử chuyển trong nhịp","EXER-R":"Chạy thử chuyển vòng, không chuyển thật","RR-S":"Đã nhận yêu cầu trong nhịp, đang làm","RR-R":"Đã nhận yêu cầu, đang làm","NR":"Bình thường, không yêu cầu"},"odu":{"LoP":"Khoá, cấm dùng đường bảo vệ","SF-P":"Đường bảo vệ hỏng, đừng chuyển sang","FS":"Ép chuyển sang đường bảo vệ","SF":"Tín hiệu hỏng – xin chuyển","SD":"Tín hiệu yếu đi – xin chuyển","MS":"Người vận hành xin chuyển nhẹ nhàng","WTR":"Đã sửa, chờ cho chắc rồi quay về","EXER":"Chạy thử thông báo, không chuyển thật","RR":"Đã nhận yêu cầu, đang làm","DNR":"Đã sửa nhưng ở lại đường bảo vệ","NR":"Bình thường, không yêu cầu"}};
  var PL_ST = {"lin":{"—":"Không có cảnh báo ngược","MS-RDI":"Báo ngược: phía tôi nhận bị hỏng","MS-AIS":"Cảnh báo: đoạn phía trước hỏng"},"ring":{"Idle":"Chưa bắc cầu, chưa chuyển","Br":"Đã bắc cầu","Br&Sw":"Đã bắc cầu và chuyển","ET":"Đang chở lưu lượng phụ","MS-RDI":"Báo ngược: phía tôi nhận bị hỏng","MS-AIS":"Cảnh báo: đoạn phía trước hỏng"}};
  var PL_CMD = {"sncp-vc":["Xoá mọi lệnh đang giữ","Khoá, giữ ở đường làm việc","Ép chọn bản đường bảo vệ","Ép chọn bản đường làm việc","Xin chọn bản bảo vệ nếu an toàn","Xin chọn bản làm việc nếu an toàn"],"msp-1p1":["Xoá mọi lệnh đang giữ","Khoá, cấm dùng đường bảo vệ","Ép chuyển kênh 1 sang bảo vệ","Ép đưa lưu lượng về đường làm việc","Xin chuyển kênh 1 sang bảo vệ","Xin đưa lưu lượng về làm việc","Chạy thử, không chuyển thật"],"msp-1n":["Xoá mọi lệnh đang giữ","Khoá, cấm dùng đường bảo vệ","Ép chuyển kênh đã chọn sang bảo vệ","Ép đưa lưu lượng về đường làm việc","Xin chuyển kênh đã chọn sang bảo vệ","Xin đưa lưu lượng về làm việc","Chạy thử, không chuyển thật","Cấm riêng một kênh dùng bảo vệ"],"ms-spring-2f":["Xoá mọi lệnh đang giữ","Khoá nhịp, cấm dùng bảo vệ","Ép chuyển vòng quanh nhịp này","Xin chuyển nhẹ vòng quanh nhịp","Chạy thử chuyển vòng, không chuyển thật"],"ms-spring-4f":["Xoá mọi lệnh đang giữ","Khoá nhịp, cấm dùng bảo vệ","Ép chuyển sang sợi bảo vệ cùng nhịp","Ép chuyển vòng quanh nhịp này","Xin chuyển nhẹ trong nhịp","Xin chuyển nhẹ vòng quanh nhịp","Chạy thử chuyển trong nhịp","Chạy thử chuyển vòng, không chuyển thật"],"odu-sncp":["Xoá mọi lệnh đang giữ","Khoá, cấm dùng đường bảo vệ","Ép chuyển tín hiệu sang bảo vệ","Ép đưa tín hiệu về đường làm việc","Xin chuyển tín hiệu sang bảo vệ","Xin đưa tín hiệu về làm việc","Chạy thử, không chuyển thật","Đóng băng, không đổi trạng thái nữa"]};
  var PL_FLD = {"request":["Xin gì?"],"channel":["Cho kênh nào?",{"1111":"Lưu lượng phụ","0000":"Chưa có kênh nào (rỗng)","0001–1110":"Kênh thường số 1–14"}],"bridged":["Đang bắc cầu kênh nào?"],"arch":["Kiểu bảo vệ nào?",{"0":"1+1: gửi song song","1":"1:n: dùng chung"}],"lin-status":["Có cảnh báo ngược không?",{"100":"Một chiều (tuỳ khu vực)","101":"Hai chiều (tuỳ khu vực)","110":"Báo ngược: phía tôi nhận bị hỏng","111":"Cảnh báo đoạn phía trước hỏng","000":"Không cảnh báo"}],"dest":["Byte viết cho nút nào? (đích)"],"src":["Ai viết byte này? (nút nguồn)"],"path":["Đi đường ngắn hay dài?",{"0":"Đường ngắn, qua nhịp hỏng","1":"Đường dài, đi vòng quanh"}],"ring-status":["Đang làm gì?",{"100":"Dự trữ, chưa dùng","101":"Dự trữ, chưa dùng","110":"Báo ngược: phía tôi nhận bị hỏng","111":"Cảnh báo đoạn phía trước hỏng","011":"Đang chở lưu lượng phụ","010":"Đã bắc cầu và chuyển","001":"Đã bắc cầu","000":"Chưa bắc cầu, chưa chuyển"}],"odu-A":["Có dùng báo hiệu APS không?",{"0":"Không dùng APS","1":"Có dùng APS"}],"odu-B":["Kiểu bảo vệ nào?",{"0":"1+1: gửi song song","1":"1:n: dùng chung"}],"odu-D":["Một hay hai chiều?",{"0":"Một chiều","1":"Hai chiều"}],"odu-R":["Có tự quay về không?",{"0":"Không tự quay về","1":"Tự quay về sau khi chờ"}],"reqsig":["Cần tín hiệu nào?"],"reserved":["Dự trữ, chưa dùng"]};
  var PL_SAY = {"sncp-vc/cut-uni":["C mất tín hiệu từ B, tự chọn bản đến từ D (đường bảo vệ)","A không bị ảnh hưởng chiều về, vẫn nghe bản đường làm việc","D cũng mất luồng s2 từ B nên tự chuyển sang bản đi qua A"],
    "sncp-vc/revert-wtr":["Sau khi cắt, C chọn bản bảo vệ cho luồng s1 chiều A→C","A tự chọn bản bảo vệ cho s1 chiều C→A, không cần hỏi C","D chọn bản bảo vệ cho s2 (chiều B→D), đi qua A","B chọn bản bảo vệ cho s2 (chiều D→B), đi qua A","Sợi sửa xong, C chờ 300 giây cho chắc, vẫn chọn bản bảo vệ","Hết 300 giây, C quay về đường làm việc","A cũng quay về đường làm việc","D quay về đường làm việc cho s2","B quay về đường làm việc cho s2"],
    "sncp-vc/snc-n-sd":["C thấy lỗi bit nhiều trên s1 (SNC/N) nên chuyển sang bản bảo vệ","A cũng thấy lỗi bit ở chiều về của s1 nên tự chuyển sang bản bảo vệ","D thấy lỗi bit trên s2 nên chuyển sang bản đi qua A","B thấy lỗi bit ở chiều về của s2 nên chuyển sang bản đi qua A"],
    "sncp-vc/snc-n-sd-uni":["C thấy lỗi bit trên s1 (chỉ sợi B→C hỏng) nên chuyển sang bản đi qua D","D thấy lỗi bit trên s2 nên chuyển sang bản đi qua A","A vẫn nhận tốt chiều về của s1 nên không làm gì; không có APS báo cho A","B vẫn nhận tốt chiều về của s2 nên không làm gì"],
    "sncp-vc/snc-n-tim":["C đọc J1/J2 của s1 thấy sai nhận dạng (SNC/N) nên chọn bản bảo vệ","A không bị ảnh hưởng: chiều C→A của s1 vẫn đúng nhận dạng","s2 đi cùng sợi B→C nhưng đấu đúng nên D vẫn chọn đường làm việc","Hết TIM, nhưng non-revertive nên C vẫn ở lại bản bảo vệ"],
    "sncp-vc/snc-i-ais":["C thấy TU-AIS của s1 từ lớp server nên chọn bản bảo vệ","A không bị ảnh hưởng: chiều C→A của s1 không có AIS","Hết TU-AIS, nhưng non-revertive nên C vẫn ở lại bản bảo vệ"],
    "sncp-vc/fs-p-fail":["Lệnh FS chỉ ép bộ chọn s1 (A→C) ở C; s2 chỉ đi xuyên C nên không bị ảnh hưởng","Sợi D→C đứt (bản bảo vệ của s1): lệnh FS vẫn giữ, s1 A→C mất tới khi Clear","B mất s2 từ D (đi qua C) nên tự chuyển sang bản D→A→B, VC-4 vẫn sống"],
    "msp-1p1/t7-6":["C gửi A: bình thường","A gửi C: bình thường","C gửi A: báo sợi đứt, xin chuyển (kênh 1)","A gửi C: bình thường","C gửi A: báo sợi đứt, xin chuyển (kênh 1)","A gửi C: đã nhận, đang làm (kênh 1); đã bắc cầu kênh 1","C gửi A: báo sợi đứt, xin chuyển (kênh 1); đã bắc cầu kênh 1; chọn đường bảo vệ","A gửi C: đã nhận, đang làm (kênh 1); đã bắc cầu kênh 1","C gửi A: báo sợi đứt, xin chuyển (kênh 1); đã bắc cầu kênh 1; chọn đường bảo vệ","A gửi C: đã nhận, đang làm (kênh 1); đã bắc cầu kênh 1; chọn đường bảo vệ","C gửi A: đã sửa, ở lại đường bảo vệ (kênh 1); đã bắc cầu kênh 1; chọn đường bảo vệ","A gửi C: đã nhận, đang làm (kênh 1); đã bắc cầu kênh 1; chọn đường bảo vệ","C gửi A: báo chính đường bảo vệ yếu; đã bắc cầu kênh 1","A gửi C: đã nhận, đang làm (kênh 1); đã bắc cầu kênh 1","C gửi A: báo chính đường bảo vệ yếu; đã bắc cầu kênh 1","A gửi C: đã nhận, đang làm","C gửi A: báo chính đường bảo vệ yếu","A gửi C: đã nhận, đang làm","C gửi A: bình thường","A gửi C: đã nhận, đang làm","C gửi A: bình thường","A gửi C: bình thường"],
    "msp-1p1/uni-sf":["C gửi A: báo sợi đứt, xin chuyển (kênh 1); chọn đường bảo vệ","A gửi C: bình thường; đã bắc cầu kênh 1","C gửi A: đã sửa, ở lại đường bảo vệ (kênh 1); chọn đường bảo vệ"],
    "msp-1p1/bi-revert":["C gửi A: báo sợi đứt, xin chuyển (kênh 1); đã bắc cầu kênh 1; chọn đường bảo vệ","A gửi C: đã nhận, đang làm (kênh 1); đã bắc cầu kênh 1; chọn đường bảo vệ","C gửi A: đã sửa, chờ cho chắc (kênh 1); đã bắc cầu kênh 1; đang chờ khôi phục","A gửi C: đã nhận, đang làm (kênh 1); đã bắc cầu kênh 1; chọn đường bảo vệ","C gửi A: bình thường; đã bắc cầu kênh 1","A gửi C: bình thường","C gửi A: bình thường"],
    "msp-1n/t7-5":["C gửi A: bình thường (lưu lượng phụ); đã bắc cầu lưu lượng phụ","A gửi C: bình thường (lưu lượng phụ); đã bắc cầu lưu lượng phụ","C gửi A: báo sợi yếu, ưu tiên thấp (kênh 2)","A gửi C: bình thường (lưu lượng phụ); đã bắc cầu lưu lượng phụ","C gửi A: báo sợi yếu, ưu tiên thấp (kênh 2)","A gửi C: đã nhận, đang làm (kênh 2); đã bắc cầu kênh 2","C gửi A: báo sợi yếu, ưu tiên thấp (kênh 2); đã bắc cầu kênh 2; chọn đường bảo vệ","A gửi C: đã nhận, đang làm (kênh 2); đã bắc cầu kênh 2","C gửi A: báo sợi yếu, ưu tiên thấp (kênh 2); đã bắc cầu kênh 2; chọn đường bảo vệ","A gửi C: đã nhận, đang làm (kênh 2); đã bắc cầu kênh 2; chọn đường bảo vệ","C gửi A: báo sợi yếu, ưu tiên thấp (kênh 2); đã bắc cầu kênh 2","A gửi C: báo sợi đứt, ưu tiên thấp (kênh 1)","C gửi A: đã nhận, đang làm (kênh 1); đã bắc cầu kênh 1","A gửi C: báo sợi đứt, ưu tiên thấp (kênh 1)","C gửi A: đã nhận, đang làm (kênh 1); đã bắc cầu kênh 1","A gửi C: báo sợi đứt, ưu tiên thấp (kênh 1); đã bắc cầu kênh 1; chọn đường bảo vệ","C gửi A: đã nhận, đang làm (kênh 1); đã bắc cầu kênh 1; chọn đường bảo vệ","A gửi C: báo sợi đứt, ưu tiên thấp (kênh 1); đã bắc cầu kênh 1; chọn đường bảo vệ","C gửi A: đã nhận, đang làm (kênh 1); đã bắc cầu kênh 1","A gửi C: đã sửa, chờ cho chắc (kênh 1); đã bắc cầu kênh 1; đang chờ khôi phục","C gửi A: báo sợi yếu, ưu tiên thấp (kênh 2)","A gửi C: đã sửa, chờ cho chắc (kênh 1); đã bắc cầu kênh 1","C gửi A: báo sợi yếu, ưu tiên thấp (kênh 2)","A gửi C: đã nhận, đang làm (kênh 2); đã bắc cầu kênh 2","C gửi A: báo sợi yếu, ưu tiên thấp (kênh 2); đã bắc cầu kênh 2; chọn đường bảo vệ","A gửi C: đã nhận, đang làm (kênh 2); đã bắc cầu kênh 2","C gửi A: báo sợi yếu, ưu tiên thấp (kênh 2); đã bắc cầu kênh 2; chọn đường bảo vệ","A gửi C: đã nhận, đang làm (kênh 2); đã bắc cầu kênh 2; chọn đường bảo vệ","C gửi A: đã sửa, chờ cho chắc (kênh 2); đã bắc cầu kênh 2; đang chờ khôi phục","A gửi C: đã nhận, đang làm (kênh 2); đã bắc cầu kênh 2; chọn đường bảo vệ","C gửi A: bình thường (lưu lượng phụ)","A gửi C: đã nhận, đang làm (kênh 2); đã bắc cầu kênh 2","C gửi A: bình thường (lưu lượng phụ)","A gửi C: bình thường (lưu lượng phụ); đã bắc cầu lưu lượng phụ","C gửi A: bình thường (lưu lượng phụ); đã bắc cầu lưu lượng phụ","A gửi C: bình thường (lưu lượng phụ); đã bắc cầu lưu lượng phụ","C gửi A: bình thường (lưu lượng phụ); đã bắc cầu lưu lượng phụ","A gửi C: bình thường (lưu lượng phụ); đã bắc cầu lưu lượng phụ"],
    "msp-1n/fs-w3":["A gửi C: xin ép chuyển (kênh 3)","C gửi A: đã nhận, đang làm (kênh 3); đã bắc cầu kênh 3","A gửi C: xin ép chuyển (kênh 3); đã bắc cầu kênh 3; chọn đường bảo vệ","C gửi A: đã nhận, đang làm (kênh 3); đã bắc cầu kênh 3; chọn đường bảo vệ","A gửi C: bình thường (lưu lượng phụ)","C gửi A: bình thường (lưu lượng phụ); đã bắc cầu lưu lượng phụ","A gửi C: bình thường (lưu lượng phụ); đã bắc cầu lưu lượng phụ"],
    "ms-spring-2f/i2-uni-sfr":["C gửi B, đường ngắn: bình thường","C gửi D, đường ngắn: bình thường","D gửi C, đường ngắn: bình thường","D gửi E, đường ngắn: bình thường","D gửi C, đường ngắn: sợi đứt, xin chuyển vòng; kèm báo ngược nhịp hỏng","D gửi C, đường dài: sợi đứt, xin chuyển vòng","E, F, A, B cho kênh bảo vệ đi thẳng qua, bỏ lưu lượng phụ s5","A cũng cho cả kênh bảo vệ đi thẳng qua","C gửi D, đường ngắn: đã nhận, đang làm (vòng)","C gửi D, đường dài: sợi đứt, xin chuyển vòng","C gửi D, đường ngắn: đã nhận, đang làm (vòng); đã bắc cầu và chuyển","C gửi D, đường dài: sợi đứt, xin chuyển vòng; đã bắc cầu và chuyển","D gửi C, đường ngắn: sợi đứt, xin chuyển vòng; kèm báo ngược nhịp hỏng","D gửi C, đường dài: sợi đứt, xin chuyển vòng; đã bắc cầu và chuyển","D gửi C, đường ngắn: đã sửa, chờ cho chắc; đã bắc cầu và chuyển","D gửi C, đường dài: đã sửa, chờ cho chắc; đã bắc cầu và chuyển","C gửi D, đường dài: đã sửa, chờ cho chắc; đã bắc cầu và chuyển","D gửi C, đường ngắn: bình thường; đã bắc cầu","D gửi C, đường dài: bình thường; đã bắc cầu","C gửi B, đường ngắn: bình thường","C gửi D, đường ngắn: bình thường","D gửi C, đường ngắn: bình thường","D gửi E, đường ngắn: bình thường"],
    "ms-spring-2f/i3-bi-sfr":["C gửi D, đường ngắn: sợi đứt, xin chuyển vòng; kèm báo ngược nhịp hỏng","C gửi D, đường dài: sợi đứt, xin chuyển vòng","D gửi C, đường ngắn: sợi đứt, xin chuyển vòng; kèm báo ngược nhịp hỏng","D gửi C, đường dài: sợi đứt, xin chuyển vòng","B, A, F, E cho cả kênh bảo vệ đi thẳng qua, không can thiệp","C gửi D, đường dài: sợi đứt, xin chuyển vòng; đã bắc cầu và chuyển","D gửi C, đường dài: sợi đứt, xin chuyển vòng; đã bắc cầu và chuyển","C gửi D, đường ngắn: đã nhận, đang làm (vòng); đã bắc cầu và chuyển","D gửi C, đường ngắn: đã nhận, đang làm (vòng); đã bắc cầu và chuyển","C gửi D, đường ngắn: đã sửa, chờ cho chắc; đã bắc cầu và chuyển","C gửi D, đường dài: đã sửa, chờ cho chắc; đã bắc cầu và chuyển","D gửi C, đường ngắn: đã sửa, chờ cho chắc; đã bắc cầu và chuyển","D gửi C, đường dài: đã sửa, chờ cho chắc; đã bắc cầu và chuyển","C gửi D, đường ngắn: đã nhận, đang làm (vòng); đã bắc cầu và chuyển","D gửi C, đường ngắn: đã nhận, đang làm (vòng); đã bắc cầu và chuyển","C gửi D, đường ngắn: bình thường; đã bắc cầu","C gửi D, đường dài: bình thường; đã bắc cầu","D gửi C, đường ngắn: bình thường; đã bắc cầu","D gửi C, đường dài: bình thường; đã bắc cầu","C gửi B, đường ngắn: bình thường","C gửi D, đường ngắn: bình thường","D gửi C, đường ngắn: bình thường","D gửi E, đường ngắn: bình thường"],
    "ms-spring-2f/i5-node-fail":["C gửi D, đường ngắn: sợi đứt, xin chuyển vòng; kèm báo ngược nhịp hỏng","C gửi D, đường dài: sợi đứt, xin chuyển vòng","E gửi D, đường ngắn: sợi đứt, xin chuyển vòng; kèm báo ngược nhịp hỏng","E gửi D, đường dài: sợi đứt, xin chuyển vòng","F, A, B cho kênh bảo vệ đi thẳng qua; lưu lượng phụ s5 bị cắt","C gửi D, đường dài: sợi đứt, xin chuyển vòng; đã bắc cầu và chuyển","E gửi D, đường dài: sợi đứt, xin chuyển vòng; đã bắc cầu và chuyển","D sống lại: C và E bỏ chuyển vòng, về bình thường ngay","C gửi B, đường ngắn: bình thường","C gửi D, đường ngắn: bình thường","E gửi D, đường ngắn: bình thường","E gửi F, đường ngắn: bình thường; đang chở lưu lượng phụ"],
    "ms-spring-2f/i4-sdr":["D gửi C, đường ngắn: sợi yếu, xin chuyển vòng","D gửi C, đường dài: sợi yếu, xin chuyển vòng","C gửi D, đường ngắn: đã nhận, đang làm (vòng)","C gửi D, đường dài: sợi yếu, xin chuyển vòng","C gửi D, đường ngắn: đã nhận, đang làm (vòng); đã bắc cầu","C gửi D, đường dài: sợi yếu, xin chuyển vòng; đã bắc cầu","D gửi C, đường ngắn: sợi yếu, xin chuyển vòng; đã bắc cầu","D gửi C, đường dài: sợi yếu, xin chuyển vòng; đã bắc cầu","D gửi C, đường ngắn: sợi yếu, xin chuyển vòng; đã bắc cầu và chuyển","D gửi C, đường dài: sợi yếu, xin chuyển vòng; đã bắc cầu và chuyển","C gửi D, đường ngắn: đã nhận, đang làm (vòng); đã bắc cầu và chuyển","C gửi D, đường dài: sợi yếu, xin chuyển vòng; đã bắc cầu và chuyển"],
    "ms-spring-4f/i1-span-sf":["C gửi B, đường ngắn: bình thường","C gửi D, đường ngắn: bình thường","D gửi C, đường ngắn: bình thường","D gửi E, đường ngắn: bình thường","D gửi C, đường ngắn: sợi đứt, xin chuyển trong nhịp","D gửi C, đường dài: sợi đứt, xin chuyển trong nhịp","E, A, B chỉ chuyển tiếp byte K, không làm gì thêm","C gửi D, đường ngắn: đã nhận, đang làm (trong nhịp); đã bắc cầu","C gửi D, đường dài: sợi đứt, xin chuyển trong nhịp; đã bắc cầu","D gửi C, đường ngắn: sợi đứt, xin chuyển trong nhịp; đã bắc cầu và chuyển","D gửi C, đường dài: sợi đứt, xin chuyển trong nhịp; đã bắc cầu và chuyển","C gửi D, đường ngắn: đã nhận, đang làm (trong nhịp); đã bắc cầu và chuyển","C gửi D, đường dài: sợi đứt, xin chuyển trong nhịp; đã bắc cầu và chuyển","D gửi C, đường ngắn: đã sửa, chờ cho chắc; đã bắc cầu và chuyển","D gửi C, đường dài: đã sửa, chờ cho chắc; đã bắc cầu và chuyển","C gửi D, đường dài: đã sửa, chờ cho chắc; đã bắc cầu và chuyển","D gửi C, đường ngắn: bình thường; đã bắc cầu","D gửi C, đường dài: bình thường; đã bắc cầu","C gửi B, đường ngắn: bình thường","C gửi D, đường ngắn: bình thường","D gửi C, đường ngắn: bình thường","D gửi E, đường ngắn: bình thường"],
    "ms-spring-4f/i2-ring-sf":["D gửi C, đường ngắn: sợi đứt, xin chuyển vòng; kèm báo ngược nhịp hỏng","D gửi C, đường dài: sợi đứt, xin chuyển vòng","E, A, B cho cả kênh bảo vệ đi thẳng qua; lưu lượng phụ A↔B bị cắt","C gửi D, đường ngắn: đã nhận, đang làm (vòng)","C gửi D, đường dài: sợi đứt, xin chuyển vòng","C gửi D, đường ngắn: đã nhận, đang làm (vòng); đã bắc cầu và chuyển","C gửi D, đường dài: sợi đứt, xin chuyển vòng; đã bắc cầu và chuyển","D gửi C, đường ngắn: sợi đứt, xin chuyển vòng; kèm báo ngược nhịp hỏng","D gửi C, đường dài: sợi đứt, xin chuyển vòng; đã bắc cầu và chuyển"],
    "ms-spring-4f/i5-node-fail-4f":["C gửi D, đường ngắn: sợi đứt, xin chuyển vòng; kèm báo ngược nhịp hỏng","C gửi D, đường dài: sợi đứt, xin chuyển vòng","E gửi D, đường ngắn: sợi đứt, xin chuyển vòng; kèm báo ngược nhịp hỏng","E gửi D, đường dài: sợi đứt, xin chuyển vòng","A, B cho cả kênh bảo vệ đi thẳng qua","C gửi D, đường dài: sợi đứt, xin chuyển vòng; đã bắc cầu và chuyển","E gửi D, đường dài: sợi đứt, xin chuyển vòng; đã bắc cầu và chuyển"],
    "odu-sncp/i2-bi":["A gửi B: bình thường","B gửi A: bình thường","A gửi B: báo tín hiệu hỏng (tín hiệu 1); chọn đường bảo vệ","B gửi A: đã nhận, đang làm (tín hiệu 1); chọn đường bảo vệ","A gửi B: đã sửa, ở lại đường bảo vệ (tín hiệu 1); chọn đường bảo vệ","B gửi A: đã sửa, ở lại đường bảo vệ (tín hiệu 1); chọn đường bảo vệ"],
    "odu-sncp/i1-uni":["A gửi B: bình thường","B gửi A: bình thường","A gửi B: báo tín hiệu hỏng (tín hiệu 1); chọn đường bảo vệ","B gửi A: báo tín hiệu yếu (tín hiệu 1); chọn đường bảo vệ","A gửi B: đã sửa, ở lại đường bảo vệ (tín hiệu 1); chọn đường bảo vệ","B gửi A: đã sửa, chờ cho chắc (tín hiệu 1); đang chờ khôi phục","B gửi A: bình thường"],
    "odu-sncp/i4-exer":["A gửi B: chạy thử","B gửi A: đã nhận, đang làm","A gửi B: bình thường","B gửi A: bình thường"],
    "odu-sncp/fs-then-sfp":["A gửi B: xin ép chuyển (tín hiệu 1); chọn đường bảo vệ","B gửi A: đã nhận, đang làm (tín hiệu 1); chọn đường bảo vệ","A gửi B: báo chính đường bảo vệ hỏng","B gửi A: đã nhận, đang làm"]};
  function plFam(s) { return s.id === "sncp-vc" ? "sncp" : s.id === "odu-sncp" ? "odu" : /spring/.test(s.id) ? "ring" : "lin"; }
  function plKey(s, f) {
    if (s.id === "odu-sncp" && f.field === "type") return "odu-" + f.name.slice(-1);
    if (f.field === "status") return plFam(s) === "ring" ? "ring-status" : "lin-status";
    return f.field;
  }
  SCH.forEach(function (s) {
    var fam = plFam(s);
    s.requests.forEach(function (r) { r.plain = PL_REQ[fam][r.abbr]; });
    (s.status || []).forEach(function (r) { r.plain = PL_ST[fam === "ring" ? "ring" : "lin"][r.abbr]; });
    s.commands.forEach(function (c, i) { c.plain = PL_CMD[s.id][i]; });
    if (s.aps) s.aps.bytes.forEach(function (b) { b.fields.forEach(function (f) {
      var p = PL_FLD[plKey(s, f)]; f.plain = p[0];
      if (f.values && p[1]) f.values.forEach(function (v) { v.plain = p[1][v.v]; });
    }); });
    s.examples.forEach(function (e) { var say = PL_SAY[s.id + "/" + e.id]; e.expect.forEach(function (x, i) { x.say = say[i]; }); });
  });
})();

// GD14e – cách đọc chữ viết tắt (phản hồi 2026-12-24: "LP thì biết là lock…, nhưng -S kèm theo, FS-R thì R là gì?").
// Tên = PHẦN ĐẦU (loại yêu cầu) + HẬU TỐ (phạm vi / vị trí lỗi). Nguồn: G.841 (10/1998) Bảng 7-1 (tuyến tính), Bảng 7-7 (vòng: -S span, -R ring),
// §7.2.4.2 (vòng 4 sợi -P: lỗi trên sợi bảo vệ), Bảng 7-5 (-H/-L ưu tiên kênh 1:n), Bảng 7-8 (trạng thái K2); G.873.1 Bảng 9-1 (LoP).
(function () {
  window.TPROT.abbrev = {
    note: "Đọc tên mã = phần đầu (xin gì) + hậu tố (ở đâu / mức nào). Ví dụ FS-R = Forced Switch – Ring: ép chuyển mạch kiểu vòng; SF-S = Signal Fail – Span: sợi đứt, xin chuyển trong nhịp.",
    heads: [
      { abbr: "LP", full: "Lockout of Protection", vi: "Khoá bảo vệ: cấm dùng đường/kênh bảo vệ" },
      { abbr: "LoP", full: "Lockout of Protection (G.873.1)", vi: "Như LP, cách viết của ODU" },
      { abbr: "FS", full: "Forced Switch", vi: "Ép chuyển (lệnh người vận hành, bỏ qua lỗi thấp hơn)" },
      { abbr: "SF", full: "Signal Fail", vi: "Tín hiệu hỏng hẳn (LOS, LOF, AIS…) – tự động" },
      { abbr: "SD", full: "Signal Degrade", vi: "Tín hiệu suy giảm (lỗi bit vượt ngưỡng) – tự động" },
      { abbr: "MS", full: "Manual Switch", vi: "Chuyển nhẹ (lệnh người vận hành, chỉ khi không có lỗi)" },
      { abbr: "WTR", full: "Wait to Restore", vi: "Chờ khôi phục: đã sửa, chờ cho chắc rồi quay về" },
      { abbr: "EXER", full: "Exercise / Exerciser", vi: "Chạy thử giao thức, không chuyển thật" },
      { abbr: "RR", full: "Reverse Request", vi: "Trả lời yêu cầu của đầu kia (\"đã nhận\")" },
      { abbr: "DNR", full: "Do Not Revert", vi: "Đã sửa nhưng không quay về (non-revertive)" },
      { abbr: "NR", full: "No Request", vi: "Không có yêu cầu – bình thường" }
    ],
    suffixes: [
      { abbr: "-S", full: "Span", vi: "Nhịp: chuyển sang sợi bảo vệ của CÙNG nhịp (chỉ vòng 4 sợi)" },
      { abbr: "-R", full: "Ring", vi: "Vòng: bắc cầu + vòng lại sang kênh bảo vệ đi ngược quanh vòng" },
      { abbr: "-P", full: "Protection", vi: "Lỗi nằm trên chính đường/sợi bảo vệ" },
      { abbr: "-W", full: "Working", vi: "Lệnh hướng về đường làm việc (FS-W, MS-W)" },
      { abbr: "-H", full: "High priority", vi: "Ưu tiên cao (kênh quan trọng, MSP 1:n)" },
      { abbr: "-L", full: "Low priority", vi: "Ưu tiên thấp (kênh thường, MSP 1:n)" }
    ],
    others: [
      { abbr: "Br", full: "Bridged", vi: "Đã bắc cầu: gửi lưu lượng sang kênh bảo vệ" },
      { abbr: "Br&Sw", full: "Bridged and Switched", vi: "Đã bắc cầu và chuyển bộ chọn" },
      { abbr: "ET", full: "Extra Traffic", vi: "Kênh bảo vệ đang chở lưu lượng phụ" },
      { abbr: "MS-RDI", full: "Multiplex Section Remote Defect Indication", vi: "Báo ngược: phía tôi nhận bị hỏng" },
      { abbr: "MS-AIS", full: "Multiplex Section Alarm Indication Signal", vi: "Tín hiệu cảnh báo: đoạn phía trước hỏng" },
      { abbr: "S / L", full: "Short / Long path", vi: "Đường ngắn (qua nhịp kề) / đường dài (vòng quanh)" },
      { abbr: "W / P", full: "Working / Protection", vi: "Đường làm việc / đường bảo vệ" },
      { abbr: "APS", full: "Automatic Protection Switching", vi: "Báo hiệu chuyển mạch bảo vệ tự động (K1/K2, APS/PCC)" }
    ]
  };
})();
