export async function api(method, path, body) {
  const opts = { method, credentials: 'same-origin', headers: {} };
  if (method !== 'GET') {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body === undefined ? {} : body);
  }
  let res;
  try {
    res = await fetch('/api' + path, opts);
  } catch (_) {
    throw new Error("Can't reach PostLogic. Check your connection and try again.");
  }
  let data = null;
  try { data = await res.json(); } catch (_) { /* no body */ }
  if (!res.ok) {
    const err = new Error((data && data.error) || `Something went wrong (error ${res.status}).`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// Shrinks a picture in the browser before upload: keeps uploads small and fast, and strips
// metadata such as GPS location from phone photos. Returns { base64, previewUrl }.
export async function prepareImage(file, { max = 1280, square = false } = {}) {
  if (!file.type.startsWith('image/')) throw new Error('Pick a picture file (JPEG, PNG or WebP).');
  let bmp;
  try {
    bmp = await createImageBitmap(file);
  } catch (_) {
    throw new Error("That picture couldn't be read. Try a JPEG, PNG or WebP file.");
  }
  let sx = 0, sy = 0, sw = bmp.width, sh = bmp.height;
  if (square) {
    const side = Math.min(bmp.width, bmp.height);
    sx = Math.floor((bmp.width - side) / 2);
    sy = Math.floor((bmp.height - side) / 2);
    sw = sh = side;
  }
  const scale = Math.min(1, max / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * scale));
  const hgt = Math.max(1, Math.round(sh * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = hgt;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; // transparent PNGs get a white background
  ctx.fillRect(0, 0, w, hgt);
  ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, w, hgt);
  if (bmp.close) bmp.close();

  let quality = 0.85;
  let blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', quality));
  while (blob && blob.size > 1.3 * 1024 * 1024 && quality > 0.4) {
    quality -= 0.15;
    blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', quality));
  }
  if (!blob) throw new Error("That picture couldn't be processed.");
  if (blob.size > 1.4 * 1024 * 1024) throw new Error('That picture is too large even after shrinking. Try a smaller one.');
  const base64 = await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).split(',')[1]);
    fr.onerror = reject;
    fr.readAsDataURL(blob);
  });
  return { base64, previewUrl: URL.createObjectURL(blob) };
}
