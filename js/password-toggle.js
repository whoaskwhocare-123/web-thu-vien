(function () {
  "use strict";

  Array.prototype.forEach.call(document.querySelectorAll(".auth-toggle[aria-controls]"), function (button) {
    var input = document.getElementById(button.getAttribute("aria-controls"));
    var openEye = button.querySelector("[data-eye-open]");
    var closedEye = button.querySelector("[data-eye-closed]");
    if (!input || !openEye || !closedEye) return;

    button.addEventListener("click", function () {
      var showPassword = input.type === "password";
      input.type = showPassword ? "text" : "password";
      button.setAttribute("aria-pressed", showPassword ? "true" : "false");
      button.setAttribute("aria-label", showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu");
      openEye.hidden = showPassword;
      closedEye.hidden = !showPassword;
    });
  });
})();
