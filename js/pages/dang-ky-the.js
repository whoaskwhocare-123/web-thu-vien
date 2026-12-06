/* Trang dang-ky-the.html: bạn đọc gửi yêu cầu cấp thẻ thư viện và theo dõi trạng thái.
   Quy tắc: docs/quy-tac.md mục 9. Dữ liệu và nghiệp vụ nằm ở js/services/ho-so.js. */
(function () {
  "use strict";

  if (!window.HoSo || !window.Auth) return;
  var Store = window.Store;

  // Trang chỉ dành cho bạn đọc đã đăng nhập
  window.Auth.ready.then(function () {
  var user = window.Auth.requireRole([window.CONST.ROLE.READER], "dang-nhap.html");
  if (!user) return;

  var $ = function (id) { return document.getElementById(id); };
  var form = $("ct-form");
  var alertBox = $("ct-alert");
  var statusBox = $("ct-status");
  var statusModal = $("ct-status-modal");
  var statusOpen = $("ct-status-open");
  var fields = ["name", "birthDate", "gender", "hometown", "phone", "studentCode", "readerType", "photo"];
  var photoData = "";

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function showAlert(type, msg) {
    alertBox.className = "auth-alert auth-alert--" + type;
    alertBox.textContent = msg;
    alertBox.hidden = false;
  }
  function clearAlert() { alertBox.hidden = true; alertBox.textContent = ""; }

  function setError(name, msg) {
    var input = $("ct-" + name);
    var out = $("ct-" + name + "-error");
    if (out) out.textContent = msg || "";
    if (input) {
      input.classList.toggle("is-invalid", !!msg);
      input.setAttribute("aria-invalid", msg ? "true" : "false");
    }
  }
  function clearErrors() { fields.forEach(function (n) { setError(n, ""); }); }
  function showErrors(errors) {
    var first = null;
    fields.forEach(function (n) {
      if (errors[n]) { setError(n, errors[n]); if (!first) first = $("ct-" + n); }
    });
    if (first) first.focus();
  }

  /* ----- Khối trạng thái yêu cầu thẻ ----- */
  var STEPS = [
    { key: "Chờ duyệt", note: "Đã gửi yêu cầu, chưa xử lý" },
    { key: "Chờ nhận thẻ", note: "Đã duyệt, đến nhận thẻ tại quầy" },
    { key: "Hoạt động", note: "Thẻ đã được kích hoạt" }
  ];

  function renderStatus(card) {
    if (!card) {
      statusBox.innerHTML = "";
      statusOpen.hidden = true;
      return;
    }
    var idx = STEPS.map(function (s) { return s.key; }).indexOf(card.status);
    var steps = STEPS.map(function (s, i) {
      var cls = i < idx ? "is-done" : i === idx ? "is-current" : "";
      return '<li class="' + cls + '"' + (i === idx ? ' aria-current="step"' : "") + '><span class="card-step-name">' +
        esc(s.key) + '</span><span class="card-step-note">' + esc(s.note) + "</span></li>";
    }).join("");

    var lines = [];
    lines.push("<dt>Mã thẻ</dt><dd>" + esc(card.id) + "</dd>");
    if (card.requestedAt) lines.push("<dt>Ngày gửi yêu cầu</dt><dd>" + Store.fmtDate(card.requestedAt) + "</dd>");
    if (card.pickupUntil) lines.push("<dt>Nhận thẻ trước ngày</dt><dd>" + Store.fmtDate(card.pickupUntil) + "</dd>");
    if (card.issuedAt) lines.push("<dt>Ngày cấp</dt><dd>" + Store.fmtDate(card.issuedAt) + "</dd>");
    if (card.expiresAt) lines.push("<dt>Hạn sử dụng</dt><dd>" + Store.fmtDate(card.expiresAt) + "</dd>");
    lines.push("<dt>Phí làm thẻ</dt><dd>" + Store.fmtMoney(card.fee) + " (nộp khi nhận thẻ)</dd>");

    var tone = card.status === "Hoạt động" ? "ok" :
      card.status === "Chờ nhận thẻ" ? "wait" :
      card.status === "Chờ duyệt" ? "review" : "bad";
    statusBox.innerHTML =
      '<p class="account-badge-row"><span class="card-badge card-badge--' + tone + '">' + esc(card.status) + "</span></p>" +
      '<ol class="card-steps" aria-label="Các bước làm thẻ">' + steps + "</ol>" +
      '<p class="account-note">' + esc(card.meaning) + "</p>" +
      '<dl class="account-dl">' + lines.join("") + "</dl>";
    statusOpen.hidden = false;
  }

  /* ----- Điền sẵn thông tin có trong hồ sơ ----- */
  function prefill(u) {
    $("ct-name").value = u.name || "";
    $("ct-birthDate").value = u.birthDate || "";
    $("ct-gender").value = u.gender || "";
    $("ct-hometown").value = u.hometown || "";
    $("ct-phone").value = u.phone || "";
    $("ct-studentCode").value = u.studentCode || "";
    $("ct-readerType").value = u.readerType || "";
    $("ct-birthDate").max = new Date().toISOString().slice(0, 10);
  }

  function lockForm(reason) {
    Array.prototype.forEach.call(form.elements, function (el) { el.disabled = true; });
    form.classList.add("is-locked");
    $("ct-locked").textContent = reason;
    $("ct-locked").hidden = false;
  }

  async function refresh() {
    var st = await window.HoSo.getCardState();
    if (!st.ok) { showAlert("error", st.msg); return; }
    $("ct-fee").textContent = Store.fmtMoney(st.data.settings.cardFee);
    renderStatus(st.data.card);
    if (st.data.canRegister) {
      prefill(st.data.user);
    } else {
      lockForm(st.data.reason);
    }
  }

  /* ----- Ảnh (không bắt buộc): thu nhỏ để vừa localStorage ----- */
  $("ct-photo").addEventListener("change", function () {
    setError("photo", "");
    photoData = "";
    $("ct-photo-preview").hidden = true;
    var file = this.files && this.files[0];
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { setError("photo", "Chỉ nhận ảnh JPG, PNG hoặc WebP."); this.value = ""; return; }
    if (file.size > 5 * 1024 * 1024) { setError("photo", "Ảnh tối đa 5 MB."); this.value = ""; return; }
    var reader = new FileReader();
    reader.onload = function () {
      var img = new Image();
      img.onload = function () {
        var max = 240;
        var scale = Math.min(1, max / Math.max(img.width, img.height));
        var canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        photoData = canvas.toDataURL("image/jpeg", 0.8);
        var prev = $("ct-photo-preview");
        prev.src = photoData;
        prev.hidden = false;
      };
      img.onerror = function () { setError("photo", "Không đọc được ảnh này."); };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });

  form.addEventListener("submit", async function (event) {
    event.preventDefault();
    clearAlert();
    clearErrors();
    var res = await window.HoSo.requestCard({
      name: $("ct-name").value,
      birthDate: $("ct-birthDate").value,
      gender: $("ct-gender").value,
      hometown: $("ct-hometown").value,
      phone: $("ct-phone").value,
      studentCode: $("ct-studentCode").value,
      readerType: $("ct-readerType").value,
      photo: photoData
    });
    if (!res.ok) {
      if (res.data && res.data.errors) showErrors(res.data.errors);
      showAlert("error", res.msg);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    refresh();
    showAlert("success", res.msg);
    bootstrap.Modal.getOrCreateInstance(statusModal).show();
  });

  refresh();
  });
})();
