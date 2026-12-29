const $ = (id) => document.getElementById(id);
const make = (tag, text, cls = "") => {
  const el = document.createElement(tag);
  el.textContent = text;
  el.className = cls;
  return el;
};
function button(label, onclick, cls = "secondary") {
  const el = make("button", label, "btn " + cls);
  el.onclick = onclick;
  return el;
}
let state,
  busy = false,
  request = 0,
  view = "reg";
const message = (text) => ($("msg").textContent = text);
async function api(path, body) {
  const form = body instanceof FormData;
  const res = await fetch("/api/admin/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      "X-SGPPL": "1",
      ...(!form && body ? { "Content-Type": "application/json" } : {}),
    },
    body: form ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  if (res.status === 401) {
    $("login").hidden = false;
    $("dashboard").hidden = true;
    state = null;
  }
  const data = await res.json();
  if (!res.ok) throw Error(data.error);
  return data;
}
async function refresh() {
  const n = ++request;
  const latest = await api("state");
  if (n !== request) return;
  $("login").hidden = true;
  $("dashboard").hidden = false;
  if (JSON.stringify(latest) === JSON.stringify(state)) return;
  state = latest;
  render();
}
async function run(fn) {
  if (busy) return;
  busy = true;
  request++;
  message("");
  try {
    const result = await fn();
    await refresh();
    message(result || "");
  } catch (e) {
    message(e.message);
    if (state) await refresh().catch(() => {});
  } finally {
    busy = false;
  }
}
for (const el of document.querySelectorAll("[data-tab]"))
  el.onclick = () => {
    view = el.dataset.tab;
    for (const id of ["reg", "auction", "cash"]) $(id).hidden = id !== view;
    message("");
    list();
  };
for (const id of ["login", "verify", "cash"]) {
  const form = $(id);
  form.onsubmit = (e) => {
    e.preventDefault();
    run(async () => {
      const fd = new FormData(form);
      const data = await api(
        id === "verify" ? "verify-utr" : id,
        id === "cash" ? fd : Object.fromEntries(fd),
      );
      form.reset();
      if (id === "cash")
        return "Player #" + data.serial + " added to the queue.";
      if (id === "verify") return "Confirmed " + data.name;
    });
  };
}
$("logout").onclick = async () => {
  try {
    await api("logout", {});
    location.reload();
  } catch (e) {
    message(e.message);
  }
};
$("screen").onclick = async () => {
  const w = window.open("about:blank", "_blank");
  if (!w) return message("Allow pop-ups to open the projector");
  w.opener = null;
  try {
    w.location.replace("/projector.html#" + (await api("screen", {})).key);
  } catch (e) {
    w.close();
    message(e.message);
  }
};
const act = (name, args = {}) =>
  run(() =>
    api("auction/" + name, { version: state.auction.version, ...args }).then(
      () => null,
    ),
  );
