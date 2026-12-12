import { postUrl, resolvePost, mediaBlob } from './media.js';

const byId = id => document.getElementById(id);
const form = byId('lookup');
const input = byId('url');
const submit = byId('submit');
const paste = byId('paste');
const results = byId('results');
const slideshow = byId('slideshow');
const upscale = byId('upscale');
const resolution = byId('resolution');
let encoding;
const files = byId('files');
let current;

function status(id, message = '', error = false) {
  const element = byId(id);
  element.textContent = message;
  element.classList.toggle('error', error);
  element.hidden = !message;
}

if (navigator.clipboard?.readText) {
  paste.hidden = false;
  paste.addEventListener('click', async () => {
    try {
      const value = await navigator.clipboard.readText();
      if (value) input.value = value;
      status('lookup-status');
    } catch {
      status('lookup-status', 'Вставьте ссылку через Ctrl+V или меню браузера.');
    }
    input.focus();
  });
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  let link;
  try {
    link = postUrl(input.value);
  } catch (error) {
    status('lookup-status', error.message, true);
    input.focus();
    return;
  }
  encoding?.abort();
  current = null;
  results.hidden = true;
  files.replaceChildren();
  status('media-status');
  status('lookup-status', 'Ищем файлы публикации…');
  submit.disabled = true;
  try {
    current = await resolvePost(link);
    render(current);
    status('lookup-status');
  } catch (error) {
    status('lookup-status', error.message, true);
  } finally {
    submit.disabled = false;
  }
});

function render(post) {
  const title = byId('result-title');
  title.textContent = post.photos ? 'Фотографии' : 'Видео';
  byId('result-caption').textContent = post.caption;
  slideshow.hidden = !post.photos;
  upscale.hidden = Boolean(post.photos);
  upscale.disabled = false;
  resolution.disabled = false;
  slideshow.disabled = false;
  if (post.photos) {
    for (const [index, url] of post.photos.entries()) {
      const number = index + 1;
      addFile(post, url, 'image', post.source + '-' + String(number).padStart(2, '0'), 'Скачать фото ' + number, url);
    }
    if (!post.audio.length) {
      slideshow.disabled = true;
      status('media-status', 'У этой публикации нет доступной аудиодорожки.');
    }
  } else {
    for (const [index, video] of post.videos.entries()) {
      const size = video.bytes > 0 ? ' · ' + (video.bytes / 1e6).toLocaleString('ru', { maximumFractionDigits: 1 }) + ' МБ' : '';
      const label = index === 0 ? 'Без апскейла' + (video.label === 'HD' ? ' (HD)' : '') : 'Обычная версия';
      addFile(post, video.url, 'video', post.source + (video.label === 'HD' ? '-hd' : ''), label + size, post.cover);
    }
  }
  results.hidden = false;
  title.focus();
}

function addFile(post, url, kind, name, label, preview) {
  const item = document.createElement('figure');
  item.className = 'file';
  if (preview) {
    const image = document.createElement('img');
    image.loading = 'lazy';
    image.referrerPolicy = 'no-referrer';
    image.alt = '';
    image.src = preview;
    image.addEventListener('error', () => image.remove(), { once: true });
    item.append(image);
  }
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.addEventListener('click', async () => {
    button.disabled = true;
    button.textContent = 'Загрузка…';
    try {
      const { blob, ext } = await mediaBlob(url, kind);
      if (current === post) save(blob, name + '.' + ext);
    } catch {
      if (current === post) status('media-status', 'Файл не загрузился. Повторите поиск, чтобы обновить ссылку.', true);
    } finally {
      button.disabled = false;
      button.textContent = label;
    }
  });
  item.append(button);
  files.append(item);
}

function save(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

upscale.addEventListener('click', async () => {
  const post = current;
  const controller = new AbortController();
  encoding = controller;
  const report = (message, error) => {
    if (current === post) status('media-status', message, error);
  };
  upscale.disabled = true;
  resolution.disabled = true;
  try {
    report('Загружаем видео в лучшем доступном качестве…');
    const [original, { upscaleVideo }] = await Promise.all([
      mediaBlob(post.videos[0].url, 'video'),
      import('./upscale.js')
    ]);
    const result = await upscaleVideo(original, Number(resolution.value), report, controller.signal);
    if (current === post) {
      const suffix = result.original ? '' : '-' + result.width + 'x' + result.height;
      save(result.blob, post.source + suffix + '.' + result.ext);
      report((result.original ? 'Скачиваем исходный файл' : 'Апскейл готов') + ' · ' + result.width + ' × ' + result.height);
    }
  } catch {
    report('Не удалось увеличить разрешение. Можно скачать версию без апскейла или выбрать Full HD.', true);
  } finally {
    if (encoding === controller) encoding = null;
    if (current === post) {
      upscale.disabled = false;
      resolution.disabled = false;
    }
  }
});

slideshow.addEventListener('click', async () => {
  const post = current;
  slideshow.disabled = true;
  resolution.disabled = true;
  const report = (message, error) => {
    if (current === post) status('media-status', message, error);
  };
  report('Загружаем обработчик видео…');
  try {
    const { makeSlideshow } = await import('./slideshow.js');
    const { blob, ext, width, height } = await makeSlideshow(post, Number(resolution.value), report, () => current !== post);
    if (current === post) {
      save(blob, post.source + '-slideshow-' + width + 'x' + height + '.' + ext);
      report('Слайд-шоу готово · ' + width + ' × ' + height + ' · ' + ext.toUpperCase());
    }
  } catch (error) {
    report(error.message || 'Не удалось собрать слайд-шоу.', true);
  } finally {
    if (current === post) {
      slideshow.disabled = false;
      resolution.disabled = false;
    }
  }
});
