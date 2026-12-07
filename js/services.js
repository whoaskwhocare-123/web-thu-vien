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

  window.LibraryServices = { searchBooks: searchBooks, getTitleDetail: getTitleDetail };
})();
