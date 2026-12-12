import { Output, Mp4OutputFormat, WebMOutputFormat, BufferTarget, CanvasSource,
  AudioBufferSource, canEncodeVideo, canEncodeAudio, QUALITY_HIGH } from './vendor/mediabunny.js';
import { mediaBlob, targetFrame } from './media.js';

const maxSide = 2560;
const fps = 10;

async function audioFor(urls) {
  const context = new OfflineAudioContext(2, 1, 48000);
  for (const url of urls) {
    try {
      const { blob } = await mediaBlob(url, 'audio');
      const buffer = await context.decodeAudioData(await blob.arrayBuffer());
      if (buffer.duration > 0) return buffer;
    } catch {
      // The provider exposes a CDN URL and sometimes a separate mirror URL.
    }
  }
  throw new Error('Аудиодорожка недоступна. Повторите поиск публикации и попробуйте ещё раз.');
}

async function photoFor(url, index) {
  try {
    const { blob } = await mediaBlob(url, 'image');
    return await createImageBitmap(blob);
  } catch {
    throw new Error('Не удалось прочитать фото ' + (index + 1) + '. Обновите результаты поиска.');
  }
}

async function videoFormat(canvas, audio) {
  const videoOptions = { width: canvas.width, height: canvas.height, bitrate: QUALITY_HIGH };
  const audioOptions = { sampleRate: audio.sampleRate, numberOfChannels: audio.numberOfChannels, bitrate: 192000 };
  if (await canEncodeVideo('avc', videoOptions) && await canEncodeAudio('aac', audioOptions)) {
    return { format: new Mp4OutputFormat(), videoCodec: 'avc', audioCodec: 'aac', ext: 'mp4', type: 'video/mp4' };
  }
  if (await canEncodeVideo('vp9', videoOptions) && await canEncodeAudio('opus', audioOptions)) {
    return { format: new WebMOutputFormat(), videoCodec: 'vp9', audioCodec: 'opus', ext: 'webm', type: 'video/webm' };
  }
  throw new Error('В этом браузере нет подходящих кодеков. Откройте страницу в актуальном Chrome или Edge.');
}

function paint(canvas, image) {
  const context = canvas.getContext('2d', { alpha: false });
  const scale = Math.min(canvas.width / image.width, canvas.height / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  context.fillStyle = '#000';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
}

export async function makeSlideshow(post, resolution, report, cancelled) {
  report('Загружаем звук публикации…');
  const audio = await audioFor(post.audio);
  const canvas = document.createElement('canvas');
  let first = await photoFor(post.photos[0], 0);
  let output;
  try {
    const ratio = Math.min(1, maxSide / Math.max(first.width, first.height));
    const frame = targetFrame(first.width, first.height, resolution);
    const keepLarger = first.width >= frame.width && first.height >= frame.height;
    canvas.width = keepLarger ? Math.round(first.width * ratio / 2) * 2 : frame.width;
    canvas.height = keepLarger ? Math.round(first.height * ratio / 2) * 2 : frame.height;
    const { format, type, ext, videoCodec, audioCodec } = await videoFormat(canvas, audio);
    const target = new BufferTarget();
    output = new Output({ format, target });
    const video = new CanvasSource(canvas, { codec: videoCodec, bitrate: QUALITY_HIGH });
    const soundtrack = new AudioBufferSource({ codec: audioCodec, bitrate: 192000 });
    output.addVideoTrack(video);
    output.addAudioTrack(soundtrack);
    await output.start();

    const slideDuration = audio.duration / post.photos.length;
    const frameCount = Math.max(1, Math.ceil(slideDuration * fps));
    for (const [index, url] of post.photos.entries()) {
      if (cancelled()) throw new Error('Сборка остановлена.');
      report('Собираем слайд-шоу. Кадр ' + (index + 1) + ' из ' + post.photos.length + '…');
      const image = first || await photoFor(url, index);
      first = null;
      try {
        paint(canvas, image);
      } finally {
        image.close();
      }
      const duration = slideDuration / frameCount;
      for (let frame = 0; frame < frameCount; frame++) {
        if (cancelled()) throw new Error('Сборка остановлена.');
        await video.add(index * slideDuration + frame * duration, duration, { keyFrame: frame === 0 });
      }
    }
    video.close();
    await soundtrack.add(audio);
    soundtrack.close();
    await output.finalize();
    return { blob: new Blob([target.buffer], { type }), ext, width: canvas.width, height: canvas.height };
  } catch (error) {
    if (output && output.state !== 'finalized') await output.cancel().catch(() => {});
    throw error;
  } finally {
    first?.close();
    canvas.width = 0;
    canvas.height = 0;
  }
}
