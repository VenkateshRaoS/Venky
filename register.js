const form = document.querySelector("form"),
  msg = document.querySelector("#message");
async function init() {
  try {
    const { open } = await (await fetch("/api/registration")).json();
    if (!open) {
      msg.textContent =
        "Online registration is closed. Please contact the organiser.";
      return;
    }
    form.hidden = false;
    msg.textContent = "";
    for (const img of form.querySelectorAll("img"))
      img.decode().catch(() => {
        form.hidden = true;
        msg.textContent =
          "Payment QR unavailable. Please contact the organiser.";
      });
  } catch {
    msg.textContent = "Unable to connect. Refresh to try again.";
  }
}
form.onsubmit = async (e) => {
  e.preventDefault();
  form.querySelector("button").disabled = true;
  msg.textContent = "Submitting…";
  try {
    const r = await fetch("/api/register", {
      method: "POST",
      headers: { "X-SGPPL": "1" },
      body: new FormData(form),
    });
    const data = await r.json();
    if (!r.ok) {
      msg.textContent = data.error;
      return;
    }
    form.reset();
    form.hidden = true;
    msg.textContent =
      "Thank you for registering for SGPPL-2! Player #" +
      data.serial +
      " is pending payment verification. ";
    const again = document.createElement("button");
    again.textContent = "Register another player";
    again.onclick = init;
    msg.append(again);
  } catch {
    msg.textContent =
      "Connection interrupted. Check with the organiser before paying again.";
  } finally {
    form.querySelector("button").disabled = false;
  }
};
init();
