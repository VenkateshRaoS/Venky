const $ = (id) => document.getElementById(id);
const key = location.hash.slice(1) || sessionStorage.screen;
history.replaceState(null, "", location.pathname);
if (key) sessionStorage.screen = key;
let version = -1,
  current,
  photo;
const read = (path) =>
  fetch("/api/screen/" + path, {
    credentials: "omit",
    headers: { Authorization: "Bearer " + key },
    signal: AbortSignal.timeout(5000),
  });
async function update() {
  try {
    const response = await read("state?version=" + version);
    if (response.status === 401) {
      sessionStorage.removeItem("screen");
      document.querySelector("main").textContent =
        "Open this display from the signed-in auction panel.";
      return;
    }
    if (!response.ok) throw Error();
    if (response.status !== 204) {
      const {
        player: p,
        team,
        bid,
        status,
        version: v,
      } = await response.json();
      if (current !== p?._id) {
        let next;
        if (p) {
          const image = await read("photo/" + p._id);
          if (!image.ok) throw Error();
          next = URL.createObjectURL(await image.blob());
        }
        if (photo) URL.revokeObjectURL(photo);
        photo = next;
        current = p?._id;
        if (photo) $("photo").src = photo;
      }
      $("photo").hidden = !p;
      $("serial").textContent = p ? "PLAYER #" + p.serial : "";
      $("name").textContent = p?.name || "AUCTION ROOM";
      $("role").textContent = p?.role || "Waiting for the next player";
      $("village").textContent = p?.village || "";
      $("bid").textContent = bid ? "₹" + bid : p ? "Base ₹50" : "—";
      $("status").textContent = [status, team].filter(Boolean).join(" • ");
      version = v;
    }
    document.querySelector(".footer").textContent =
      "SGPPL-2 • OFFICIAL AUCTION ROOM DISPLAY";
  } catch {
    document.querySelector(".footer").textContent =
      "Connection interrupted • Pause bidding";
    version = -1;
  }
  setTimeout(update, 800);
}
update();
