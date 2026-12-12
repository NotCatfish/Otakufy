(function () {
  try {
    var root = document.documentElement;
    var month = new Date().getMonth() + 1;
    var seasonClass = "";
    if (month >= 3 && month <= 5) seasonClass = "theme-spring";
    else if (month === 6) seasonClass = "theme-early-summer";
    else if (month === 7 || month === 8) seasonClass = "theme-late-summer";
    else if (month >= 9 && month <= 11) seasonClass = "theme-autumn";
    else seasonClass = "theme-winter";

    if (seasonClass && seasonClass !== "theme-spring") {
      root.classList.add(seasonClass);
    }

    var theme = localStorage.getItem("theme");
    if (theme === "light") {
      root.classList.remove("dark");
    } else {
      root.classList.add("dark");
    }

    var userId = localStorage.getItem("otakufy_active_uid") || "guest";
    if (userId === "guest") {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf("sb-") === 0 && k.indexOf("-auth-token") > 0) {
          try {
            var session = JSON.parse(localStorage.getItem(k));
            if (session && session.user && session.user.id) {
              userId = session.user.id;
            }
          } catch (e) {}
        }
      }
    }
    var animKey = "otakufy_disable_ui_anim_" + userId;
    var animVal = localStorage.getItem(animKey);
    if (animVal === null) animVal = localStorage.getItem("otakufy_disable_ui_anim");

    if (animVal === "true") {
      root.classList.add("reduce-motion");
    }
  } catch (e) {}
})();
