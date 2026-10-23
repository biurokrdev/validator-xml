// Motyw ustawiany przed renderem, żeby uniknąć mignięcia jasnego tła (osobny plik – strony wtyczki nie mogą mieć skryptów w HTML).
(function () {
  var t;
  try { t = localStorage.getItem("liczmiczas.theme"); } catch (e) {}
  document.documentElement.dataset.theme = t === "light" ? "light" : "dark";
})();
