function densityLayer(redraw) {
  const canvas = document.createElement("canvas");
  canvas.style.cssText =
    "pointer-events:none;position:absolute;inset:0;z-index:3";
  document.body.appendChild(canvas);
  const button = document.getElementById("heat");
  let active = false;
  button.onclick = () => {
    active = !active;
    button.textContent = active ? "마커 보기" : "히트맵";
    button.setAttribute("aria-pressed", String(active));
    redraw();
  };
  return {
    hide() {
      canvas.hidden = true;
    },
    paint(groups, project) {
      canvas.hidden = !active;
      if (!active) return false;
      canvas.width = innerWidth;
      canvas.height = innerHeight;
      const ctx = canvas.getContext("2d");
      let peak = 1;
      for (const group of groups.values()) peak = Math.max(peak, group.count);
      for (const { point, count } of groups.values()) {
        const { x, y } = project(point);
        const strength = Math.log1p(count) / Math.log1p(peak);
        const radius = 27 + strength * 28;
        const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
        gradient.addColorStop(0, strength > 0.65 ? "#ff3826f0" : "#ffde47dc");
        gradient.addColorStop(0.45, "#ffbb2885");
        gradient.addColorStop(1, "#30d7c500");
        ctx.globalAlpha = 0.45 + 0.55 * strength;
        ctx.fillStyle = gradient;
        ctx.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
      }
      return true;
    },
  };
}
