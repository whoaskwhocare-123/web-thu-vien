/* Dịch vụ hồ sơ bạn đọc và đăng ký thẻ thư viện (quy tắc nghiệp vụ: docs/quy-tac.md, mục 1 và mục 9).
   Bản mẫu chạy trên trình duyệt: chỉ đọc, ghi dữ liệu qua Store và Auth.
   Mỗi hàm trả về { ok, msg, data }. Khi báo lỗi theo ô nhập, data.errors là { tenO: "thông báo" }.
   Cần nạp sau js/data.js và js/store.js. */
(function () {
  "use strict";

  var C = window.CONST;
  var Store = window.Store;
  var Auth = window.Auth;

  var READER_TYPES = ["Sinh viên", "Giảng viên"];
  var GENDERS = ["Nam", "Nữ", "Khác"];
  var DAY = 24 * 3600 * 1000;

  function result(ok, msg, data) {
    return { ok: !!ok, msg: msg || "", data: data == null ? null : data };
  }
  function fail(msg, errors) {
    return result(false, msg, errors ? { errors: errors } : null);
  }
  function text(v) { return String(v == null ? "" : v).trim(); }
  function digits(s) { return String(s || "").replace(/\D/g, "").replace(/^84/, "0"); }
  function isPhone(s) {
    var raw = text(s);
    var d = digits(raw);
    return /^[0-9+\s().-]+$/.test(raw) && d.length >= 9 && d.length <= 11;
  }
  function validPassword(pw) {
    return typeof pw === "string" && pw.length >= 8 && /[A-Za-zÀ-ỹ]/.test(pw) && /\d/.test(pw);
  }
  function hasErrors(errors) {
    return Object.keys(errors).some(function (k) { return !!errors[k]; });
  }
  function addLog(db, userId, action, detail) {
    db.logs = db.logs || [];
    db.logs.push({
      id: Store.nextId(db.logs, "LG", 5),
      at: new Date().toISOString(),
      userId: userId,
      action: action,
      detail: detail || ""
    });
  }
  function addNotice(db, userId, message) {
    db.notifications = db.notifications || [];
    db.notifications.push({
      id: Store.nextId(db.notifications, "TB", 3),
      userId: userId,
      message: message,
      createdAt: new Date().toISOString(),
      read: false
    });
  }

  // Thẻ mới nhất của một bạn đọc (hoặc null)
  function cardOf(db, userId) {
    var mine = (db.cards || []).filter(function (c) { return c.userId === userId; });
    return mine.length ? mine[mine.length - 1] : null;
  }

  // Quy tắc: thẻ "Chờ nhận thẻ" quá 7 ngày không nhận thì tự hủy (mục 9). Gọi mỗi lần đọc thẻ.
  function sweepPickup(db, userId) {
    var card = cardOf(db, userId);
    var days = (db.settings && db.settings.cardPickupDays) || 7;
    if (card && card.status === C.CARD_STATUS.PICKUP && card.approvedAt &&
        Date.now() > new Date(card.approvedAt).getTime() + days * DAY) {
      db.cards = db.cards.filter(function (c) { return c !== card; });
      addLog(db, userId, "Hủy yêu cầu thẻ", "Quá " + days + " ngày không nhận thẻ " + card.id);
      addNotice(db, userId, "Yêu cầu thẻ " + card.id + " đã bị hủy vì quá " + days + " ngày chưa nhận. Bạn có thể đăng ký lại.");
      Store.save(db);
      return true;
    }
    return false;
  }

  // Mô tả trạng thái thẻ cho giao diện
  function describeCard(card, settings) {
    if (!card) return null;
    var days = (settings && settings.cardPickupDays) || 7;
    var S = C.CARD_STATUS;
    var info = {
      id: card.id,
      status: card.status,
      requestedAt: card.requestedAt || null,
      issuedAt: card.issuedAt || null,
      expiresAt: card.expiresAt || null,
      approvedAt: card.approvedAt || null,
      pickupUntil: null,
      fee: card.fee,
      hasQr: card.status === S.PICKUP || card.status === S.ACTIVE || card.status === S.EXPIRED || card.status === S.LOCKED,
      meaning: ""
    };
    if (card.status === S.REVIEW) info.meaning = "Đã gửi yêu cầu, thủ thư chưa xử lý.";
    else if (card.status === S.PICKUP) {
      info.meaning = "Thủ thư đã duyệt. Hãy đến quầy nhận thẻ trong " + days + " ngày, mang giấy tờ tùy thân và nộp phí " + Store.fmtMoney(card.fee) + ".";
      if (card.approvedAt) info.pickupUntil = new Date(new Date(card.approvedAt).getTime() + days * DAY).toISOString();
    } else if (card.status === S.ACTIVE) info.meaning = "Thẻ đã được kích hoạt, bạn có thể mượn sách.";
    else if (card.status === S.EXPIRED) info.meaning = "Thẻ đã hết hạn. Vui lòng liên hệ thủ thư để cấp lại.";
    else if (card.status === S.LOCKED) info.meaning = "Thẻ đang bị khóa. Vui lòng liên hệ thủ thư.";
    return info;
  }

  function currentReader() {
    var u = Auth.current();
    if (!u || u.role !== C.ROLE.READER) return null;
    return u;
  }

  var HoSo = {
    READER_TYPES: READER_TYPES,
    GENDERS: GENDERS,
    validPassword: validPassword,

    /* Thông tin hồ sơ và thẻ của bạn đọc đang đăng nhập. */
    getProfile: function () {
      var u = currentReader();
      if (!u) return result(false, "Vui lòng đăng nhập bằng tài khoản bạn đọc.");
      var db = Store.load();
      sweepPickup(db, u.id);
      db = Store.load();
      var user = db.users.find(function (x) { return x.id === u.id; });
      return result(true, "", {
        user: {
          id: user.id, name: user.name, email: user.email, phone: user.phone || "",
          readerType: user.readerType || "", studentCode: user.studentCode || "",
          birthDate: user.birthDate || "", gender: user.gender || "", hometown: user.hometown || "",
          createdAt: user.createdAt
        },
        card: describeCard(cardOf(db, user.id), db.settings),
        settings: { cardFee: db.settings.cardFee, cardPickupDays: db.settings.cardPickupDays }
      });
    },

    /* Có được gửi yêu cầu thẻ mới không (mục 9: đã có thẻ hoặc đang có yêu cầu thì không). */
    getCardState: function () {
      var p = HoSo.getProfile();
      if (!p.ok) return p;
      var card = p.data.card;
      var S = C.CARD_STATUS;
      var reason = "";
      if (card) {
        if (card.status === S.REVIEW || card.status === S.PICKUP) reason = "Bạn đang có yêu cầu thẻ chưa hoàn tất, không thể đăng ký thêm.";
        else if (card.status === S.ACTIVE) reason = "Bạn đã có thẻ thư viện đang hoạt động.";
        else if (card.status === S.EXPIRED) reason = "Thẻ của bạn đã hết hạn. Vui lòng liên hệ thủ thư để cấp lại thẻ.";
        else reason = "Thẻ của bạn đang bị khóa. Vui lòng liên hệ thủ thư.";
      }
      return result(true, "", {
        canRegister: !card,
        reason: reason,
        card: card,
        user: p.data.user,
        settings: p.data.settings
      });
    },

    /* Gửi yêu cầu đăng ký thẻ. form: name, birthDate (yyyy-mm-dd), gender, hometown, phone,
       studentCode, readerType, photo (dataURL, không bắt buộc). */
    requestCard: function (form) {
      var u = currentReader();
      if (!u) return fail("Vui lòng đăng nhập bằng tài khoản bạn đọc.");
      var f = form || {};
      var errors = {};
      var name = text(f.name);
      var birthDate = text(f.birthDate);
      var gender = text(f.gender);
      var hometown = text(f.hometown);
      var phone = text(f.phone);
      var code = text(f.studentCode);
      var readerType = text(f.readerType);
      var photo = f.photo ? String(f.photo) : "";

      if (!name) errors.name = "Vui lòng nhập họ và tên.";
      else if (name.length > 100) errors.name = "Họ và tên tối đa 100 ký tự.";

      if (!birthDate) errors.birthDate = "Vui lòng chọn ngày sinh.";
      else {
        var b = new Date(birthDate + "T00:00:00");
        if (isNaN(b.getTime())) errors.birthDate = "Ngày sinh không hợp lệ.";
        else if (b.getTime() > Date.now()) errors.birthDate = "Ngày sinh không được ở tương lai.";
        else if (b.getFullYear() < 1920) errors.birthDate = "Ngày sinh không hợp lệ.";
      }

      if (GENDERS.indexOf(gender) === -1) errors.gender = "Vui lòng chọn giới tính.";

      if (!hometown) errors.hometown = "Vui lòng nhập quê quán.";
      else if (hometown.length > 100) errors.hometown = "Quê quán tối đa 100 ký tự.";

      if (!phone) errors.phone = "Vui lòng nhập số điện thoại.";
      else if (!isPhone(phone)) errors.phone = "Số điện thoại chưa đúng định dạng.";

      if (READER_TYPES.indexOf(readerType) === -1) errors.readerType = "Vui lòng chọn loại bạn đọc.";

      if (!code) errors.studentCode = "Vui lòng nhập mã sinh viên hoặc mã giảng viên.";
      else if (!/^[A-Za-z0-9._-]{3,30}$/.test(code)) errors.studentCode = "Mã gồm 3 đến 30 ký tự chữ, số, dấu chấm, gạch ngang hoặc gạch dưới.";

      if (photo && (photo.indexOf("data:image/") !== 0 || photo.length > 300000)) errors.photo = "Ảnh không hợp lệ hoặc quá lớn.";

      if (hasErrors(errors)) return fail("Vui lòng kiểm tra lại thông tin.", errors);

      var db = Store.load();
      sweepPickup(db, u.id);
      db = Store.load();
      var user = db.users.find(function (x) { return x.id === u.id; });

      // Mục 9: tài khoản phải ở trạng thái "Hoạt động"
      if (user.status !== C.USER_STATUS.ACTIVE) return fail("Tài khoản chưa ở trạng thái Hoạt động nên chưa đăng ký thẻ được.");

      // Mục 9: đã có thẻ hoặc yêu cầu đang xử lý thì không cho đăng ký thêm
      var state = describeCard(cardOf(db, user.id), db.settings);
      if (state) {
        var s = C.CARD_STATUS;
        var msg = state.status === s.REVIEW || state.status === s.PICKUP
          ? "Yêu cầu của bạn đang được xử lý, không thể gửi thêm."
          : state.status === s.ACTIVE ? "Bạn đã có thẻ thư viện."
          : "Bạn đã có thẻ thư viện. Vui lòng liên hệ thủ thư nếu cần cấp lại.";
        return fail(msg);
      }

      // Số điện thoại không trùng tài khoản khác (dùng để quên mật khẩu)
      var dup = db.users.some(function (x) { return x.id !== user.id && x.phone && digits(x.phone) === digits(phone); });
      if (dup) return fail("Vui lòng kiểm tra lại thông tin.", { phone: "Số điện thoại này đã được dùng cho tài khoản khác." });

      user.name = name;
      user.phone = phone;
      user.birthDate = birthDate;
      user.gender = gender;
      user.hometown = hometown;
      user.studentCode = code;
      user.readerType = readerType;

      var card = {
        id: Store.nextId(db.cards, "TH", 4),
        userId: user.id,
        status: C.CARD_STATUS.REVIEW,
        requestedAt: new Date().toISOString(),
        approvedAt: null,
        issuedAt: null,
        expiresAt: null,
        fee: db.settings.cardFee
      };
      if (photo) card.photo = photo;
      db.cards.push(card);
      addLog(db, user.id, "Đăng ký thẻ thư viện", "Gửi yêu cầu " + card.id);
      Store.save(db);

      return result(true, "Đã gửi yêu cầu. Thẻ đang ở trạng thái Chờ duyệt.", { card: describeCard(card, db.settings) });
    },

    /* Sửa họ tên và số điện thoại. Email không được sửa. */
    updateProfile: function (form) {
      var u = currentReader();
      if (!u) return fail("Vui lòng đăng nhập bằng tài khoản bạn đọc.");
      var f = form || {};
      var name = text(f.name);
      var phone = text(f.phone);
      var errors = {};

      if (!name) errors.name = "Vui lòng nhập họ và tên.";
      else if (name.length > 100) errors.name = "Họ và tên tối đa 100 ký tự.";
      if (phone && !isPhone(phone)) errors.phone = "Số điện thoại chưa đúng định dạng.";
      if (hasErrors(errors)) return fail("Vui lòng kiểm tra lại thông tin.", errors);

      var db = Store.load();
      var user = db.users.find(function (x) { return x.id === u.id; });
      if (phone && db.users.some(function (x) { return x.id !== user.id && x.phone && digits(x.phone) === digits(phone); })) {
        return fail("Vui lòng kiểm tra lại thông tin.", { phone: "Số điện thoại này đã được dùng cho tài khoản khác." });
      }
      user.name = name;
      user.phone = phone;
      addLog(db, user.id, "Cập nhật hồ sơ", "Sửa họ tên, số điện thoại");
      Store.save(db);
      return result(true, "Đã lưu thông tin cá nhân.", { name: name, phone: phone });
    },

    /* Đổi mật khẩu: nhập đúng mật khẩu hiện tại; mật khẩu mới từ 8 ký tự, có chữ và số; xác nhận khớp. */
    changePassword: function (form) {
      var u = currentReader();
      if (!u) return fail("Vui lòng đăng nhập bằng tài khoản bạn đọc.");
      var f = form || {};
      var current = String(f.current == null ? "" : f.current);
      var next = String(f.next == null ? "" : f.next);
      var confirm = String(f.confirm == null ? "" : f.confirm);
      var errors = {};
      var db = Store.load();
      var user = db.users.find(function (x) { return x.id === u.id; });

      if (!current) errors.current = "Vui lòng nhập mật khẩu hiện tại.";
      else if (current !== user.password) errors.current = "Mật khẩu hiện tại không đúng.";

      if (!next) errors.next = "Vui lòng nhập mật khẩu mới.";
      else if (next.length < 8) errors.next = "Mật khẩu mới phải có ít nhất 8 ký tự.";
      else if (!validPassword(next)) errors.next = "Mật khẩu mới phải gồm cả chữ và số.";

      if (!confirm) errors.confirm = "Vui lòng nhập lại mật khẩu mới.";
      else if (next !== confirm) errors.confirm = "Mật khẩu xác nhận không khớp.";

      if (hasErrors(errors)) return fail("Vui lòng kiểm tra lại thông tin.", errors);

      user.password = next;
      user.mustChangePassword = false;
      addLog(db, user.id, "Đổi mật khẩu", "Bạn đọc tự đổi mật khẩu");
      Store.save(db);
      return result(true, "Đã đổi mật khẩu.");
    }
  };

  window.HoSo = HoSo;
})();
