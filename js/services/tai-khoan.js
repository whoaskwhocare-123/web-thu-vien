/* Dịch vụ tài khoản: quên mật khẩu bằng mã xác thực.
   Bản mẫu chạy hoàn toàn trên trình duyệt: KHÔNG gửi email hoặc SMS thật.
   Mã xác thực lưu ở khóa localStorage riêng, không đổi cấu trúc dữ liệu mẫu (data.js).
   Cần nạp sau js/data.js và js/store.js. */
(function () {
  "use strict";
  var C = window.CONST;
  var CODES_KEY = "thuvien_codes_v1";
  var THROTTLE_KEY = "thuvien_throttle_v1";
  var HOUR = 3600 * 1000;

  // Giá trị mặc định theo báo cáo; đọc từ db.settings nếu sau này có.
  var DEFAULTS = { codeValidMinutes: 10, resendIntervalSeconds: 60, resendMaxPerHour: 5 };
  // Số lần nhập sai mã tối đa: báo cáo chưa quy định, tạm đặt 5 (cần nhóm xác nhận).
  var MAX_ATTEMPTS = 5;

  function setting(db, name) {
    var v = db && db.settings ? db.settings[name] : null;
    return typeof v === "number" ? v : DEFAULTS[name];
  }
  function read(key) {
    try { return JSON.parse(localStorage.getItem(key) || "[]"); } catch (e) { return []; }
  }
  function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { console.error("Không lưu được dữ liệu", e); }
  }
  function isEmail(s) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s || "").trim()); }
  function normPhone(s) { return String(s || "").replace(/\D/g, "").replace(/^84/, "0"); }
  function isPhone(s) {
    var raw = String(s || "").trim();
    var d = normPhone(raw);
    return /^[0-9+\s().-]+$/.test(raw) && d.length >= 9 && d.length <= 11;
  }
  function findUser(db, ident) {
    var raw = String(ident || "").trim();
    if (isEmail(raw)) {
      var email = raw.toLowerCase();
      return db.users.find(function (u) { return u.email.toLowerCase() === email; }) || null;
    }
    var phone = normPhone(raw);
    return db.users.find(function (u) { return u.phone && normPhone(u.phone) === phone; }) || null;
  }
  function allowedFor(user, purpose) {
    if (!user) return false;
    if (purpose === "activate") return user.status === C.USER_STATUS.PENDING;
    return user.status === C.USER_STATUS.ACTIVE; // đặt lại mật khẩu: tài khoản đã khóa hoặc đã xóa xử lý như không tồn tại
  }
  function randomCode() {
    var n;
    if (window.crypto && window.crypto.getRandomValues) {
      var a = new Uint32Array(1);
      window.crypto.getRandomValues(a);
      n = a[0] % 1000000;
    } else {
      n = Math.floor(Math.random() * 1000000);
    }
    return String(n).padStart(6, "0");
  }
  function newId() { return "V" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

  function validPassword(pw) {
    return typeof pw === "string" && pw.length >= 8 && /[A-Za-z]/.test(pw) && /\d/.test(pw);
  }

  var TaiKhoan = {
    validPassword: validPassword,

    register: function (name, email, password, confirm) {
      name = String(name || "").trim();
      email = String(email || "").trim().toLowerCase();
      if (!name) return { ok: false, field: "name", msg: "Vui lòng nhập họ và tên." };
      if (!isEmail(email)) return { ok: false, field: "email", msg: "Email chưa đúng định dạng." };

      var db = Store.load();
      var domain = email.slice(email.lastIndexOf("@") + 1);
      var allowedDomains = db.settings && db.settings.allowedEmailDomains;
      if (!Array.isArray(allowedDomains) || !allowedDomains.some(function (item) {
        return String(item).toLowerCase() === domain;
      })) {
        return { ok: false, field: "email", msg: "Vui lòng sử dụng email thuộc tên miền của trường." };
      }
      if (db.users.some(function (user) { return user.email.toLowerCase() === email; })) {
        return { ok: false, field: "email", msg: "Email này đã được đăng ký." };
      }
      if (!validPassword(password)) {
        return { ok: false, field: "password", msg: "Mật khẩu phải có ít nhất 8 ký tự, gồm cả chữ và số." };
      }
      if (password !== confirm) {
        return { ok: false, field: "confirm", msg: "Xác nhận mật khẩu không khớp." };
      }

      var user = {
        id: Store.nextId(db.users, "DG", 5),
        name: name,
        email: email,
        password: password,
        role: C.ROLE.READER,
        status: C.USER_STATUS.PENDING,
        createdAt: new Date().toISOString(),
        failedLogins: 0,
        lockedUntil: null,
        borrowLocked: false
      };
      db.users.push(user);
      Store.save(db);

      var code = TaiKhoan.requestCode(email, "activate");
      if (!code.ok) {
        db.users = db.users.filter(function (item) { return item.id !== user.id; });
        Store.save(db);
        return code;
      }
      return {
        ok: true,
        msg: "Đã tạo tài khoản. Vui lòng nhập mã xác thực để kích hoạt.",
        data: { email: email, demo: code.demo, wait: code.wait }
      };
    },

    activate: function (identifier, code) {
      var verified = TaiKhoan.verifyCode(identifier, code, "activate");
      if (!verified.ok) return verified;

      var db = Store.load();
      var user = findUser(db, identifier);
      if (!user || user.status !== C.USER_STATUS.PENDING) {
        return { ok: false, msg: "Tài khoản không còn ở trạng thái chờ kích hoạt." };
      }

      user.status = C.USER_STATUS.ACTIVE;
      db.logs = db.logs || [];
      db.logs.push({
        id: Store.nextId(db.logs, "LG", 5),
        at: new Date().toISOString(),
        userId: user.id,
        action: "Kích hoạt tài khoản",
        detail: "Kích hoạt bằng mã xác thực"
      });
      Store.save(db);
      write(CODES_KEY, read(CODES_KEY).filter(function (item) { return item.id !== verified.ticket; }));
      return { ok: true, msg: "Tài khoản đã được kích hoạt. Bạn có thể đăng nhập." };
    },

    /* Yêu cầu mã xác thực. Luôn trả thông báo chung để không lộ tài khoản có tồn tại hay không.
       Riêng chế độ mô phỏng: nếu tài khoản hợp lệ thì trả thêm result.demo.code để hiển thị trên màn hình. */
    requestCode: function (identifier, purpose) {
      purpose = purpose || "reset_password";
      var ident = String(identifier || "").trim();
      if (!ident) return { ok: false, msg: "Vui lòng nhập email hoặc số điện thoại." };
      if (!isEmail(ident) && !isPhone(ident)) return { ok: false, msg: "Email hoặc số điện thoại chưa đúng định dạng." };

      var db = Store.load();
      var interval = setting(db, "resendIntervalSeconds");
      var maxPerHour = setting(db, "resendMaxPerHour");
      var now = Date.now();
      var key = purpose + "|" + (isEmail(ident) ? ident.toLowerCase() : normPhone(ident));

      // Giới hạn gửi lại tính theo định danh nhập vào, không phụ thuộc tài khoản có tồn tại.
      var th = read(THROTTLE_KEY).filter(function (t) { return now - t.at < HOUR; });
      var mine = th.filter(function (t) { return t.key === key; });
      var last = mine.reduce(function (m, t) { return Math.max(m, t.at); }, 0);
      if (last && now - last < interval * 1000) {
        var wait = Math.ceil((interval * 1000 - (now - last)) / 1000);
        return { ok: false, wait: wait, msg: "Vui lòng đợi " + wait + " giây rồi gửi lại mã." };
      }
      if (mine.length >= maxPerHour) {
        return { ok: false, msg: "Bạn đã yêu cầu mã quá nhiều lần. Vui lòng thử lại sau 1 giờ." };
      }
      th.push({ key: key, at: now });
      write(THROTTLE_KEY, th);

      var result = { ok: true, wait: interval, msg: "Nếu thông tin tồn tại, mã xác thực đã được gửi." };
      var user = findUser(db, ident);
      if (allowedFor(user, purpose)) {
        var minutes = setting(db, "codeValidMinutes");
        var code = randomCode();
        var codes = read(CODES_KEY).filter(function (c) { return !(c.userId === user.id && c.purpose === purpose); });
        codes.push({
          id: newId(), userId: user.id, purpose: purpose,
          channel: isEmail(ident) ? "email" : "sms",
          code: code, // bản mẫu lưu mã gốc để demo; bản thật chỉ lưu mã đã băm
          createdAt: now, expiresAt: now + minutes * 60000,
          verifiedAt: null, usedAt: null, attempts: 0
        });
        write(CODES_KEY, codes);
        result.demo = { code: code, minutes: minutes, channel: isEmail(ident) ? "email" : "SMS" };
      }
      return result;
    },

    /* Kiểm tra mã người dùng nhập. Thành công trả { ok: true, ticket }. */
    verifyCode: function (identifier, code, purpose) {
      purpose = purpose || "reset_password";
      var input = String(code || "").trim();
      var generic = { ok: false, msg: "Mã xác thực không đúng hoặc đã hết hạn." };
      if (!/^\d{6}$/.test(input)) return { ok: false, msg: "Vui lòng nhập mã gồm 6 chữ số." };

      var db = Store.load();
      var user = findUser(db, identifier);
      if (!allowedFor(user, purpose)) return generic;

      var codes = read(CODES_KEY);
      var rec = codes.find(function (c) { return c.userId === user.id && c.purpose === purpose && !c.usedAt; });
      if (!rec || Date.now() > rec.expiresAt) return generic;
      if (rec.attempts >= MAX_ATTEMPTS) {
        return { ok: false, msg: "Bạn đã nhập sai quá nhiều lần. Vui lòng gửi lại mã mới." };
      }
      if (rec.code !== input) {
        rec.attempts += 1;
        write(CODES_KEY, codes);
        return generic;
      }
      rec.verifiedAt = Date.now();
      write(CODES_KEY, codes);
      return { ok: true, ticket: rec.id };
    },

    /* Đặt mật khẩu mới sau khi mã đã được xác thực. */
    resetPassword: function (ticket, newPassword, confirm) {
      var fail = { ok: false, msg: "Phiên xác thực không hợp lệ hoặc đã hết hạn. Vui lòng thực hiện lại từ đầu." };
      var codes = read(CODES_KEY);
      var rec = codes.find(function (c) { return c.id === ticket; });
      if (!rec || !rec.verifiedAt || rec.usedAt || Date.now() > rec.expiresAt) return fail;
      if (!validPassword(newPassword)) {
        return { ok: false, field: "password", msg: "Mật khẩu phải có ít nhất 8 ký tự, gồm cả chữ và số." };
      }
      if (newPassword !== confirm) return { ok: false, field: "confirm", msg: "Xác nhận mật khẩu không khớp." };

      var db = Store.load();
      var user = db.users.find(function (u) { return u.id === rec.userId; });
      if (!allowedFor(user, rec.purpose)) return fail;

      user.password = newPassword;     // bản mẫu: mật khẩu giả, lưu chữ thường
      user.failedLogins = 0;
      user.lockedUntil = null;         // đặt lại thành công thì xóa trạng thái khóa tạm
      user.mustChangePassword = false;
      db.logs = db.logs || [];
      db.logs.push({
        id: Store.nextId(db.logs, "LG", 5), at: new Date().toISOString(),
        userId: user.id, action: "Đặt lại mật khẩu", detail: "Bằng mã xác thực (mô phỏng)"
      });
      Store.save(db);

      write(CODES_KEY, codes.filter(function (c) { return c.id !== rec.id; })); // mã chỉ dùng một lần
      return { ok: true, msg: "Đã đặt lại mật khẩu. Bạn có thể đăng nhập bằng mật khẩu mới." };
    }
  };

  window.TaiKhoan = TaiKhoan;
})();
