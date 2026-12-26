const axios = require('axios');
const { formatWib } = require('./db');

const HTTP_HEADERS = {
  'User-Agent': 'SpiderizBot/1.0'
};

function sanitizeErr(err, token) {
  let msg = String(err?.message || 'unknown');
  if (token) msg = msg.split(token).join('[hidden]');
  msg = msg.replace(/https?:\/\/api\.telegram\.org\S*/gi, '[telegram]');
  return msg.slice(0, 140);
}

function stripSyncedTimestamps(synced) {
  return String(synced || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]\s*/g, '').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function scoreLrcCandidate(item, queryLower) {
  const track = String(item.trackName || '').toLowerCase();
  const artist = String(item.artistName || '').toLowerCase();
  const full = `${track} ${artist}`;
  const lyrics = String(item.plainLyrics || item.syncedLyrics || '').trim();
  if (!lyrics) return -999;

  let score = 0;
  if (item.plainLyrics && String(item.plainLyrics).trim().length > 80) score += 25;
  if (/\b(karaoke|instrumental|sped up|slowed|reverb|8d|nightcore|remix)\b/i.test(track)) score -= 35;
  if (/\b(lyric official|official lyric|official video|music video|audio)\b/i.test(track)) score -= 10;

  const words = queryLower.split(/\s+/).filter((w) => w.length >= 2);
  let matched = 0;
  for (const w of words) {
    if (full.includes(w)) matched++;
  }
  score += matched * 12;
  if (track === queryLower) score += 40;
  else if (track.includes(queryLower)) score += 20;
  return score;
}

async function fetchFromLrclib(query) {
  const res = await axios.get('https://lrclib.net/api/search', {
    params: { q: query },
    headers: HTTP_HEADERS,
    timeout: 9000
  });
  const list = Array.isArray(res.data) ? res.data : [];
  if (list.length === 0) return null;

  const qLower = query.toLowerCase().trim();
  const ranked = list
    .map((item) => ({ item, score: scoreLrcCandidate(item, qLower) }))
    .filter((x) => x.score > -500)
    .sort((a, b) => b.score - a.score);

  if (ranked.length === 0) return null;
  const best = ranked[0].item;
  const lyrics = String(best.plainLyrics || '').trim() || stripSyncedTimestamps(best.syncedLyrics);
  if (!lyrics) return null;

  return {
    title: String(best.trackName || query).trim(),
    artist: String(best.artistName || 'Unknown').trim(),
    lyrics
  };
}

async function fetchFromLyricsOvh(query) {
  let artist = '';
  let title = '';
  if (query.includes(' - ')) {
    const parts = query.split(' - ');
    artist = parts[0].trim();
    title = parts.slice(1).join(' - ').trim();
  } else {
    // Look up best artist/title via iTunes Search API
    const itRes = await axios.get('https://itunes.apple.com/search', {
      params: { term: query, entity: 'song', limit: 3 },
      headers: HTTP_HEADERS,
      timeout: 7000
    });
    const first = itRes.data && Array.isArray(itRes.data.results) ? itRes.data.results[0] : null;
    if (!first) return null;
    artist = String(first.artistName || '').trim();
    title = String(first.trackName || '').trim();
  }
  if (!artist || !title) return null;

  const lyrRes = await axios.get(
    `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`,
    { headers: HTTP_HEADERS, timeout: 8000 }
  );
  const lyrics = String(lyrRes.data && lyrRes.data.lyrics ? lyrRes.data.lyrics : '').trim();
  if (!lyrics) return null;

  return { title, artist, lyrics };
}

function splitLongMessage(text, maxLen = 3850) {
  const clean = String(text || '').trim();
  if (clean.length <= maxLen) return [clean];

  const chunks = [];
  const paragraphs = clean.split(/\n{2,}/);
  let buf = '';

  for (const para of paragraphs) {
    const candidate = buf ? `${buf}\n\n${para}` : para;
    if (candidate.length <= maxLen) {
      buf = candidate;
      continue;
    }
    if (buf) {
      chunks.push(buf);
      buf = '';
    }
    if (para.length <= maxLen) {
      buf = para;
      continue;
    }
    const lines = para.split('\n');
    for (const line of lines) {
      const next = buf ? `${buf}\n${line}` : line;
      if (next.length <= maxLen) {
        buf = next;
      } else {
        if (buf) chunks.push(buf);
        buf = line.slice(0, maxLen);
      }
    }
  }
  if (buf) chunks.push(buf);
  return chunks;
}

async function searchSongLyrics(rawQuery) {
  const query = String(rawQuery || '').trim();
  if (!query) return null;

  try {
    const primary = await fetchFromLrclib(query);
    if (primary) return primary;
  } catch (_) {}

  try {
    const fallback = await fetchFromLyricsOvh(query);
    if (fallback) return fallback;
  } catch (_) {}

  return null;
}

async function handleLirikLaguCommand(ctx, rawQuery) {
  const token = (ctx?.telegram?.token || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const query = String(rawQuery || '').trim();
  if (!query) {
    return ctx.reply('Masukkan judul lagunya abangku, contoh:\n.liriklagu komang raim laode');
  }

  let waitMsg = null;
  try {
    waitMsg = await ctx.reply('🎵 Sedang mencari lirik lagu...').catch(() => null);
    const found = await searchSongLyrics(query);

    if (waitMsg) {
      ctx.telegram.deleteMessage(ctx.chat.id, waitMsg.message_id).catch(() => {});
    }

    if (!found) {
      return ctx.reply(
        `Maaf abangku, lirik untuk "${query}" belum ketemu.\n` +
        `Coba tambahkan nama penyanyinya, contoh: .liriklagu komang raim laode`
      );
    }

    const header =
      `🎵 LIRIK LAGU\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `🎼 Judul    : ${found.title}\n` +
      `🎤 Penyanyi : ${found.artist}\n` +
      `━━━━━━━━━━━━━━━━━━\n\n`;

    const fullText = `${header}${found.lyrics}`;
    const chunks = splitLongMessage(fullText, 3850);
    for (const chunk of chunks) {
      await ctx.reply(chunk);
    }
  } catch (err) {
    if (waitMsg) {
      ctx.telegram.deleteMessage(ctx.chat.id, waitMsg.message_id).catch(() => {});
    }
    console.error(`[${formatWib()}] .liriklagu error:`, sanitizeErr(err, token));
    return ctx.reply('⚠️ Gagal mengambil lirik lagu saat ini. Coba lagi sebentar ya abangku.');
  }
}

module.exports = {
  searchSongLyrics,
  splitLongMessage,
  handleLirikLaguCommand
};
