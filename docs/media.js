const provider = 'https://www.tikwm.com';
const fullHosts = new Set(['tiktok.com', 'www.tiktok.com', 'm.tiktok.com']);
const shortHosts = new Set(['vm.tiktok.com', 'vt.tiktok.com']);

export function targetFrame(width, height, resolution) {
  const longSide = resolution === 1440 ? 2560 : 1920;
  return width >= height ? { width: longSide, height: resolution } : { width: resolution, height: longSide };
}

export function postUrl(input) {
  const match = input.trim().match(/(?<![\w.\/@-])(?:https?:\/\/)?(?:[\w-]+\.)*tiktok\.com\/[^\s<>"']+/i);
  if (!match) throw new Error('Вставьте ссылку на публичную публикацию TikTok.');
  const url = new URL(match[0].includes('://') ? match[0] : 'https://' + match[0]);
  const path = url.pathname;
  const postPath = /^\/@[^/]+\/(?:video|photo)\/\d+\/?$/;
  const shortPath = /^\/[\w-]+\/?$/;
  const supported = fullHosts.has(url.hostname) && (postPath.test(path) || /^\/t\/[\w-]+\/?$/.test(path))
    || shortHosts.has(url.hostname) && shortPath.test(path);
  if (!supported || url.username || url.password || url.port) {
    throw new Error('Нужна ссылка на конкретное видео или фотопубликацию TikTok.');
  }
  return 'https://' + url.hostname + path;
}

function mediaUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value, provider);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export function parsePost(data) {
  const id = String(data.id ?? '');
  const source = /^\d+$/.test(id) ? 'tiktok-' + id : 'tiktok';
  const base = { source, caption: String(data.title || ''), cover: mediaUrl(data.cover) };
  const photos = Array.isArray(data.images) ? data.images.map(mediaUrl).filter(Boolean) : [];
  if (photos.length) {
    return { ...base, photos, audio: [...new Set([mediaUrl(data.music_info?.play), mediaUrl(data.music)].filter(Boolean))] };
  }
  const hd = mediaUrl(data.hdplay);
  const standard = mediaUrl(data.play);
  const watermark = mediaUrl(data.wmplay);
  const videos = [
    { url: hd, label: 'HD', bytes: Number(data.hd_size) || 0 },
    { url: standard, label: 'Обычное', bytes: Number(data.size) || 0 }
  ].filter((item, index) => item.url && item.url !== watermark && (index === 0 || item.url !== hd));
  if (!videos.length) throw new Error('Сервис не нашёл версию этой публикации без водяного знака.');
  return { ...base, videos };
}

export async function resolvePost(link) {
  const endpoint = new URL('/api/', provider);
  endpoint.search = new URLSearchParams({ url: link, hd: '1', web: '1' });
  let result;
  try {
    const response = await fetch(endpoint, { signal: AbortSignal.timeout(24000) });
    if (response.status === 403) throw new Error('forbidden');
    if (response.status === 429) throw new Error('rate');
    if (!response.ok) throw new Error('http');
    result = await response.json();
  } catch (error) {
    if (error.message === 'forbidden') {
      throw new Error('TikWM отклонил запрос из этой сети. Попробуйте подключиться через другую сеть.');
    }
    throw new Error(error.message === 'rate'
      ? 'Слишком много запросов. Повторите через несколько секунд.'
      : 'Сервис TikWM сейчас недоступен. Повторите запрос позже.');
  }
  if (result.code !== 0 || !result.data) {
    if (/limit|rate|too many/i.test(result.msg ?? '')) {
      throw new Error('Слишком много запросов. Повторите через несколько секунд.');
    }
    throw new Error('TikWM не смог прочитать публикацию. Проверьте ссылку и доступ к ней.');
  }
  return parsePost(result.data);
}

export async function mediaBlob(url, kind) {
  const response = await fetch(url, { signal: AbortSignal.timeout(90000), referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error('Ошибка загрузки файла.');
  const blob = await response.blob();
  const detected = mediaType(new Uint8Array(await blob.slice(0, 32).arrayBuffer()));
  if (!blob.size || (!blob.type.startsWith(kind + '/') && detected?.[0] !== kind)) {
    throw new Error('Сервис вернул файл в неожиданном формате.');
  }
  return { blob, ext: detected?.[0] === kind ? detected[1] : extension(blob.type, kind) };
}

function extension(mime, kind) {
  const subtype = mime.split('/')[1]?.split(';')[0];
  return { jpeg: 'jpg', 'svg+xml': 'svg', 'x-png': 'png', quicktime: 'mov', mpeg: 'mp3', 'x-m4a': 'm4a' }[subtype]
    ?? (subtype && /^[a-z0-9]+$/.test(subtype) ? subtype : { image: 'img', video: 'mp4', audio: 'mp3' }[kind]);
}

function mediaType(bytes) {
  const ascii = String.fromCharCode(...bytes);
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return ['image', 'jpg'];
  if (bytes[0] === 137 && ascii.includes('PNG\r\n\x1a\n')) return ['image', 'png'];
  if (ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP') return ['image', 'webp'];
  if (/^GIF8[79]a/.test(ascii)) return ['image', 'gif'];
  if (ascii.slice(4, 8) === 'ftyp') {
    if (/avif|avis/.test(ascii.slice(8))) return ['image', 'avif'];
    if (/heic|heix|mif1/.test(ascii.slice(8))) return ['image', 'heic'];
    if (ascii.slice(8, 12) === 'M4A ') return ['audio', 'm4a'];
    return ['video', 'mp4'];
  }
  if (ascii.startsWith('ID3') || (bytes[0] === 255 && (bytes[1] & 224) === 224)) return ['audio', 'mp3'];
  return null;
}
