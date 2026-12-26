const FONT = '"Avenir Next", Avenir, "Segoe UI", system-ui, sans-serif';

/** Disegna la città e, sotto, una fascia con titolo e numeri. */
export function drawCard(context, source, { title, stats, right, night }) {
  const { width, height } = context.canvas;
  const band = Math.round(height * 0.15);
  const scale = Math.max(width / source.width, (height - band) / source.height);
  const w = source.width * scale;
  const h = source.height * scale;
  context.drawImage(source, (width - w) / 2, (height - band - h) / 2, w, h);

  context.fillStyle = night ? "#16243a" : "#f3f8f8";
  context.fillRect(0, height - band, width, band);
  const edge = Math.round(width * 0.035);
  const middle = height - band / 2;
  context.textBaseline = "middle";

  context.textAlign = "right";
  context.fillStyle = night ? "#a9bcc8" : "#4d666d";
  context.font = `500 ${band * 0.2}px ${FONT}`;
  context.fillText(right, width - edge, middle);
  const room = width - edge * 3 - context.measureText(right).width;

  context.textAlign = "left";
  context.fillText(stats, edge, middle + band * 0.2, room);
  context.fillStyle = night ? "#eaf1f5" : "#17323a";
  context.font = `700 ${band * 0.32}px ${FONT}`;
  context.fillText(title, edge, middle - band * 0.15, room);
}

export function makeCanvas(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext("2d");
}

export function download(blob, name) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

/** Registra i fotogrammi disegnati sul canvas; restituisce null se il browser non può. */
export function createRecorder(context) {
  const type = ["video/mp4;codecs=avc1.640028", "video/webm;codecs=vp9", "video/webm"].find(
    (candidate) => globalThis.MediaRecorder?.isTypeSupported(candidate),
  );
  if (!type) return null;
  const recorder = new MediaRecorder(context.canvas.captureStream(30), {
    mimeType: type,
    videoBitsPerSecond: 12_000_000,
  });
  const chunks = [];
  recorder.ondataavailable = ({ data }) => data.size && chunks.push(data);
  const finished = new Promise((resolve) => (recorder.onstop = resolve));
  recorder.start(500);
  return {
    async stop() {
      if (recorder.state !== "inactive") recorder.stop();
      await finished;
      const extension = type.startsWith("video/mp4") ? "mp4" : "webm";
      return { blob: new Blob(chunks, { type }), extension };
    },
  };
}
