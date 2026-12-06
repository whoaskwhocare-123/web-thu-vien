/* Xác thực tập trung bằng Supabase Auth và Edge Function OTP. */
(function () {
  "use strict";

  function result(ok, msg, data, field) {
    var value = { ok: !!ok, msg: msg || "", data: data == null ? null : data };
    if (field) value.field = field;
    return value;
  }
  function text(value) { return String(value == null ? "" : value).trim(); }
  function isEmail(value) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value); }
  function normalizePhone(value) { return String(value || "").replace(/\D/g, "").replace(/^84/, "0"); }
  function isPhone(value) {
    var normalized = normalizePhone(value);
    return /^[0-9+\s().-]+$/.test(String(value || "").trim()) && normalized.length >= 9 && normalized.length <= 11;
  }
  function validPassword(password) {
    return typeof password === "string" && password.length >= 8 && /[A-Za-zÀ-ỹ]/.test(password) && /\d/.test(password);
  }
  function isInvalidEmailError(error) {
    return /email address .+ is invalid|invalid email/i.test(String(error && error.message || ""));
  }
  function authMessage(error) {
    var message = String(error && error.message || "");
    var lower = message.toLowerCase();
    if (isInvalidEmailError(error)) {
      return "Supabase không chấp nhận địa chỉ email này. Vui lòng kiểm tra lại email và thử lại.";
    }
    if (lower.indexOf("user already registered") !== -1 ||
        lower.indexOf("already been registered") !== -1 ||
        lower.indexOf("user_already_exists") !== -1) return "Email này đã được đăng ký.";
    if (lower.indexOf("chưa cấu hình supabase") !== -1) return message;
    if (lower.indexOf("fetch") !== -1 || lower.indexOf("network") !== -1) {
      return "Không kết nối được Supabase. Vui lòng kiểm tra mạng và cấu hình project.";
    }
    return "Supabase không thể xử lý yêu cầu. Vui lòng thử lại.";
  }

  var TaiKhoan = {
    validPassword: validPassword,

    register: async function (name, email, password, confirm, studentCode) {
      name = text(name);
      email = text(email).toLowerCase();
      password = String(password == null ? "" : password);
      confirm = String(confirm == null ? "" : confirm);
      if (!name) return result(false, "Vui lòng nhập họ và tên.", null, "name");
      if (name.length > 100) return result(false, "Họ và tên tối đa 100 ký tự.", null, "name");
      if (!isEmail(email)) return result(false, "Email chưa đúng định dạng.", null, "email");

      var config = window.SUPABASE_CONFIG || {};
      var domains = config.allowedEmailDomains || [];
      var domain = email.slice(email.lastIndexOf("@") + 1);
      if (!domains.some(function (allowed) { return String(allowed).toLowerCase() === domain; })) {
        return result(false, "Vui lòng sử dụng email thuộc tên miền của trường.", null, "email");
      }
      if (!validPassword(password)) {
        return result(false, "Mật khẩu phải có ít nhất 8 ký tự, gồm cả chữ và số.", null, "password");
      }
      if (password !== confirm) return result(false, "Xác nhận mật khẩu không khớp.", null, "confirm");

      try {
        var response = await window.Supabase.signUp(email, password, {
          full_name: name,
          student_code: text(studentCode)
        });
        if (response && response.user && Array.isArray(response.user.identities) &&
            response.user.identities.length === 0) {
          return result(false, "Email này đã được đăng ký.", null, "email");
        }
        var confirmed = !!(response && response.access_token);
        if (confirmed) {
          var profile = await window.Supabase.getCurrentProfile();
          if (profile) window.Auth.updateCurrent(profile);
        }
        return result(true,
          confirmed ? "Tài khoản đã được tạo và kích hoạt." : "Đã tạo tài khoản. Vui lòng nhập mã xác thực gửi đến email.",
          { email: email, needsConfirmation: !confirmed });
      } catch (error) {
        console.error("Lỗi Supabase khi đăng ký:", error);
        var lowerError = String(error && error.message || "").toLowerCase();
        var emailError = isInvalidEmailError(error) ||
          /already registered|already been registered|user_already_exists/.test(lowerError);
        return result(false, authMessage(error), null, emailError ? "email" : "");
      }
    },

    activate: async function (email, code) {
      email = text(email).toLowerCase();
      code = text(code);
      if (!/^\d{6}$/.test(code)) return result(false, "Vui lòng nhập mã gồm 6 chữ số.");
      try {
        await window.Supabase.verifySignupCode(email, code);
        var profile = await window.Supabase.getCurrentProfile();
        if (!profile || profile.status !== window.CONST.USER_STATUS.ACTIVE) {
          return result(false, "Email chưa được xác nhận. Vui lòng thử lại sau.");
        }
        window.Auth.updateCurrent(profile);
        return result(true, "Tài khoản đã được kích hoạt. Bạn có thể đăng nhập.");
      } catch (error) {
        return result(false, authMessage(error));
      }
    },

    requestCode: async function (identifier, purpose) {
      var value = text(identifier);
      purpose = purpose || "reset_password";
      if (!value) return result(false, "Vui lòng nhập email hoặc số điện thoại.");
      if (!isEmail(value) && !isPhone(value)) return result(false, "Email hoặc số điện thoại chưa đúng định dạng.");
      try {
        if (purpose === "activate") {
          if (!isEmail(value)) return result(false, "Vui lòng nhập email đã đăng ký.");
          await window.Supabase.resendSignupCode(value.toLowerCase());
          return result(true, "Nếu tài khoản đang chờ xác nhận, email mã xác thực đã được gửi.", { wait: 60 });
        }
        var response = await window.Supabase.requestPasswordOtp(value);
        return result(true, response.msg || "Nếu thông tin tồn tại, mã xác thực đã được gửi.", {
          demo: response.demo || null,
          wait: Number(response.wait_seconds) || 60
        });
      } catch (error) {
        return result(false, authMessage(error));
      }
    },

    verifyCode: async function (identifier, code) {
      code = text(code);
      if (!/^\d{6}$/.test(code)) return result(false, "Vui lòng nhập mã gồm 6 chữ số.");
      try {
        var response = await window.Supabase.verifyPasswordOtp(identifier, code);
        return result(true, response.msg || "Mã xác thực hợp lệ.", { ticket: response.ticket });
      } catch (error) {
        return result(false, authMessage(error));
      }
    },

    resetPassword: async function (ticket, newPassword, confirm) {
      if (!validPassword(newPassword)) {
        return result(false, "Mật khẩu phải có ít nhất 8 ký tự, gồm cả chữ và số.", null, "password");
      }
      if (newPassword !== confirm) return result(false, "Xác nhận mật khẩu không khớp.", null, "confirm");
      if (!ticket) return result(false, "Phiên xác thực không hợp lệ hoặc đã hết hạn. Vui lòng thực hiện lại từ đầu.");
      try {
        var response = await window.Supabase.resetPasswordWithTicket(ticket, newPassword);
        return result(true, response.msg || "Đã đặt lại mật khẩu. Bạn có thể đăng nhập bằng mật khẩu mới.");
      } catch (error) {
        return result(false, authMessage(error));
      }
    }
  };

  window.TaiKhoan = TaiKhoan;
})();
