/* Trang đăng nhập (dang-nhap.html). Chỉ xử lý giao diện, mọi nghiệp vụ nằm trong Auth (js/store.js). */
(function () {
  "use strict";
  var form = document.getElementById("login-form");
  if (!form || !window.Auth) return;
  window.__authReady = true; // báo cho form biết script đã nạp đủ (xem thuộc tính onsubmit trong dang-nhap.html)

  var email = document.getElementById("login-email");
  var pass = document.getElementById("login-password");
  var alertBox = document.getElementById("login-alert");
  var forgot = document.getElementById("forgot-link");
  var loggedBox = document.getElementById("logged-in");
  var submitBtn = form.querySelector('button[type="submit"]');

  function showAlert(type, text) {
    alertBox.className = "auth-alert auth-alert--" + type;
    alertBox.textContent = text;
    alertBox.hidden = false;
  }
  function clearAlert() { alertBox.hidden = true; alertBox.textContent = ""; }
  function mark(el, on) {
    el.classList.toggle("is-invalid", on);
    el.setAttribute("aria-invalid", on ? "true" : "false");
  }

  // Nút Hiện/Ẩn mật khẩu
  Array.prototype.forEach.call(document.querySelectorAll(".auth-toggle[aria-controls]"), function (btn) {
    btn.addEventListener("click", function () {
      var input = document.getElementById(btn.getAttribute("aria-controls"));
      var show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.textContent = show ? "Ẩn" : "Hiện";
      btn.setAttribute("aria-pressed", show ? "true" : "false");
    });
  });

  // Đã đăng nhập sẵn
  var current = Auth.current();
  if (current && loggedBox) {
    loggedBox.querySelector("[data-logged-name]").textContent = "Bạn đang đăng nhập với tài khoản " + current.name + ".";
    loggedBox.querySelector("[data-home]").setAttribute("href", Auth.homeFor(current.role));
    loggedBox.querySelector("[data-logout]").addEventListener("click", function () {
      Auth.logout();
      window.location.reload();
    });
    loggedBox.hidden = false;
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    clearAlert();
    mark(email, false);
    mark(pass, false);
    forgot.classList.remove("is-highlight");

    var res = Auth.login(email.value, pass.value);
    if (!res.ok) {
      showAlert("error", res.msg);
      if (!email.value.trim() || !pass.value) {
        mark(email, !email.value.trim());
        mark(pass, !pass.value);
        (!email.value.trim() ? email : pass).focus();
      } else {
        if (/không đúng/.test(res.msg)) {
          mark(email, true);
          mark(pass, true);
          forgot.classList.add("is-highlight");
        }
        pass.value = "";
        pass.focus();
      }
      return;
    }

    // Tài khoản đang dùng mật khẩu tạm: phải đặt mật khẩu mới trước khi vào hệ thống
    if (res.mustChangePassword) {
      Auth.logout();
      pass.value = "";
      forgot.classList.add("is-highlight");
      showAlert("info", "Bạn đang dùng mật khẩu tạm nên cần đặt mật khẩu mới trước khi tiếp tục. Hãy chọn “Quên mật khẩu” để đặt mật khẩu mới.");
      return;
    }

    showAlert("success", "Đăng nhập thành công. Đang chuyển trang…");
    submitBtn.disabled = true;
    window.setTimeout(function () { window.location.href = res.home; }, 600);
  });
})();
