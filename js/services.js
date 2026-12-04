(function () {
  "use strict";

  var Store = window.Store;
  var Auth = window.Auth;
  var CONST = window.CONST;

  // Mật khẩu và mã kích hoạt chỉ là dữ liệu mô phỏng trên localStorage.
  // ===== Khối nhanh-B: tìm sách, chi tiết sách, đăng ký =====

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
    var onlyAvailable = !!(options.available || options.availableOnly || options.stock);
    var pageSize = Number(options.pageSize) > 0 ? Math.floor(Number(options.pageSize)) : 12;
    var currentPage = Number(page) > 0 ? Math.floor(Number(page)) : 1;

    var matched = db.titles.filter(function (title) {
      if (category && title.category !== category) return false;

      var haystack = normalizeText([
        title.title,
        (title.authors || []).join(" "),
        title.publisher,
        title.isbn,
        title.category
      ].join(" "));
      if (q) {
        var words = q.split(/\s+/).filter(Boolean);
        var found = words.every(function (word) { return haystack.indexOf(word) !== -1; });
        if (!found) return false;
      }

      var copies = db.copies.filter(function (copy) { return copy.titleId === title.id; });
      if (onlyAvailable) {
        if (copies.length) {
          return copies.some(function (copy) { return copy.status === CONST.COPY_STATUS.AVAILABLE; });
        }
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
      var isAvailable = copies.some(function (copy) { return copy.status === CONST.COPY_STATUS.AVAILABLE; });
      var isDigital = !!title.digitalUrl && copies.length === 0;
      var status = isDigital ? "Tài liệu số" : (isAvailable ? "Còn sách" : "Không còn bản sách");

      return {
        id: title.id,
        title: title.title,
        authors: title.authors || [],
        publisher: title.publisher,
        isbn: title.isbn,
        category: title.category,
        year: title.year,
        summary: title.summary,
        cover: title.cover,
        digitalUrl: title.digitalUrl || null,
        status: status
      };
    });

    return result(true, "Tìm sách thành công.", {
      items: items,
      page: currentPage,
      pageSize: pageSize,
      total: total,
      totalPages: totalPages
    });
  }

  function getTitleDetail(titleId) {
    var db = Store.load();
    var title = db.titles.find(function (item) { return item.id === titleId; });
    if (!title) return result(false, "Không tìm thấy đầu sách.", null);

    var copies = db.copies
      .filter(function (copy) { return copy.titleId === title.id; })
      .map(function (copy) {
        return { barcode: copy.barcode, status: copy.status, shelf: copy.shelf };
      });

    var status;
    if (title.digitalUrl && copies.length === 0) {
      status = "Tài liệu số";
    } else if (copies.some(function (copy) { return copy.status === CONST.COPY_STATUS.AVAILABLE; })) {
      status = "Còn sách";
    } else {
      status = "Không còn bản sách";
    }

    return result(true, "Lấy chi tiết sách thành công.", {
      id: title.id,
      title: title.title,
      authors: title.authors || [],
      publisher: title.publisher,
      year: title.year,
      isbn: title.isbn,
      category: title.category,
      summary: title.summary,
      cover: title.cover,
      copies: copies,
      status: status,
      digitalUrl: title.digitalUrl || null
    });
  }

  function registerAccount(form) {
    var data = form || {};
    var name = String(data.name == null ? "" : data.name).trim();
    var email = String(data.email == null ? "" : data.email).trim().toLowerCase();
    var password = String(data.password == null ? "" : data.password);
    var confirm = String(data.confirm == null ? data.confirmPassword == null ? "" : data.confirmPassword : data.confirm);
    var studentCode = String(data.studentCode == null ? data.readerCode == null ? "" : data.readerCode : data.studentCode).trim();
    var errors = { name: "", email: "", password: "", confirm: "" };

    if (!name) errors.name = "Vui lòng nhập họ tên.";

    var db = Store.load();
    var allowedDomains = db.settings.allowedEmailDomains || [];
    var emailDomain = email.indexOf("@") === -1 ? "" : email.split("@")[1];
    if (!email) {
      errors.email = "Vui lòng nhập email.";
    } else if (allowedDomains.indexOf(emailDomain) === -1) {
      errors.email = "Email phải thuộc tên miền của trường.";
    } else if (db.users.some(function (user) { return String(user.email).trim().toLowerCase() === email; })) {
      errors.email = "Email này đã được sử dụng.";
    }

    if (!password) {
      errors.password = "Vui lòng nhập mật khẩu.";
    } else if (password.length < 8) {
      errors.password = "Mật khẩu phải có ít nhất 8 ký tự.";
    } else if (!/[A-Za-zÀ-ỹ]/.test(password) || !/[0-9]/.test(password)) {
      errors.password = "Mật khẩu phải gồm chữ và số.";
    }

    if (!confirm) {
      errors.confirm = "Vui lòng xác nhận mật khẩu.";
    } else if (password !== confirm) {
      errors.confirm = "Mật khẩu xác nhận không khớp.";
    }

    if (errors.name || errors.email || errors.password || errors.confirm) {
      return result(false, "Vui lòng kiểm tra lại thông tin đăng ký.", { errors: errors });
    }

    var code = String(Math.floor(100000 + Math.random() * 900000));
    var now = new Date();
    var expiresAt = new Date(now.getTime() + db.settings.codeValidMinutes * 60000).toISOString();
    var user = {
      id: Store.nextId(db.users, "DG", 5),
      name: name,
      email: email,
      phone: "",
      password: password,
      role: CONST.ROLE.READER,
      status: CONST.USER_STATUS.PENDING,
      createdAt: now.toISOString(),
      failedLogins: 0,
      lockedUntil: null,
      borrowLocked: false,
      studentCode: studentCode
    };
    db.users.push(user);

    if (!Array.isArray(db.activationCodes)) db.activationCodes = [];
    db.activationCodes = db.activationCodes.filter(function (item) { return item.email.toLowerCase() !== email; });
    db.activationCodes.push({
      email: email,
      code: code,
      expiresAt: expiresAt,
      sendCount: 1,
      resendCount: 0,
      sentAt: now.toISOString()
    });

    Store.save(db);
    return result(true, "Tài khoản đã được tạo ở trạng thái Chờ kích hoạt.", {
      userId: user.id,
      demoCode: code,
      expiresAt: expiresAt
    });
  }

  function getActivationRecord(db, email) {
    var normalizedEmail = String(email == null ? "" : email).trim().toLowerCase();
    if (!Array.isArray(db.activationCodes)) db.activationCodes = [];
    var record = db.activationCodes.find(function (item) {
      return String(item.email).trim().toLowerCase() === normalizedEmail;
    });

    if (record) return { normalizedEmail: normalizedEmail, record: record };

    var user = db.users.find(function (item) {
      return String(item.email).trim().toLowerCase() === normalizedEmail;
    });
    if (user && user.status === CONST.USER_STATUS.PENDING && user.activationCode) {
      record = {
        email: normalizedEmail,
        code: String(user.activationCode),
        expiresAt: new Date(Date.now() + db.settings.codeValidMinutes * 60000).toISOString(),
        sendCount: 1,
        resendCount: 0,
        sentAt: new Date().toISOString()
      };
      db.activationCodes.push(record);
    }
    return { normalizedEmail: normalizedEmail, record: record || null };
  }

  function activateAccount(email, code) {
    var db = Store.load();
    var found = getActivationRecord(db, email);
    if (!found.record) return result(false, "Không tìm thấy mã kích hoạt.", null);

    var user = db.users.find(function (item) {
      return String(item.email).trim().toLowerCase() === found.normalizedEmail;
    });
    if (!user) return result(false, "Không tìm thấy tài khoản.", null);
    if (user.status === CONST.USER_STATUS.ACTIVE) {
      return result(false, "Tài khoản đã được kích hoạt.", null);
    }

    var now = new Date();
    if (new Date(found.record.expiresAt).getTime() <= now.getTime()) {
      return result(false, "Mã kích hoạt đã hết hạn.", null);
    }
    if (String(code).trim() !== String(found.record.code)) {
      return result(false, "Mã kích hoạt không đúng.", null);
    }

    user.status = CONST.USER_STATUS.ACTIVE;
    if (Object.prototype.hasOwnProperty.call(user, "activationCode")) delete user.activationCode;
    db.activationCodes = db.activationCodes.filter(function (item) {
      return String(item.email).trim().toLowerCase() !== found.normalizedEmail;
    });
    Store.save(db);
    return result(true, "Tài khoản đã được kích hoạt.", { userId: user.id, status: user.status });
  }

  function resendCode(email) {
    var db = Store.load();
    var found = getActivationRecord(db, email);
    if (!found.record) return result(false, "Không tìm thấy tài khoản chờ kích hoạt.", null);

    var user = db.users.find(function (item) {
      return String(item.email).trim().toLowerCase() === found.normalizedEmail;
    });
    if (!user || user.status !== CONST.USER_STATUS.PENDING) {
      return result(false, "Tài khoản không ở trạng thái chờ kích hoạt.", null);
    }

    if (Number(found.record.sendCount || 0) >= 3) {
      return result(false, "Đã gửi lại mã tối đa 3 lần trong thời hạn kích hoạt.", null);
    }

    var now = new Date();
    var code = String(Math.floor(100000 + Math.random() * 900000));
    var expiresAt = new Date(now.getTime() + db.settings.codeValidMinutes * 60000).toISOString();
    found.record.code = code;
    found.record.expiresAt = expiresAt;
    found.record.sendCount = Number(found.record.sendCount || 0) + 1;
    found.record.resendCount = Number(found.record.resendCount || 0) + 1;
    found.record.sentAt = now.toISOString();
    user.activationCode = code;

    Store.save(db);
    return result(true, "Đã gửi lại mã kích hoạt mô phỏng.", {
      demoCode: code,
      expiresAt: expiresAt,
      resendCount: found.record.resendCount
    });
  }

  window.LibraryServices = {
    searchBooks: searchBooks,
    getTitleDetail: getTitleDetail,
    registerAccount: registerAccount,
    activateAccount: activateAccount,
    resendCode: resendCode
  };
})();
