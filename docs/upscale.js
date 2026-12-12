import { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat,
  Output, QUALITY_HIGH, WebMOutputFormat } from './vendor/mediabunny.js';
import { targetFrame } from './media.js';

export async function upscaleVideo(original, resolution, report, signal) {
  const input = new Input({ source: new BlobSource(original.blob), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('В загруженном файле не найдена видеодорожка.');

    const [width, height] = await Promise.all([track.getDisplayWidth(), track.getDisplayHeight()]);
    const frame = targetFrame(width, height, resolution);
    if (width >= frame.width || height >= frame.height) {
      return { ...original, width, height, original: true };
    }

    const audio = await input.getPrimaryAudioTrack();
    const formats = [
      { format: new Mp4OutputFormat(), ext: 'mp4', videoCodec: 'avc', audioCodec: 'aac' },
      { format: new WebMOutputFormat(), ext: 'webm', videoCodec: 'vp9', audioCodec: 'opus' }
    ];
    for (const { format, ext, videoCodec, audioCodec } of formats) {
      signal.throwIfAborted();
      const target = new BufferTarget();
      const output = new Output({ format, target });
      const conversion = await Conversion.init({
        input, output, tracks: 'primary',
        video: { ...frame, fit: 'contain', codec: videoCodec, quality: QUALITY_HIGH },
        audio: { codec: audioCodec }
      });
      if (!conversion.isValid || conversion.discardedTracks.some(({ track: discarded }) => discarded === track || discarded === audio)) {
        continue;
      }

      let lastPercent = -5;
      conversion.onProgress = progress => {
        const percent = Math.floor(progress * 100);
        if (percent >= lastPercent + 5) {
          lastPercent = percent;
          report('Увеличиваем разрешение до ' + frame.width + ' × ' + frame.height + ' · ' + percent + '%');
        }
      };
      signal.throwIfAborted();
      const cancel = () => { void conversion.cancel().catch(() => {}); };
      signal.addEventListener('abort', cancel, { once: true });
      try {
        await conversion.execute();
        return { ...frame, ext, blob: new Blob([target.buffer], { type: 'video/' + ext }) };
      } finally {
        signal.removeEventListener('abort', cancel);
      }
    }
    throw new Error('Браузер не смог сохранить видео с выбранным разрешением и звуком. Можно скачать файл без обработки.');
  } finally {
    input.dispose();
  }
}
