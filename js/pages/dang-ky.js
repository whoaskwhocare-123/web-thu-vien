(function () {
  "use strict";

  var card = document.querySelector("[data-auth-card]");
  var registerForm = document.getElementById("register-form");
  if (!card || !registerForm || !window.TaiKhoan) return;
  window.__registerReady = true;

  var panels = document.querySelectorAll("[data-auth-panel]");
  var promoViews = document.querySelectorAll("[data-promo-view]");
  var nameInput = document.getElementById("register-name");
  var emailInput = document.getElementById("register-email");
  var passwordInput = document.getElementById("register-password");
  var confirmInput = document.getElementById("register-confirm");
  var codeInput = document.getElementById("register-code");
  var details = registerForm.querySelector("[data-register-details]");
  var activation = registerForm.querySelector("[data-register-activation]");
  var success = registerForm.querySelector("[data-register-success]");
  var activationEmail = registerForm.querySelector("[data-activation-email]");
  var demoBox = registerForm.querySelector("[data-activation-demo]");
  var demoCode = registerForm.querySelector("[data-activation-code]");
  var alertBox = document.getElementById("register-alert");
  var resendButton = registerForm.querySelector("[data-resend-code]");
  var backButton = registerForm.querySelector("[data-register-back]");
  var pendingEmail = "";
  var countdownTimer = null;

  function setMode(mode, moveFocus) {
    var registering = mode === "register";
    var focused = document.activeElement;
    if (moveFocus && focused && card.contains(focused)) focused.blur();

    card.classList.toggle("is-register", registering);
    Array.prototype.forEach.call(panels, function (panel) {
      var active = panel.getAttribute("data-auth-panel") === mode;
      panel.setAttribute("aria-hidden", active ? "false" : "true");
      if (active) panel.removeAttribute("inert");
      else panel.setAttribute("inert", "");
    });
    Array.prototype.forEach.call(promoViews, function (view) {
      var active = view.getAttribute("data-promo-view") === mode;
      view.hidden = !active;
      view.setAttribute("aria-hidden", active ? "false" : "true");
      view.classList.toggle("is-entering", active);
      if (active) {
        window.setTimeout(function () { view.classList.remove("is-entering"); }, 650);
      }
    });
    if (moveFocus) {
      window.requestAnimationFrame(function () {
        (registering ? nameInput : emailInput).focus();
      });
    }
  }

  Array.prototype.forEach.call(document.querySelectorAll("[data-auth-mode]"), function (button) {
    button.addEventListener("click", function () {
      setMode(button.getAttribute("data-auth-mode"), true);
    });
  });

  function setError(input, message) {
    var error = document.getElementById(input.id + "-error");
    if (error) error.textContent = message || "";
    input.classList.toggle("is-invalid", !!message);
    input.setAttribute("aria-invalid", message ? "true" : "false");
  }

  function clearFieldErrors() {
    [nameInput, emailInput, passwordInput, confirmInput, codeInput].forEach(function (input) {
      if (input) setError(input, "");
    });
  }

  function showAlert(type, message) {
    alertBox.className = "auth-alert auth-alert--" + type;
    alertBox.textContent = message;
    alertBox.hidden = false;
  }

  function clearAlert() {
    alertBox.hidden = true;
    alertBox.textContent = "";
  }

  function showDemo(demo) {
    demoBox.hidden = !demo;
    demoCode.textContent = demo ? demo.code : "";
  }

  function startCountdown(seconds) {
    window.clearInterval(countdownTimer);
    var remaining = seconds;
    function update() {
      resendButton.disabled = remaining > 0;
      resendButton.textContent = remaining > 0 ? "Gửi lại mã (" + remaining + " giây)" : "Gửi lại mã";
    }
    update();
    countdownTimer = window.setInterval(function () {
      remaining -= 1;
      update();
      if (remaining <= 0) window.clearInterval(countdownTimer);
    }, 1000);
  }

  registerForm.addEventListener("submit", function (event) {
    event.preventDefault();
    clearAlert();

    if (!activation.hidden) {
      setError(codeInput, "");
      var activationResult = TaiKhoan.activate(pendingEmail, codeInput.value);
      if (!activationResult.ok) {
        setError(codeInput, activationResult.msg);
        codeInput.focus();
        return;
      }
      window.clearInterval(countdownTimer);
      activation.hidden = true;
      success.hidden = false;
      return;
    }

    if (success.hidden === false) return;
    clearFieldErrors();
    var result = TaiKhoan.register(nameInput.value, emailInput.value, passwordInput.value, confirmInput.value);
    if (!result.ok) {
      var invalidInput = {
        name: nameInput,
        email: emailInput,
        password: passwordInput,
        confirm: confirmInput
      }[result.field];
      if (invalidInput) {
        setError(invalidInput, result.msg);
        invalidInput.focus();
      } else {
        showAlert("error", result.msg);
      }
      return;
    }

    pendingEmail = result.data.email;
    activationEmail.textContent = pendingEmail;
    showDemo(result.data.demo);
    details.hidden = true;
    activation.hidden = false;
    codeInput.value = "";
    startCountdown(result.data.wait);
    codeInput.focus();
  });

  resendButton.addEventListener("click", function () {
    clearAlert();
    setError(codeInput, "");
    var result = TaiKhoan.requestCode(pendingEmail, "activate");
    if (!result.ok) {
      showAlert("error", result.msg);
      if (result.wait) startCountdown(result.wait);
      return;
    }
    showDemo(result.demo);
    startCountdown(result.wait);
    showAlert("success", "Đã tạo mã kích hoạt mới.");
  });

  backButton.addEventListener("click", function () {
    clearAlert();
    setError(codeInput, "");
    activation.hidden = true;
    details.hidden = false;
    codeInput.value = "";
    nameInput.focus();
  });

  var search = new URLSearchParams(window.location.search);
  setMode(search.get("mode") === "register" ? "register" : "login", false);
})();
