/* Menu tài khoản dùng chung cho các trang bạn đọc (đến khi có js/layout.js).
   Khi đã đăng nhập: thay hai mục "Đăng ký" và "Đăng nhập" ở thanh menu bằng menu tên người dùng.
   Cần nạp sau js/data.js và js/store.js, trước script riêng của trang. */
(function () {
  "use strict";

  var user = window.Auth && window.Auth.current();
  if (!user) return;

  var list = document.querySelector("#main-nav .navbar-nav");
  if (!list) return;

  var authLinks = document.querySelector(".header-auth");
  if (authLinks) authLinks.remove();

  Array.prototype.forEach.call(list.querySelectorAll('a[href="dang-ky.html"], a[href="dang-nhap.html"]'), function (a) {
    var item = a.closest("li.nav-item");
    // Chỉ bỏ hai mục nằm trực tiếp trên thanh menu, không đụng tới mục trong menu thả xuống
    if (item && item.parentNode === list) item.remove();
  });

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  var here = (location.pathname.split("/").pop() || "index.html");
  function current(href) { return href === here ? ' aria-current="page"' : ""; }

  var li = document.createElement("li");
  li.className = "nav-item dropdown ms-lg-3";
  li.innerHTML =
    '<button class="nav-link dropdown-toggle" type="button" data-user-name data-bs-toggle="dropdown" aria-expanded="false">' +
    esc(user.name) + "</button>" +
    '<ul class="dropdown-menu dropdown-menu-end">' +
    '<li><a class="dropdown-item" href="ho-so.html"' + current("ho-so.html") + ">Hồ sơ cá nhân</a></li>" +
    '<li><a class="dropdown-item" href="dang-ky-the.html"' + current("dang-ky-the.html") + ">Thẻ thư viện của tôi</a></li>" +
    '<li><hr class="dropdown-divider"></li>' +
    '<li><button class="dropdown-item" type="button" data-logout>Đăng xuất</button></li>' +
    "</ul>";
  list.appendChild(li);

  li.querySelector("[data-logout]").addEventListener("click", function () {
    window.Auth.logout();
    window.location.href = "index.html";
  });
})();
