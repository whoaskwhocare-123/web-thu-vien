(function () {
  "use strict";

  function setShown(node, shown) {
    if (shown) node.removeAttribute("hidden");
    else node.setAttribute("hidden", "");
    node.style.display = shown ? "" : "none";
  }

  Array.prototype.forEach.call(document.querySelectorAll(".auth-toggle[aria-controls]"), function (button) {
    var input = document.getElementById(button.getAttribute("aria-controls"));
    var openEye = button.querySelector("[data-eye-open]");
    var closedEye = button.querySelector("[data-eye-closed]");
    if (!input || !openEye || !closedEye) return;

    setShown(openEye, true);
    setShown(closedEye, false);

    button.addEventListener("click", function () {
      var showPassword = input.type === "password";
      input.type = showPassword ? "text" : "password";
      button.setAttribute("aria-pressed", showPassword ? "true" : "false");
      button.setAttribute("aria-label", showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu");
      setShown(openEye, !showPassword);
      setShown(closedEye, showPassword);
    });
  });
})();