const teamName = (code) => state.teams.find((t) => t.code === code)?.name || "";
function photo(p) {
  const img = make("img", "");
  img.loading = "lazy";
  img.src = "/api/admin/media/" + p._id + "/photo";
  img.alt = p.name;
  return img;
}
function render() {
  const { teams, players, auction: a, next } = state;
  const live = a.status === "LIVE",
    p = players.find((p) => p._id === a.currentPlayerId);
  $("stats").textContent = ["PENDING", "CONFIRMED", "SOLD", "UNSOLD"]
    .map((s) => s + " " + players.filter((p) => p.status === s).length)
    .join("   •   ");
  const selected = $("queue").value;
  $("queue").replaceChildren(
    ...players
      .filter((q) => q.status === "CONFIRMED" && !(live && q === p))
      .map(
        (q) =>
          new Option(
            "#" + q.serial + " · " + q.name + " · " + q.village,
            q._id,
          ),
      ),
  );
  if ([...$("queue").options].some((o) => o.value === selected))
    $("queue").value = selected;
  $("start").disabled = live || !$("queue").value;
  $("start").onclick = () => act("start", { id: $("queue").value });
  $("stage").replaceChildren();
  if (p)
    $("stage").append(
      photo(p),
      make("h2", "#" + p.serial + " · " + p.name),
      make("div", p.role + " · " + p.village),
    );
  const leader = make(
    "strong",
    a.status +
      "  " +
      (a.currentBid
        ? "₹" + a.currentBid + " · " + teamName(a.highestTeam)
        : live
          ? "Opening bid ₹50"
          : ""),
  );
  leader.id = "leader";
  $("stage").append(leader);
  $("teams").replaceChildren();
  for (const t of teams) {
    const card = make("section", "", a.highestTeam === t.code ? "leader" : "");
    const left = t.totalPoints - t.spentPoints;
    const bid = button(
      t.name + (live ? " · ₹" + next : ""),
      () => act("bid", { team: t.code }),
      "",
    );
    bid.disabled =
      !live ||
      left < next ||
      t.playerCount >= t.maxPlayers ||
      t.code === a.highestTeam;
    const edit = button("✎", () => {
      const name = prompt("Edit team name", t.name);
      if (name?.trim()) act("rename", { team: t.code, name });
    });
    edit.title = "Edit " + t.name;
    card.append(
      bid,
      edit,
      " ₹" + left + " left · " + t.playerCount + "/" + t.maxPlayers,
    );
    $("teams").append(card);
  }
  for (const op of ["sold", "unsold", "cancel", "undo"]) {
    $(op).disabled =
      !live ||
      (op === "unsold"
        ? !!a.currentBid
        : op === "cancel"
          ? false
          : !a.currentBid);
    $(op).onclick = () => {
      if (
        op !== "cancel" ||
        confirm("Return player to queue and discard current bids?")
      )
        act(op);
    };
  }
  list();
}
function list() {
  if (!state) return;
  const query = $("find").value.toLowerCase(),
    filter = $("filter").value;
  $("players").replaceChildren();
  for (const p of state.players) {
    if (
      (filter && filter !== p.status) ||
      ![p.name, p.village, p.phone].join(" ").toLowerCase().includes(query)
    )
      continue;
    const row = make("div", "", "player"),
      info = make("div", "", "info");
    info.append(
      make("b", "#" + p.serial + " · " + p.name + " · " + p.status),
      make(
        "div",
        p.role +
          " · " +
          p.village +
          (p.soldTeam
            ? " · " + teamName(p.soldTeam) + " ₹" + p.soldPoints
            : ""),
      ),
    );
    row.append(photo(p), info);
    const id = p._id;
    if (view === "reg") {
      info.append(make("div", p.phone + " · " + (p.scanner || p.utr), "muted"));
      if (p.scanner) {
        const receipt = make("a", "Receipt");
        receipt.href = "/api/admin/media/" + id + "/receipt";
        receipt.target = "_blank";
        receipt.rel = "noopener";
        row.append(receipt);
      }
      if (p.status === "PENDING")
        row.append(
          button("Reject", () => {
            if (confirm("Reject " + p.name + "?")) act("reject", { id });
          }),
        );
    }
    if (["UNSOLD", "SOLD"].includes(p.status))
      row.append(
        button(p.status === "SOLD" ? "Undo sale" : "Requeue", () => {
          if (confirm("Return " + p.name + " to the auction queue?"))
            act("requeue", { id });
        }),
      );
    const rounds = [...p.rounds];
    if (id === state.auction.currentPlayerId && state.auction.status === "LIVE")
      rounds.push({ status: "LIVE", bids: state.auction.bidHistory });
    if (rounds.length)
      row.append(
        button("View details", () =>
          alert(
            rounds
              .map(
                (r) =>
                  r.status +
                  " · " +
                  r.bids
                    .map((b) => teamName(b.team) + " ₹" + b.amount)
                    .join(" → "),
              )
              .join("\n"),
          ),
        ),
      );
    row.append(
      button(
        "Remove",
        () => {
          if (
            confirm(
              "Remove " +
                p.name +
                "? " +
                (p.soldPoints
                  ? "Refund ₹" +
                    p.soldPoints +
                    " to " +
                    teamName(p.soldTeam) +
                    ". "
                  : "") +
                "Payment reference stays reserved.",
            )
          )
            act("remove", { id });
        },
        "danger",
      ),
    );
    $("players").append(row);
  }
}
$("find").oninput = list;
$("filter").onchange = list;
refresh().catch((e) => {
  if (e.message !== "Sign in again") message(e.message);
});
setInterval(() => {
  if (!busy && state && !document.hidden)
    refresh().catch((e) => message("Refresh failed. " + e.message));
}, 4000);
