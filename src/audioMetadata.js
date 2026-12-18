const path = require('path');
const { execFileSync } = require('child_process');

/**
 * Parses common audio filenames such as:
 *   "01 - Daft Punk - One More Time (123 BPM).mp3"
 *   "Kaelen_Voss_-_Subharmonic_Velvet.wav"
 */
function parseFilenameMetadata(originalName) {
  const base = path.basename(String(originalName || ''), path.extname(String(originalName || '')));
  let cleaned = base.trim();

  // Extract optional BPM tag like "(128 BPM)", "[128bpm]", or "- 128 BPM"
  let bpm = null;
  const bpmMatch = cleaned.match(/(?:[\(\[\s_-]|^)(\d{2,3})\s*bpm[\)\]]?/i);
  if (bpmMatch) {
    const val = Number(bpmMatch[1]);
    if (val >= 50 && val <= 220) {
      bpm = val;
    }
    cleaned = cleaned.replace(bpmMatch[0], ' ').trim();
  }

  // Strip leading track numbers ("01 - ", "01. ", "1_")
  cleaned = cleaned.replace(/^\d{1,2}\s*[-._)]\s*/, '').trim();

  // Normalize underscores if filename relies on underscore spacing
  if (!cleaned.includes(' ') && cleaned.includes('_')) {
    cleaned = cleaned.replace(/_-_/g, ' - ').replace(/_/g, ' ');
  } else {
    cleaned = cleaned.replace(/_-_/g, ' - ');
  }

  cleaned = cleaned.replace(/\s+/g, ' ').trim();

  let artist = '';
  let title = cleaned;

  const sepMatch = cleaned.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (sepMatch) {
    artist = sepMatch[1].trim();
    title = sepMatch[2].trim();
  }

  return {
    title: title || 'Untitled Track',
    artist,
    bpm,
  };
}

function tryFfprobe(filePath) {
  try {
    const stdout = execFileSync(
      'ffprobe',
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
      { encoding: 'utf8', timeout: 5000 }
    );
    const parsed = JSON.parse(stdout || '{}');
    const tags = {};
    for (const src of [parsed.streams?.[0]?.tags, parsed.format?.tags]) {
      for (const [k, v] of Object.entries(src || {})) {
        if (v !== undefined && v !== null && String(v).trim() !== '') {
          tags[k.toLowerCase()] = String(v).trim();
        }
      }
    }
    const dur = Number.parseFloat(parsed.format?.duration);
    const rawBpm = tags.tbpm || tags.bpm || tags.tmpo;
    const bpmParsed = rawBpm ? Number.parseInt(String(rawBpm), 10) : null;
    return {
      title: tags.title || '',
      artist: tags.artist || tags.album_artist || tags.composer || '',
      bpm: Number.isFinite(bpmParsed) && bpmParsed >= 50 && bpmParsed <= 220 ? bpmParsed : null,
      durationSec: Number.isFinite(dur) && dur > 0 ? Number(dur.toFixed(2)) : null,
    };
  } catch {
    return null;
  }
}

/**
 * Extracts embedded metadata (title, artist, BPM, duration) using pure-JS music-metadata
 * (works on Vercel Serverless with zero native binaries), with ffprobe and filename fallbacks.
 */
async function extractAudioMetadata(filePath, originalName) {
  const fallback = parseFilenameMetadata(originalName || path.basename(filePath));
  let durationSec = 180;
  let embeddedTitle = '';
  let embeddedArtist = '';
  let embeddedBpm = null;

  try {
    const { parseFile } = await import('music-metadata');
    const meta = await parseFile(filePath, { duration: true });
    if (meta.common?.title) embeddedTitle = String(meta.common.title).trim();
    if (meta.common?.artist || meta.common?.albumartist) {
      embeddedArtist = String(meta.common.artist || meta.common.albumartist).trim();
    }
    if (Number.isFinite(meta.common?.bpm) && meta.common.bpm >= 50 && meta.common.bpm <= 220) {
      embeddedBpm = Math.round(meta.common.bpm);
    }
    if (Number.isFinite(meta.format?.duration) && meta.format.duration > 0) {
      durationSec = Number(meta.format.duration.toFixed(2));
    }
  } catch {
    // Fallback to ffprobe if installed
  }

  if (!embeddedTitle || !embeddedArtist || durationSec === 180) {
    const probed = tryFfprobe(filePath);
    if (probed) {
      if (!embeddedTitle && probed.title) embeddedTitle = probed.title;
      if (!embeddedArtist && probed.artist) embeddedArtist = probed.artist;
      if (!embeddedBpm && probed.bpm) embeddedBpm = probed.bpm;
      if (probed.durationSec) durationSec = probed.durationSec;
    }
  }

  const title = (embeddedTitle || fallback.title || 'Untitled Track').slice(0, 80);
  const artist = (embeddedArtist || fallback.artist || '').slice(0, 60);
  const bpm = embeddedBpm || fallback.bpm || null;

  let source = 'filename';
  if (embeddedTitle && embeddedArtist) {
    source = 'embedded_tags';
  } else if (embeddedTitle || embeddedArtist || embeddedBpm) {
    source = 'mixed';
  }

  return {
    title,
    artist,
    bpm,
    durationSec,
    source,
  };
}

module.exports = {
  parseFilenameMetadata,
  extractAudioMetadata,
};
