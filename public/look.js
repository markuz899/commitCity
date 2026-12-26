/** Sguardo con il mouse (puntatore bloccato) o trascinando, comune a passeggiata e drone. */
export function createLook({ canvas, turn, lost }) {
  let active = false;
  let hadLock = false;
  let dragging = null;
  const locked = () => document.pointerLockElement === canvas;

  document.addEventListener("pointerlockchange", () => {
    if (!active) return;
    if (locked()) hadLock = true;
    else if (hadLock) lost();
  });
  document.addEventListener("mousemove", (event) => {
    if (active && locked()) turn(event.movementX, event.movementY);
  });
  canvas.addEventListener("pointerdown", (event) => {
    if (active) dragging = [event.clientX, event.clientY];
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!active || !dragging || locked()) return;
    turn((dragging[0] - event.clientX) * 1.8, (dragging[1] - event.clientY) * 1.8);
    dragging = [event.clientX, event.clientY];
  });
  addEventListener("pointerup", () => (dragging = null));

  return {
    start() {
      active = true;
      hadLock = false;
      // Senza blocco del puntatore (telefoni, permesso negato) si guarda trascinando.
      if (matchMedia("(pointer: fine)").matches) {
        Promise.resolve(canvas.requestPointerLock?.()).catch(() => {});
      }
    },
    stop() {
      active = false;
      dragging = null;
      if (document.pointerLockElement) document.exitPointerLock();
    },
  };
}
