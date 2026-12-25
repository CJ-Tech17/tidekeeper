import sharp from 'sharp';

const MAX_FRAME_BYTES = 2 * 1024 * 1024;
const MAX_WIDTH = 640;
const MAX_HEIGHT = 480;
let metadataLogged = false;

export async function processFrame(input) {
  if (!Buffer.isBuffer(input) || input.length === 0) {
    throw new Error('Invalid camera frame.');
  }

  if (input.length > MAX_FRAME_BYTES) {
    throw new Error('Camera frame exceeds the size limit.');
  }

  if (!metadataLogged) {
    const metadata = await sharp(input).metadata();

    console.log('[TIDEKEEPER] First camera frame metadata:', {
      format: metadata.format,
      width: metadata.width,
      height: metadata.height,
      orientation: metadata.orientation,
      channels: metadata.channels,
      size: input.length,
    });

    metadataLogged = true;
  }

  const result = await sharp(input, {
    limitInputPixels: MAX_WIDTH * MAX_HEIGHT * 4,
  })
    .rotate()
    .resize({
      width: MAX_WIDTH,
      height: MAX_HEIGHT,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });

  if (result.info.channels !== 3) {
    throw new Error('Frame conversion did not produce RGB data.');
  }

  return {
    rgb: result.data,
    width: result.info.width,
    height: result.info.height,
    stride: result.info.width * 3,
    timestampUs: Number(process.hrtime.bigint() / 1000n),
  };
}
