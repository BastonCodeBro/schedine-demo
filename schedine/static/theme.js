/* Tema chiaro/scuro: scelta salvata dall'utente, altrimenti quello del dispositivo */
(function () {
  var t = null;
  try { t = localStorage.getItem("cb_theme"); } catch (e) {}
  if (t !== "light" && t !== "dark") t = window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", t);
  var m = document.getElementById("themeColor");
  if (m) m.setAttribute("content", t === "dark" ? "#0e1116" : "#ffffff");
})();
