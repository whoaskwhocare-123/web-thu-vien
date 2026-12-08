(function () {
  "use strict";

  var Store = window.Store;
  var CONST = window.CONST;

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = String(text);
    return node;
  }

  function dateText(value) {
    return value ? Store.fmtDate(value) : "—";
  }

  function appendViolation(item, body) {
    var row = element("tr");
    row.appendChild(element("td", "", item.type || "—"));
    row.appendChild(element("td", "", dateText(item.createdAt)));

    var strikeCell = element("td");
    if (item.counted) {
      strikeCell.textContent = "Tính vào số lỗi";
    } else if (Number(item.strike) === 1) {
      strikeCell.textContent = "Hết hiệu lực (" + dateText(item.expiresAt) + ")";
    } else {
      strikeCell.textContent = "Không tính vào số lỗi";
    }
    row.appendChild(strikeCell);

    row.appendChild(element("td", "", Store.fmtMoney(item.fineAmount)));
    var statusText = item.fineStatus === CONST.FINE_STATUS.UNPAID
      ? CONST.FINE_STATUS.UNPAID
      : (item.fineStatus === CONST.FINE_STATUS.PAID
        ? CONST.FINE_STATUS.PAID
        : (item.fineStatus || "—"));
    row.appendChild(element("td", "", statusText));

    var dueCell = element("td");
    if (item.payDueDate) {
      dueCell.appendChild(element("div", "", dateText(item.payDueDate)));
      if (item.fineStatus === CONST.FINE_STATUS.UNPAID) {
        dueCell.appendChild(item.payOverdue
          ? element("strong", "text-danger", "Quá hạn nộp")
          : element("strong", "text-success", "Còn " + item.daysToPay + " ngày"));
      }
    } else {
      dueCell.textContent = "—";
    }
    row.appendChild(dueCell);
    body.appendChild(row);
  }

  function renderViolations(data) {
    var rows = document.querySelector("[data-violation-rows]");
    var empty = document.querySelector("[data-violations-empty]");
    rows.replaceChildren();
    data.items.forEach(function (item) { appendViolation(item, rows); });
    empty.hidden = data.items.length > 0;
    document.querySelector("[data-strike-count]").textContent =
      data.strikes.current + "/" + data.strikes.max;
    document.querySelector("[data-unpaid-total]").textContent =
      Store.fmtMoney(data.unpaidTotal);

    var lockAlert = document.querySelector("[data-borrow-locked]");
    lockAlert.hidden = !data.strikes.locked;
    if (data.strikes.locked) {
      document.querySelector("[data-lock-explanation]").textContent =
        "Quyền mượn bị khóa khi đủ " + data.strikes.max +
        " lỗi hoặc còn nợ phạt; thủ thư sẽ mở khóa sau khi xử lý. ";
    }
  }

  async function init() {
    await window.Auth.ready;
    var loginPage = "dang-nhap.html?next=" + encodeURIComponent("vi-pham.html");
    var user = window.Auth.requireRole([CONST.ROLE.READER], loginPage);
    if (!user) return;

    var response = window.LibraryServices.getMyViolations();
    if (!response.ok || !response.data) {
      document.querySelector("[data-page-message]").textContent = response.msg;
      return;
    }
    renderViolations(response.data);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
