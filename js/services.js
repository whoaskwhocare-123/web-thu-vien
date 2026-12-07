/* Nghiệp vụ tra cứu sách; xác thực tài khoản nằm trong js/services/tai-khoan.js. */
(function () {
  "use strict";
  var Store = window.Store;
  var CONST = window.CONST;

  function result(ok, msg, data) {
    return { ok: !!ok, msg: msg, data: data == null ? null : data };
  }
  function normalizeText(value) {
    return String(value == null ? "" : value)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D")
      .toLowerCase()
      .trim();
  }

  function searchBooks(query, filters, page) {
    var db = Store.load();
    var q = normalizeText(query);
    var options = filters || {};
    var category = options.category || options.genre || "";
    var docTypeFilter = options.docType || "";
    var onlyAvailable = !!(options.available || options.availableOnly || options.stock);
    var pageSize = Number(options.pageSize) > 0 ? Math.floor(Number(options.pageSize)) : 12;
    var currentPage = Number(page) > 0 ? Math.floor(Number(page)) : 1;
    var matched = db.titles.filter(function (title) {
      if (category && title.category !== category) return false;
      var copies = db.copies.filter(function (copy) { return copy.titleId === title.id; });
      if (docTypeFilter === "print" && copies.length === 0) return false;
      if (docTypeFilter === "digital" && !title.digitalUrl) return false;
      var haystack = normalizeText([
        title.title, (title.authors || []).join(" "), title.publisher, title.isbn, title.category
      ].join(" "));
      if (q && !q.split(/\s+/).filter(Boolean).every(function (word) {
        return haystack.indexOf(word) !== -1;
      })) return false;
      if (onlyAvailable) {
        if (copies.length) return copies.some(function (copy) { return copy.status === CONST.COPY_STATUS.AVAILABLE; });
        if (!title.digitalUrl) return false;
      }
      return true;
    });

    var total = matched.length;
    var totalPages = Math.max(1, Math.ceil(total / pageSize));
    if (currentPage > totalPages) currentPage = totalPages;
    var start = (currentPage - 1) * pageSize;
    var items = matched.slice(start, start + pageSize).map(function (title) {
      var copies = db.copies.filter(function (copy) { return copy.titleId === title.id; });
      var availableCount = copies.filter(function (copy) {
        return copy.status === CONST.COPY_STATUS.AVAILABLE;
      }).length;
      var hasDigital = !!title.digitalUrl;
      var docType = copies.length
        ? (hasDigital ? "Sách in và tài liệu số" : "Sách in")
        : (hasDigital ? "Tài liệu số" : "Sách in");
      var status = availableCount > 0
        ? "Còn sách"
        : (copies.length === 0 && hasDigital ? "Tài liệu số" : "Hết bản");
      return {
        id: title.id, title: title.title, authors: title.authors || [], publisher: title.publisher,
        isbn: title.isbn, category: title.category, year: title.year, summary: title.summary,
        cover: title.cover, digitalUrl: title.digitalUrl || null, availableCount: availableCount,
        docType: docType, status: status
      };
    });
    return result(true, "Tìm sách thành công.", {
      items: items, page: currentPage, pageSize: pageSize, total: total, totalPages: totalPages
    });
  }

  function getTitleDetail(titleId) {
    var db = Store.load();
    var title = db.titles.find(function (item) { return item.id === titleId; });
    if (!title) return result(false, "Không tìm thấy đầu sách.", null);
    var copies = db.copies.filter(function (copy) { return copy.titleId === title.id; })
      .map(function (copy) { return { barcode: copy.barcode, status: copy.status, shelf: copy.shelf }; });
    var availableCount = copies.filter(function (copy) {
      return copy.status === CONST.COPY_STATUS.AVAILABLE;
    }).length;
    var hasDigital = !!title.digitalUrl;
    var docType = copies.length
      ? (hasDigital ? "Sách in và tài liệu số" : "Sách in")
      : (hasDigital ? "Tài liệu số" : "Sách in");
    var status = availableCount > 0
      ? "Còn sách"
      : (copies.length === 0 && hasDigital ? "Tài liệu số" : "Hết bản");
    return result(true, "Lấy chi tiết sách thành công.", {
      id: title.id, title: title.title, authors: title.authors || [], publisher: title.publisher,
      year: title.year, isbn: title.isbn, category: title.category, summary: title.summary,
      cover: title.cover, copies: copies, status: status, availableCount: availableCount,
      docType: docType, price: Number(title.price) || 0, digitalUrl: title.digitalUrl || null
    });
  }

  function requestBorrow(titleId) {
    var user = window.Auth && window.Auth.current();
    if (!user) {
      return result(false, "Vui lòng đăng nhập để yêu cầu mượn sách.", { needLogin: true });
    }
    if (user.role !== CONST.ROLE.READER) {
      return result(false, "Chỉ bạn đọc mới có thể gửi yêu cầu mượn.", null);
    }

    var db = Store.load();
    var title = db.titles.find(function (item) { return item.id === titleId; });
    var availableCopy = db.copies.find(function (copy) {
      return copy.titleId === titleId && copy.status === CONST.COPY_STATUS.AVAILABLE;
    });
    if (!title || !availableCopy) {
      return result(false, "Hiện không còn bản sách có thể mượn.", null);
    }

    var now = new Date();
    var card = db.cards.find(function (item) { return item.userId === user.id; });
    if (!card) {
      return result(false, "Bạn chưa có thẻ thư viện.", null);
    }
    if (card.status !== CONST.CARD_STATUS.ACTIVE) {
      var cardMessage = "Thẻ thư viện chưa hoạt động.";
      if (card.status === CONST.CARD_STATUS.REVIEW) {
        cardMessage = "Thẻ thư viện đang chờ duyệt.";
      } else if (card.status === CONST.CARD_STATUS.PICKUP) {
        cardMessage = "Thẻ thư viện đang chờ nhận.";
      } else if (card.status === CONST.CARD_STATUS.EXPIRED) {
        cardMessage = "Thẻ thư viện đã hết hạn.";
      } else if (card.status === CONST.CARD_STATUS.LOCKED) {
        cardMessage = "Thẻ thư viện đang bị khóa.";
      }
      return result(false, cardMessage, null);
    }
    if (card.expiresAt && new Date(card.expiresAt) < now) {
      return result(false, "Thẻ thư viện đã hết hạn.", null);
    }

    var storedUser = db.users.find(function (item) { return item.id === user.id; });
    var borrowLocked = user.borrowLocked === true ||
      (user.borrowLocked !== false && storedUser && storedUser.borrowLocked === true);
    if (borrowLocked) {
      var borrowLockReason = user.borrowLockReason || (storedUser && storedUser.borrowLockReason);
      return result(false, borrowLockReason
        ? "Bạn đang bị khóa quyền mượn: " + borrowLockReason
        : "Bạn đang bị khóa quyền mượn.", null);
    }

    var loanStatus = CONST.LOAN_STATUS;
    var activeStatuses = [loanStatus.PENDING, loanStatus.APPROVED, loanStatus.BORROWING];
    var activeLoanCount = db.loans.filter(function (loan) {
      return loan.userId === user.id && activeStatuses.indexOf(loan.status) !== -1;
    }).length;
    var maxBooks = Number(db.settings.maxBooks);
    if (activeLoanCount >= maxBooks) {
      return result(false, "Bạn đã mượn/yêu cầu đủ " + maxBooks + " cuốn.", null);
    }

    var requestedAt = now.toISOString();
    var holdUntil = new Date(now.getTime() + Number(db.settings.holdHours) * 60 * 60 * 1000).toISOString();
    availableCopy.status = CONST.COPY_STATUS.HELD;
    var loan = {
      id: Store.nextId(db.loans, "L", 3),
      userId: user.id,
      barcode: availableCopy.barcode,
      status: loanStatus.PENDING,
      source: "online",
      requestedAt: requestedAt,
      holdUntil: holdUntil,
      renewals: 0
    };
    db.loans.push(loan);
    Store.save(db);

    var holdDate = new Date(holdUntil);
    var holdTime = String(holdDate.getHours()).padStart(2, "0") + ":" +
      String(holdDate.getMinutes()).padStart(2, "0");
    return result(true, "Đã gửi yêu cầu mượn, đang chờ duyệt. Bản sách được giữ đến " +
      Store.fmtDate(holdUntil) + " " + holdTime, {
        loanId: loan.id, barcode: loan.barcode, holdUntil: holdUntil
      });
  }

  window.LibraryServices = {
    searchBooks: searchBooks,
    getTitleDetail: getTitleDetail,
    requestBorrow: requestBorrow
  };
})();
