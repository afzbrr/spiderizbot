const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { execFile } = require('child_process');
const axios = require('axios');
const sharp = require('sharp');

const DOWNLOAD_PROCESSING_TEXT = 'oke siap otw proses abangku, tunggu ya';
const PRIVATE_OR_DELETED_TEXT = 'Linknya ga bisa diambil abangku, mungkin privat atau udah dihapus, coba link lain ya';

const TELEGRAM_MAX_BYTES = 50 * 1024 * 1024;
const SAFE_UPLOAD_MAX_BYTES = 48 * 1024 * 1024;
const COMPRESS_TARGET_BYTES = 45 * 1024 * 1024;
const RETRY_DELAYS_MS = [1000, 2000, 3000];
const TELEGRAM_UPLOAD_TIMEOUT_MS = 22000;
const EXTRACT_DEADLINE_MS = 20000;
const TOTAL_JOB_DEADLINE_MS = 46000;

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CRAWLER_UA = 'WhatsApp/2.23.20.0 A';
const TELEGRAM_BOT_UA = 'TelegramBot (like TwitterBot)';
const YT_VR_UA =
  'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip';

const PUBLIC_APIS = {
  tikwm: 'https://www.tikwm.com/api/',
  davidcyrilTiktok: 'https://apis.davidcyriltech.my.id/download/tiktok',
  siputzxSssInstagram: 'https://api.siputzx.my.id/api/d/sssinstagram',
  siputzxFacebook: 'https://api.siputzx.my.id/api/d/facebook',
  siputzxTwitter: 'https://api.siputzx.my.id/api/d/twitter',
  siputzxSpotify: 'https://api.siputzx.my.id/api/d/spotify',
  siputzxSavefrom: 'https://api.siputzx.my.id/api/d/savefrom',
  siputzx9xBuddy: 'https://api.siputzx.my.id/api/d/9xbuddy',
  davidcyrilInstagram: 'https://apis.davidcyriltech.my.id/instagram',
  davidcyrilFacebook: 'https://apis.davidcyriltech.my.id/facebook',
  davidcyrilPinterest: 'https://apis.davidcyriltech.my.id/pinterest',
  davidcyrilCapcut: 'https://apis.davidcyriltech.my.id/capcut',
  davidcyrilSpotify: 'https://apis.davidcyriltech.my.id/spotifydl'
};

const COMMAND_ALIAS_MAP = {
  tiktok: 'tiktok',
  tt: 'tiktok',
  instagram: 'instagram',
  ig: 'instagram',
  pinterest: 'pinterest',
  pin: 'pinterest',
  spotify: 'spotify',
  facebook: 'facebook',
  fb: 'facebook',
  threads: 'threads',
  capcut: 'capcut',
  am: 'am',
  x: 'x',
  twitter: 'x',
  lagu: 'lagu',
  play: 'lagu',
  song: 'lagu',
  mp3: 'lagu'
};

const DOWNLOAD_COMMANDS = new Set(Object.keys(COMMAND_ALIAS_MAP));

const PLATFORM_RULES = {
  tiktok: {
    hosts: ['tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com', 'm.tiktok.com'],
    usage: 'Kirim linknya abangku, contoh: .tiktok https://vt.tiktok.com/xxxx'
  },
  instagram: {
    hosts: ['instagram.com', 'instagr.am'],
    usage: 'Kirim linknya abangku, contoh: .instagram https://www.instagram.com/reel/xxxx'
  },
  pinterest: {
    hosts: ['pinterest.com', 'pin.it', 'pinterest.co.id', 'id.pinterest.com'],
    usage: 'Kirim linknya abangku, contoh: .pinterest https://pin.it/xxxx'
  },
  spotify: {
    hosts: ['spotify.com', 'open.spotify.com', 'spotify.link', 'spoti.fi'],
    usage: 'Kirim linknya abangku, contoh: .spotify https://open.spotify.com/track/xxxx'
  },
  facebook: {
    hosts: ['facebook.com', 'fb.watch', 'fb.com'],
    usage: 'Kirim linknya abangku, contoh: .facebook https://www.facebook.com/reel/xxxx'
  },
  threads: {
    hosts: ['threads.net', 'threads.com'],
    usage: 'Kirim linknya abangku, contoh: .threads https://www.threads.net/@user/post/xxxx'
  },
  capcut: {
    hosts: ['capcut.com', 'capcutshare.com'],
    usage: 'Kirim linknya abangku, contoh: .capcut https://www.capcut.com/t/xxxx'
  },
  am: {
    hosts: ['alight.link', 'alightmotion.com', 'alightcreative.com'],
    usage: 'Kirim linknya abangku, contoh: .am https://alight.link/xxxx'
  },
  x: {
    hosts: ['x.com', 'twitter.com', 't.co', 'fxtwitter.com', 'vxtwitter.com'],
    usage: 'Kirim linknya abangku, contoh: .x https://x.com/user/status/xxxx'
  }
};

function resolveFfmpegBin() {
  try {
    const bin = require('ffmpeg-static');
    if (bin && fs.existsSync(bin)) {
      try {
        fs.accessSync(bin, fs.constants.X_OK);
        return bin;
      } catch (_) {
        try {
          fs.chmodSync(bin, 0o755);
          return bin;
        } catch (_2) {}
      }
      return bin;
    }
  } catch (_) {}
  return 'ffmpeg';
}

const FFMPEG_BIN = resolveFfmpegBin();

const http = axios.create({
  timeout: 9000,
  maxRedirects: 6,
  headers: { 'User-Agent': BROWSER_UA }
});

// ---------- Security, URL validation & sanitization ----------
function resolveBotToken(ctx) {
  return String((ctx && ctx.telegram && ctx.telegram.token) || process.env.BOT_TOKEN || '').trim();
}

function sanitizeErrorMessage(err, token = '') {
  let msg = '';
  if (typeof err === 'string') {
    msg = err;
  } else if (err) {
    msg = String(err.description || err.message || err.code || 'error');
  } else {
    msg = 'error';
  }

  const secrets = [token, process.env.BOT_TOKEN || ''].filter((s) => s && s.length >= 6);
  for (const s of secrets) {
    msg = msg.split(s).join('[REDACTED]');
  }

  msg = msg
    .replace(/https?:\/\/api\.telegram\.org\/bot[^/\s?#]+(?:\/[^\s?#]*)?/gi, '[telegram-api]')
    .replace(/https?:\/\/api\.telegram\.org[^\s]*/gi, '[telegram-api]')
    .replace(/\bbot\d+:[A-Za-z0-9_-]+\b/gi, 'bot[REDACTED]')
    .replace(/\b\d{6,14}:[A-Za-z0-9_-]{20,}\b/g, '[REDACTED]')
    .replace(/(api[_-]?key|token|access[_-]?token|cookie|authorization|secret)=([^&\s]+)/gi, '$1=[REDACTED]')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!msg) return 'koneksi terputus';
  return msg.slice(0, 120);
}

function isPrivateOrLocalHostname(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h === '0.0.0.0' || h === '::1' || h === '::') return true;
  if (h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.localhost')) return true;
  // IPv6 private/link-local
  if (h.includes(':') && (/^fe[89ab][0-9a-f]:/i.test(h) || /^f[cd][0-9a-f]{2}:/i.test(h) || /^::ffff:(?:127|10|192\.168|169\.254)\./i.test(h))) {
    return true;
  }
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

function isSafeRemoteUrl(urlStr) {
  try {
    const u = new URL(String(urlStr || '').trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (isPrivateOrLocalHostname(u.hostname)) return false;
    return true;
  } catch (_) {
    return false;
  }
}

function hostMatchesAllowlist(hostname, allowedHosts) {
  const h = String(hostname || '').toLowerCase().replace(/^www\./, '');
  return allowedHosts.some((base) => {
    const b = String(base).toLowerCase().replace(/^www\./, '');
    return h === b || h.endsWith(`.${b}`);
  });
}

function extractFirstUrl(rawText) {
  const s = String(rawText || '').trim();
  if (!s) return '';
  const m = s.match(/https?:\/\/[^\s<>'"]+/i);
  if (m && m[0]) return m[0].replace(/[),.;]+$/, '');
  const firstToken = s.split(/\s+/)[0] || '';
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+\/\S+/i.test(firstToken)) {
    return `https://${firstToken.replace(/[),.;]+$/, '')}`;
  }
  return '';
}

function validatePlatformUrl(platform, rawInput) {
  const rule = PLATFORM_RULES[platform];
  if (!rule) return { ok: false, usage: 'Command download tidak dikenal.' };
  const candidate = extractFirstUrl(rawInput);
  if (!candidate) return { ok: false, usage: rule.usage };
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch (_) {
    return { ok: false, usage: rule.usage };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, usage: rule.usage };
  }
  if (isPrivateOrLocalHostname(parsed.hostname)) {
    return { ok: false, usage: rule.usage };
  }
  if (!hostMatchesAllowlist(parsed.hostname, rule.hosts)) {
    return { ok: false, usage: rule.usage };
  }
  return { ok: true, url: parsed.toString() };
}

function isTransientNetworkError(err) {
  if (!err) return false;
  const code = String(err.code || (err.cause && err.cause.code) || '').toUpperCase();
  const msg = String(err.message || err.description || '').toLowerCase();
  if (['ECONNRESET', 'ETIMEDOUT', 'ECONNABORTED', 'EPIPE', 'EAI_AGAIN', 'ENOTFOUND', 'ECONNREFUSED', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT'].includes(code)) {
    return true;
  }
  return /socket hang up|econnreset|etimedout|econnaborted|epipe|eai_again|fetch failed|network|timeout|premature close|aborted/i.test(msg);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeTempDir(prefix = 'sp_dl_') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function cleanupDir(dir) {
  if (!dir) return;
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch (_) {}
}

function runFfmpeg(args, timeoutMs = 25000) {
  return new Promise((resolve, reject) => {
    execFile(FFMPEG_BIN, args, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, (err, _stdout, stderr) => {
      if (err) {
        return reject(new Error(String(stderr || err.message || 'ffmpeg error').slice(-300)));
      }
      resolve();
    });
  });
}

function unescapeJsonUrl(raw) {
  if (!raw) return '';
  return String(raw)
    .replace(/\\u002F/gi, '/')
    .replace(/\\u0026/gi, '&')
    .replace(/\\u003D/gi, '=')
    .replace(/\\\//g, '/')
    .replace(/&amp;/g, '&')
    .trim();
}

function decodeHtmlAttr(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

function extractMetaTag(html, prop) {
  const s = String(html || '');
  const escaped = prop.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m1 = s.match(new RegExp(`<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)["']`, 'i'));
  if (m1 && m1[1]) return decodeHtmlAttr(m1[1]);
  const m2 = s.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${escaped}["']`, 'i'));
  if (m2 && m2[1]) return decodeHtmlAttr(m2[1]);
  return '';
}

function detectPrivateOrDeleted(status, text = '') {
  const s = Number(status || 0);
  const t = String(text || '');
  if (s === 401 || s === 404 || s === 410) return true;
  if (s === 403 && /(login|checkpoint|challenge|private|require_login|forbidden|not available)/i.test(t)) return true;
  return /(accounts\/login|login_required|checkpoint_required|challenge_required|"require_login":true|please log in|you must log in|page not found|halaman tidak ditemukan|sorry, this page isn.?t available|this content isn.?t available|this account is private|private account|has been deleted|tweet.*not found|status.*not found|video unavailable|video is private)/i.test(t);
}

function createAttemptTracker(platform) {
  const attempts = [];
  let privateOrDeleted = false;
  return {
    record(source, errOrInfo) {
      const status = errOrInfo?.response?.status || errOrInfo?.httpStatus || errOrInfo?.status || null;
      const code = errOrInfo?.code || '';
      const rawMsg = errOrInfo instanceof Error
        ? errOrInfo.message
        : String(errOrInfo?.message || 'no media');
      const safeMsg = sanitizeErrorMessage(rawMsg);
      if (errOrInfo?.privateOrDeleted || detectPrivateOrDeleted(status, rawMsg)) {
        privateOrDeleted = true;
      }
      attempts.push({ source, status, code, message: safeMsg });
      console.log(`[DL:${platform.toUpperCase()}] source=${source} fail status=${status || '-'} code=${code || '-'} msg="${safeMsg}"`);
    },
    buildFailure(fallbackMsg = 'Media tidak ditemukan') {
      const summary = attempts.slice(0, 6).map((a) => `${a.source}:${a.status || a.code || 'ERR'}`).join(', ');
      return {
        success: false,
        platform,
        privateOrDeleted,
        error: fallbackMsg,
        debug: summary || fallbackMsg
      };
    }
  };
}

function firstValidMedia(tasks, timeoutMs = 13000) {
  return new Promise((resolve) => {
    const list = Array.isArray(tasks) ? tasks.filter(Boolean) : [];
    let remaining = list.length;
    if (remaining === 0) return resolve(null);
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);

    for (const p of list) {
      Promise.resolve(p)
        .then((val) => {
          if (!settled && val && val.success) {
            settled = true;
            clearTimeout(timer);
            resolve(val);
          }
        })
        .catch(() => {})
        .finally(() => {
          remaining--;
          if (remaining === 0 && !settled) {
            settled = true;
            clearTimeout(timer);
            resolve(null);
          }
        });
    }
  });
}

function withTimeout(promise, ms, label = 'Timeout') {
  let timer = null;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        const err = new Error(label);
        err.code = 'ETIMEDOUT';
        reject(err);
      }, Math.max(500, ms));
    })
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

// ---------- Generic public fallback helpers ----------
async function fetchViaSiputzxSavefrom(url, tracker = null, defaultTitle = 'Media') {
  try {
    const res = await http.get(`${PUBLIC_APIS.siputzxSavefrom}?url=${encodeURIComponent(url)}`, { timeout: 9000 });
    const rows = Array.isArray(res.data?.data) ? res.data.data : [];
    if (!res.data?.status || rows.length === 0) {
      tracker?.record('siputzx-savefrom', { status: res.status, message: 'empty response' });
      return null;
    }
    for (const row of rows) {
      if (row?.type === 'error') {
        tracker?.record('siputzx-savefrom', { status: res.status, message: String(row?.data?.html || 'error') });
        continue;
      }
      const entries = Array.isArray(row?.data) ? row.data : [];
      for (const entry of entries) {
        const title = String(entry?.meta?.title || defaultTitle).trim();
        const urlList = Array.isArray(entry?.url) ? entry.url : [];
        const playable = urlList.filter((u) =>
          u && u.url && isSafeRemoteUrl(u.url) && !u.isConverterUI && !/sf-converter\.com\/convert/i.test(u.url) && !u.no_audio
        );
        const mp4s = playable
          .filter((u) => String(u.ext || u.type || '').toLowerCase() === 'mp4' || /\.mp4(?:\?|$)/i.test(u.url))
          .sort((a, b) => (Number(b.qualityNumber || b.quality || (String(b.subname || '').toUpperCase() === 'HD' ? 720 : 360)) || 0) -
            (Number(a.qualityNumber || a.quality || (String(a.subname || '').toUpperCase() === 'HD' ? 720 : 360)) || 0));
        if (mp4s.length > 0) {
          return {
            success: true,
            source: 'siputzx-savefrom',
            type: 'video',
            url: mp4s[0].url,
            fallbackUrls: mp4s.slice(1, 4).map((x) => x.url),
            title,
            duration: Number(entry?.meta?.duration || 0) || 0,
            thumbnailUrl: isSafeRemoteUrl(entry?.thumb) ? entry.thumb : ''
          };
        }
        const hdSd = entry?.hd?.url || entry?.sd?.url || (typeof entry?.hd === 'string' ? entry.hd : '') || (typeof entry?.sd === 'string' ? entry.sd : '');
        if (hdSd && isSafeRemoteUrl(hdSd)) {
          return {
            success: true,
            source: 'siputzx-savefrom',
            type: 'video',
            url: hdSd,
            fallbackUrls: typeof entry?.sd === 'string' && isSafeRemoteUrl(entry.sd) && entry.sd !== hdSd ? [entry.sd] : [],
            title
          };
        }
        const imgs = playable.filter((u) => /^(jpg|jpeg|png|webp)$/i.test(String(u.ext || u.type || '')) || /\.(jpg|jpeg|png|webp)(?:\?|$)/i.test(u.url));
        if (imgs.length === 1) return { success: true, source: 'siputzx-savefrom', type: 'photo', url: imgs[0].url, title };
        if (imgs.length > 1) return { success: true, source: 'siputzx-savefrom', type: 'photos', urls: imgs.slice(0, 10).map((x) => x.url), title };
        const audios = playable.filter((u) => /^(mp3|m4a|ogg)$/i.test(String(u.ext || u.type || '')));
        if (audios.length > 0) return { success: true, source: 'siputzx-savefrom', type: 'audio', url: audios[0].url, title };
      }
    }
    tracker?.record('siputzx-savefrom', { status: res.status, message: 'no playable url' });
  } catch (err) {
    tracker?.record('siputzx-savefrom', err);
  }
  return null;
}

async function fetchViaSiputzx9xBuddy(url, tracker = null, defaultTitle = 'Media') {
  try {
    const res = await http.get(`${PUBLIC_APIS.siputzx9xBuddy}?url=${encodeURIComponent(url)}`, { timeout: 9000 });
    const d = res.data?.data;
    const formats = Array.isArray(d?.formats) ? d.formats : [];
    if (!res.data?.status || formats.length === 0) {
      tracker?.record('siputzx-9xbuddy', { status: res.status, message: 'empty formats' });
      return null;
    }
    const title = String(d.title || defaultTitle).trim();
    const direct = formats
      .map((f) => {
        const rawUrl = String(f?.url || '').startsWith('//') ? `https:${f.url}` : String(f?.url || '');
        return { ...f, resolvedUrl: rawUrl };
      })
      .filter((f) => f && !f.external && isSafeRemoteUrl(f.resolvedUrl));

    const mp4s = direct
      .filter((f) => String(f.ext || f.type || '').toLowerCase() === 'mp4' || /\.mp4(?:\?|$)/i.test(f.resolvedUrl))
      .sort((a, b) => (parseInt(String(b.quality || '0'), 10) || 0) - (parseInt(String(a.quality || '0'), 10) || 0));
    if (mp4s.length > 0) {
      return {
        success: true,
        source: 'siputzx-9xbuddy',
        type: 'video',
        url: mp4s[0].resolvedUrl,
        fallbackUrls: mp4s.slice(1, 4).map((x) => x.resolvedUrl),
        title
      };
    }
    const imgs = direct.filter((f) => /^(jpg|jpeg|png|webp)$/i.test(String(f.ext || f.type || '')));
    if (imgs.length === 1) return { success: true, source: 'siputzx-9xbuddy', type: 'photo', url: imgs[0].resolvedUrl, title };
    if (imgs.length > 1) return { success: true, source: 'siputzx-9xbuddy', type: 'photos', urls: imgs.slice(0, 10).map((x) => x.resolvedUrl), title };
    tracker?.record('siputzx-9xbuddy', { status: res.status, message: 'no playable url' });
  } catch (err) {
    tracker?.record('siputzx-9xbuddy', err);
  }
  return null;
}

// ---------- 1. .instagram ----------
function dedupeItems(items) {
  const seen = new Set();
  const out = [];
  for (const it of items) {
    if (!it || !it.url || !isSafeRemoteUrl(it.url)) continue;
    const key = `${it.type}:${it.url.split('?')[0]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(it);
  }
  return out;
}

async function downloadInstagram(url, tracker = null) {
  let resolvedUrl = url;
  if (/instagram\.com\/share\//i.test(url)) {
    try {
      const r = await http.get(url, { headers: { 'User-Agent': BROWSER_UA }, timeout: 5500 });
      resolvedUrl = r.request?.res?.responseUrl || url;
    } catch (err) {
      tracker?.record('ig-share-resolve', err);
    }
  }
  const scMatch = resolvedUrl.match(/instagram\.com\/(?:[A-Za-z0-9_.]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i);
  const shortcode = scMatch ? scMatch[1] : '';
  const isReel = /instagram\.com\/(?:reel|reels|tv)\//i.test(resolvedUrl);

  const fromEmbed = (async () => {
    if (!shortcode) return null;
    try {
      const res = await http.get(`https://www.instagram.com/p/${shortcode}/embed/captioned/`, {
        headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'en-US,en;q=0.9' },
        timeout: 6500
      });
      const html = String(res.data || '');
      if (detectPrivateOrDeleted(res.status, html.slice(0, 3500)) && !/EmbeddedMediaImage|video_url/i.test(html)) {
        tracker?.record('ig-embed', { status: res.status, message: 'private or login required', privateOrDeleted: true });
        return null;
      }
      const items = [];
      const contextMatch = html.match(/contextJSON\\":\s*\\"([\s\S]*?)\\",\\"gql_data/);
      if (contextMatch && contextMatch[1]) {
        try {
          const decoded = JSON.parse(`"${contextMatch[1]}"`);
          const ctxObj = JSON.parse(decoded);
          const media = ctxObj?.context?.media || ctxObj?.gql_data?.shortcode_media;
          if (media) {
            const edges = media?.edge_sidecar_to_children?.edges;
            if (Array.isArray(edges) && edges.length > 0) {
              for (const e of edges) {
                const n = e?.node;
                if (n?.is_video && n.video_url) items.push({ type: 'video', url: unescapeJsonUrl(n.video_url) });
                else if (n?.display_url) items.push({ type: 'photo', url: unescapeJsonUrl(n.display_url) });
              }
            } else if (media.is_video && media.video_url) {
              items.push({ type: 'video', url: unescapeJsonUrl(media.video_url), thumbnailUrl: unescapeJsonUrl(media.display_url) });
            } else if (media.display_url) {
              items.push({ type: 'photo', url: unescapeJsonUrl(media.display_url) });
            }
          }
        } catch (_) {}
      }
      if (items.length === 0) {
        const vidMatches = [...html.matchAll(/"video_url":"([^"]+)"/g)].map((m) => unescapeJsonUrl(m[1]));
        for (const v of vidMatches) items.push({ type: 'video', url: v });
        if (items.length === 0 && !isReel) {
          const imgMatches = [...html.matchAll(/class="EmbeddedMediaImage"[^>]+src="([^"]+)"/gi)].map((m) => decodeHtmlAttr(m[1]));
          for (const im of imgMatches) items.push({ type: 'photo', url: im });
        }
      }
      const clean = dedupeItems(items);
      if (clean.length === 1) {
        return {
          success: true,
          source: 'ig-embed',
          type: clean[0].type,
          url: clean[0].url,
          thumbnailUrl: clean[0].thumbnailUrl || '',
          title: 'Instagram Media',
          requiresBufferUpload: true
        };
      }
      if (clean.length > 1) {
        return {
          success: true,
          source: 'ig-embed',
          type: clean.every((i) => i.type === 'photo') ? 'photos' : 'mixed',
          urls: clean.map((i) => i.url).slice(0, 10),
          items: clean.slice(0, 10),
          title: 'Instagram Album',
          requiresBufferUpload: true
        };
      }
      tracker?.record('ig-embed', { status: res.status, message: 'no media in embed' });
    } catch (err) {
      tracker?.record('ig-embed', err);
    }
    return null;
  })();

  const fromMirrors = (async () => {
    if (!shortcode) return null;
    const mirrors = [
      { name: 'uuinstagram', url: `https://www.uuinstagram.com/p/${shortcode}/` },
      { name: 'ddinstagram', url: `https://d.ddinstagram.com/p/${shortcode}/` }
    ];
    for (const m of mirrors) {
      try {
        const res = await http.get(m.url, { headers: { 'User-Agent': TELEGRAM_BOT_UA }, timeout: 6000 });
        const html = String(res.data || '');
        const ogVid = extractMetaTag(html, 'og:video:secure_url') || extractMetaTag(html, 'og:video');
        const ogImg = extractMetaTag(html, 'og:image');
        const ogTitle = extractMetaTag(html, 'og:description') || extractMetaTag(html, 'og:title') || 'Instagram Media';
        if (ogVid && isSafeRemoteUrl(ogVid)) {
          return {
            success: true,
            source: m.name,
            type: 'video',
            url: ogVid,
            thumbnailUrl: isSafeRemoteUrl(ogImg) ? ogImg : '',
            title: ogTitle.slice(0, 140),
            requiresBufferUpload: true
          };
        }
        if (ogImg && isSafeRemoteUrl(ogImg) && !isReel && !/static\.cdninstagram/i.test(ogImg)) {
          return {
            success: true,
            source: m.name,
            type: 'photo',
            url: ogImg,
            title: ogTitle.slice(0, 140),
            requiresBufferUpload: true
          };
        }
        tracker?.record(m.name, { status: res.status, message: 'no og media' });
      } catch (err) {
        tracker?.record(m.name, err);
      }
    }
    return null;
  })();

  const fromSiputzxSss = (async () => {
    try {
      const res = await http.get(`${PUBLIC_APIS.siputzxSssInstagram}?url=${encodeURIComponent(resolvedUrl)}`, { timeout: 8000 });
      const rawData = res.data?.data || res.data?.result || [];
      const list = Array.isArray(rawData) ? rawData : (rawData.url ? [rawData] : []);
      const items = dedupeItems(
        list.map((it) => {
          const u = typeof it === 'string' ? it : (it?.url || it?.download_link || it?.downloadUrl || '');
          const isVid = /\.mp4(?:\?|$)/i.test(u) || String(it?.type || '').toLowerCase() === 'video' || isReel;
          return { type: isVid ? 'video' : 'photo', url: u, thumbnailUrl: it?.thumbnail || '' };
        })
      );
      if (items.length === 1) {
        return { success: true, source: 'siputzx-sssinstagram', type: items[0].type, url: items[0].url, thumbnailUrl: items[0].thumbnailUrl || '', title: 'Instagram Media', requiresBufferUpload: true };
      }
      if (items.length > 1) {
        return {
          success: true,
          source: 'siputzx-sssinstagram',
          type: items.every((i) => i.type === 'photo') ? 'photos' : 'mixed',
          urls: items.map((i) => i.url).slice(0, 10),
          items: items.slice(0, 10),
          title: 'Instagram Album',
          requiresBufferUpload: true
        };
      }
      tracker?.record('siputzx-sssinstagram', { status: res.status, message: 'no media' });
    } catch (err) {
      tracker?.record('siputzx-sssinstagram', err);
    }
    return null;
  })();

  const fromDavid = (async () => {
    try {
      const res = await http.get(`${PUBLIC_APIS.davidcyrilInstagram}?url=${encodeURIComponent(resolvedUrl)}`, { timeout: 8000 });
      const list = Array.isArray(res.data?.result)
        ? res.data.result
        : (res.data?.result?.downloadUrl ? [{ url: res.data.result.downloadUrl, type: res.data.result.type }] : []);
      const items = dedupeItems(
        list.map((it) => {
          const u = it?.downloadUrl || it?.url || '';
          const isVid = /\.mp4(?:\?|$)/i.test(u) || String(it?.type || '').toLowerCase() === 'video' || isReel;
          return { type: isVid ? 'video' : 'photo', url: u, thumbnailUrl: it?.thumbnail || '' };
        })
      );
      if (items.length === 1) {
        return { success: true, source: 'davidcyril-ig', type: items[0].type, url: items[0].url, thumbnailUrl: items[0].thumbnailUrl || '', title: 'Instagram Media', requiresBufferUpload: true };
      }
      if (items.length > 1) {
        return {
          success: true,
          source: 'davidcyril-ig',
          type: items.every((i) => i.type === 'photo') ? 'photos' : 'mixed',
          urls: items.map((i) => i.url).slice(0, 10),
          items: items.slice(0, 10),
          title: 'Instagram Album',
          requiresBufferUpload: true
        };
      }
      tracker?.record('davidcyril-ig', { status: res.status, message: 'no media' });
    } catch (err) {
      tracker?.record('davidcyril-ig', err);
    }
    return null;
  })();

  return firstValidMedia([
    fromEmbed,
    fromMirrors,
    fromSiputzxSss,
    fromDavid,
    fetchViaSiputzxSavefrom(resolvedUrl, tracker, 'Instagram Media'),
    fetchViaSiputzx9xBuddy(resolvedUrl, tracker, 'Instagram Media')
  ], 14000);
}

// ---------- 2. .youtube ----------
function extractYouTubeId(url) {
  const m = String(url || '').match(
    /(?:youtu\.be\/|youtube\.com\/(?:watch\?.*v=|shorts\/|embed\/|live\/)|music\.youtube\.com\/watch\?.*v=)([a-zA-Z0-9_-]{11})/
  );
  return m ? m[1] : null;
}

async function fetchYouTubeDirect(videoId, audioOnly = false) {
  if (!videoId) return null;
  const clients = [
    {
      name: 'ANDROID_VR',
      client: { clientName: 'ANDROID_VR', clientVersion: '1.60.19', androidSdkVersion: 32, hl: 'en', gl: 'US' },
      ua: YT_VR_UA
    },
    {
      name: 'ANDROID',
      client: { clientName: 'ANDROID', clientVersion: '19.29.37', androidSdkVersion: 30, hl: 'en', gl: 'US' },
      ua: 'com.google.android.youtube/19.29.37 (Linux; U; Android 11) gzip'
    },
    {
      name: 'IOS',
      client: { clientName: 'IOS', clientVersion: '19.45.4', deviceModel: 'iPhone16,2', hl: 'en', gl: 'US' },
      ua: 'com.google.ios.youtube/19.45.4 (iPhone16,2; U; CPU iOS 17_5_1 like Mac OS X;)'
    },
    {
      name: 'TV_EMBED',
      client: { clientName: 'TVHTML5_SIMPLY_EMBEDDED_PLAYER', clientVersion: '2.0', hl: 'en', gl: 'US' },
      ua: BROWSER_UA,
      thirdParty: { embedUrl: 'https://www.youtube.com/' }
    }
  ];

  const settled = await Promise.allSettled(
    clients.map(async (cfg) => {
      const payload = {
        videoId,
        context: {
          client: cfg.client,
          ...(cfg.thirdParty ? { thirdParty: cfg.thirdParty } : {})
        }
      };
      const res = await http.post('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', payload, {
        headers: { 'Content-Type': 'application/json', 'User-Agent': cfg.ua },
        timeout: 2800
      });
      const data = res.data || {};
      const status = data.playabilityStatus?.status;
      if (status && status !== 'OK') {
        const err = new Error(`playability:${status}`);
        err.privateOrDeleted = /LOGIN_REQUIRED|ERROR|UNPLAYABLE/i.test(status) && /private|deleted|unavailable/i.test(String(data.playabilityStatus?.reason || ''));
        throw err;
      }
      const vd = data.videoDetails || {};
      const title = vd.title || 'YouTube Media';
      const duration = Number(vd.lengthSeconds || 0) || 0;
      const thumbs = vd.thumbnail?.thumbnails || [];
      const thumbnailUrl = thumbs.length ? thumbs[thumbs.length - 1].url : '';
      const sd = data.streamingData || {};

      if (audioOnly) {
        const audios = (sd.adaptiveFormats || [])
          .filter((f) => f.url && isSafeRemoteUrl(f.url) && f.mimeType && f.mimeType.startsWith('audio/'))
          .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
        const picked = audios.find((f) => f.mimeType.includes('mp4a')) || audios[0];
        if (picked) {
          return {
            success: true,
            source: `yt-${cfg.name}`,
            type: 'audio',
            url: picked.url,
            fallbackUrls: audios.slice(1, 3).map((a) => a.url),
            title,
            artist: vd.author || '',
            duration,
            thumbnailUrl,
            requiresBufferUpload: true,
            headers: { 'User-Agent': cfg.ua }
          };
        }
        return null;
      }

      const allCombined = (sd.formats || [])
        .filter((f) => f.url && isSafeRemoteUrl(f.url))
        .sort((a, b) => (b.height || 0) - (a.height || 0));
      const underCap = allCombined.filter((f) => !f.contentLength || Number(f.contentLength) <= SAFE_UPLOAD_MAX_BYTES);
      const ordered = underCap.length > 0
        ? [...underCap, ...allCombined.filter((f) => !underCap.includes(f))]
        : allCombined;
      if (ordered.length > 0) {
        return {
          success: true,
          source: `yt-${cfg.name}`,
          type: 'video',
          url: ordered[0].url,
          fallbackUrls: ordered.slice(1, 4).map((f) => f.url),
          title,
          duration,
          thumbnailUrl,
          requiresBufferUpload: true,
          headers: { 'User-Agent': cfg.ua }
        };
      }
      return null;
    })
  );

  for (const r of settled) {
    if (r.status === 'fulfilled' && r.value) return r.value;
  }
  return null;
}

let _notubeBaseCache = { url: 'https://s61.notube.net', expiresAt: 0 };
async function getNotubeBases() {
  if (_notubeBaseCache.expiresAt > Date.now()) {
    return [_notubeBaseCache.url, 'https://s60.notube.net', 'https://s62.notube.net'];
  }
  try {
    const page = await http.get('https://notube.net/en/youtube-app-208', {
      headers: { 'User-Agent': BROWSER_UA },
      timeout: 4500
    });
    const m = String(page.data || '').match(/s\s*=\s*["']?(\d{1,3})["']?[^;]{0,80}notube\.net/i) ||
      String(page.data || '').match(/var\s+s\s*=\s*(\d{1,3})\b/);
    if (m && m[1]) {
      _notubeBaseCache = { url: `https://s${m[1]}.notube.net`, expiresAt: Date.now() + 45 * 60 * 1000 };
    }
  } catch (_) {}
  return Array.from(new Set([_notubeBaseCache.url, 'https://s61.notube.net', 'https://s60.notube.net']));
}

async function fetchYouTubeViaNotube(videoId, format = 'mp4') {
  if (!videoId) return null;
  const ytUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const bases = await getNotubeBases();

  const tryBase = async (base) => {
    try {
      const wRes = await http.post(
        `${base}/recover_weight.php`,
        new URLSearchParams({ url: ytUrl, format, lang: 'en', subscribed: 'false' }).toString(),
        {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://notube.net', Referer: 'https://notube.net/' },
          timeout: 5500
        }
      );
      const token = wRes.data && wRes.data.token;
      if (!token) return null;
      const fRes = await http.post(
        `${base}/recover_file.php`,
        new URLSearchParams({
          url: ytUrl,
          format,
          name_mp4: wRes.data.name_mp4 || `media.${format}`,
          lang: 'en',
          token,
          subscribed: 'false',
          playlist: 'false',
          adblock: 'false'
        }).toString(),
        {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://notube.net', Referer: 'https://notube.net/' },
          timeout: 9500
        }
      );
      if (!fRes.data || (fRes.data.retour !== 'OK' && !String(fRes.data).includes('OK'))) return null;
      const dlPage = await http.get(`https://notube.net/en/download?token=${encodeURIComponent(token)}`, {
        headers: { 'User-Agent': BROWSER_UA },
        timeout: 5500
      });
      const m = String(dlPage.data || '').match(/https:\/\/s\d+\.notube\.net\/download\.php\?[^"'\s<>]+/);
      if (m && m[0] && isSafeRemoteUrl(m[0])) {
        return {
          success: true,
          source: `notube-${format}`,
          type: format === 'mp3' ? 'audio' : 'video',
          url: m[0],
          title: wRes.data.titre_mp4 || (format === 'mp3' ? 'Audio' : 'YouTube Video'),
          requiresBufferUpload: true,
          headers: { 'User-Agent': BROWSER_UA, Referer: 'https://notube.net/' }
        };
      }
    } catch (_) {}
    return null;
  };

  return firstValidMedia(bases.map((b) => tryBase(b)), 12500);
}

// ---------- 2. .tiktok ----------
function normalizeTikTokUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.startsWith('//')) return `https:${s}`;
  if (s.startsWith('/')) return `https://www.tikwm.com${s}`;
  return s;
}

async function downloadTikTok(url, tracker = null) {
  const fromTikwm = (async () => {
    try {
      const form = new URLSearchParams({ url, hd: '1' });
      const res = await http.post(PUBLIC_APIS.tikwm, form.toString(), {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          Accept: 'application/json, text/plain, */*',
          'User-Agent': BROWSER_UA,
          Referer: 'https://www.tikwm.com/'
        },
        timeout: 8000
      });
      const code = Number(res.data?.code);
      const msg = String(res.data?.msg || '');
      if (code !== 0 || !res.data?.data) {
        const isPriv = /private|deleted|not exist|not found|removed|unavailable|parsing failed/i.test(msg);
        tracker?.record('tikwm', { status: isPriv ? 404 : res.status, message: msg || 'empty tikwm data', privateOrDeleted: isPriv && /private|deleted|not exist|removed|unavailable/i.test(msg) });
        return null;
      }
      const d = res.data.data;
      const title = String(d.title || 'TikTok Media').trim().slice(0, 300);
      const duration = Number(d.duration || 0) || 0;
      const thumbnailUrl = normalizeTikTokUrl(d.cover || d.origin_cover || '');

      if (Array.isArray(d.images) && d.images.length > 0) {
        const imgs = d.images.map(normalizeTikTokUrl).filter((u) => u && isSafeRemoteUrl(u));
        if (imgs.length === 1) {
          return {
            success: true,
            source: 'tikwm-photo',
            type: 'photo',
            url: imgs[0],
            title,
            requiresBufferUpload: false
          };
        }
        if (imgs.length > 1) {
          return {
            success: true,
            source: 'tikwm-album',
            type: 'album',
            items: imgs.slice(0, 10).map((u) => ({ type: 'photo', url: u })),
            title,
            requiresBufferUpload: false
          };
        }
      }

      const candidates = [d.hdplay, d.play, d.wmplay]
        .map(normalizeTikTokUrl)
        .filter((u, idx, arr) => u && isSafeRemoteUrl(u) && arr.indexOf(u) === idx);
      if (candidates.length > 0) {
        return {
          success: true,
          source: 'tikwm-video',
          type: 'video',
          url: candidates[0],
          fallbackUrls: candidates.slice(1),
          title,
          duration,
          thumbnailUrl: isSafeRemoteUrl(thumbnailUrl) ? thumbnailUrl : '',
          requiresBufferUpload: false
        };
      }
      tracker?.record('tikwm', { status: res.status, message: 'no video/images in tikwm payload' });
    } catch (err) {
      tracker?.record('tikwm', err);
    }
    return null;
  })();

  const primary = await fromTikwm;
  if (primary) return primary;

  const fromHtmlFallback = (async () => {
    try {
      const res = await http.get(url, {
        headers: {
          'User-Agent': BROWSER_UA,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
        },
        timeout: 7000
      });
      const finalUrl = res.request?.res?.responseUrl || url;
      const html = String(res.data || '');
      if (detectPrivateOrDeleted(res.status, html.slice(0, 3000))) {
        tracker?.record('tiktok-html', { status: res.status, message: 'video unavailable', privateOrDeleted: true });
        return null;
      }
      const scriptMatch = html.match(/<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/i);
      if (scriptMatch && scriptMatch[1]) {
        const parsed = JSON.parse(scriptMatch[1]);
        const item = parsed?.__DEFAULT_SCOPE__?.['webapp.video-detail']?.itemInfo?.itemStruct;
        if (item) {
          const title = String(item.desc || 'TikTok Media').trim().slice(0, 300);
          const duration = Number(item.video?.duration || 0) || 0;
          const imgList = (item.imagePost?.images || [])
            .map((im) => im?.imageURL?.urlList?.[0] || '')
            .filter((u) => u && isSafeRemoteUrl(u));
          if (imgList.length === 1) {
            return { success: true, source: 'tiktok-html-photo', type: 'photo', url: imgList[0], title, requiresBufferUpload: true, headers: { Referer: finalUrl, 'User-Agent': BROWSER_UA } };
          }
          if (imgList.length > 1) {
            return {
              success: true,
              source: 'tiktok-html-album',
              type: 'album',
              items: imgList.slice(0, 10).map((u) => ({ type: 'photo', url: u })),
              title,
              requiresBufferUpload: true,
              headers: { Referer: finalUrl, 'User-Agent': BROWSER_UA }
            };
          }
          const vidUrl = item.video?.playAddr || item.video?.downloadAddr || '';
          if (vidUrl && isSafeRemoteUrl(vidUrl)) {
            return {
              success: true,
              source: 'tiktok-html-video',
              type: 'video',
              url: vidUrl,
              title,
              duration,
              thumbnailUrl: isSafeRemoteUrl(item.video?.cover) ? item.video.cover : '',
              requiresBufferUpload: true,
              headers: { Referer: 'https://www.tiktok.com/', 'User-Agent': BROWSER_UA }
            };
          }
        }
      }
      tracker?.record('tiktok-html', { status: res.status, message: 'no itemStruct in tiktok html' });
    } catch (err) {
      tracker?.record('tiktok-html', err);
    }
    return null;
  })();

  const fromDavidVerified = (async () => {
    try {
      const res = await http.get(`${PUBLIC_APIS.davidcyrilTiktok}?url=${encodeURIComponent(url)}`, { timeout: 6500 });
      const d = res.data?.result || res.data?.data || {};
      const title = String(d.title || d.desc || 'TikTok Media').trim().slice(0, 300);
      const rawImgs = Array.isArray(d.images) ? d.images : (Array.isArray(d.photo) ? d.photo : []);
      const imgs = rawImgs
        .map((it) => normalizeTikTokUrl(typeof it === 'string' ? it : (it?.url || '')))
        .filter((u) => u && isSafeRemoteUrl(u));
      if (imgs.length === 1) {
        return { success: true, source: 'davidcyril-tt-photo', type: 'photo', url: imgs[0], title, requiresBufferUpload: false };
      }
      if (imgs.length > 1) {
        return {
          success: true,
          source: 'davidcyril-tt-album',
          type: 'album',
          items: imgs.slice(0, 10).map((u) => ({ type: 'photo', url: u })),
          title,
          requiresBufferUpload: false
        };
      }
      const vids = [d.videoHD, d.video, d.video_hd, d.video_nowm, d.nowm, d.play, d.url]
        .map((v) => normalizeTikTokUrl(typeof v === 'string' ? v : (v?.url || '')))
        .filter((u, idx, arr) => u && isSafeRemoteUrl(u) && arr.indexOf(u) === idx);
      if (vids.length > 0) {
        const probe = await axios.get(vids[0], {
          responseType: 'arraybuffer',
          headers: { Range: 'bytes=0-128', 'User-Agent': BROWSER_UA },
          timeout: 3500
        });
        const head = Buffer.from(probe.data || []).toString('utf8').slice(0, 64).toLowerCase();
        if (head.includes('<html') || head.includes('access denied') || (probe.data && probe.data.byteLength < 64)) {
          tracker?.record('davidcyril-tt', { status: 403, message: 'proxy returned access denied html' });
          return null;
        }
        return {
          success: true,
          source: 'davidcyril-tt-video',
          type: 'video',
          url: vids[0],
          fallbackUrls: vids.slice(1, 3),
          title,
          thumbnailUrl: isSafeRemoteUrl(d.thumbnail || d.cover) ? (d.thumbnail || d.cover) : '',
          requiresBufferUpload: false
        };
      }
      tracker?.record('davidcyril-tt', { status: res.status, message: 'empty davidcyril tt response' });
    } catch (err) {
      tracker?.record('davidcyril-tt', err);
    }
    return null;
  })();

  return firstValidMedia([
    fromHtmlFallback,
    fromDavidVerified,
    fetchViaSiputzxSavefrom(url, tracker, 'TikTok Media'),
    fetchViaSiputzx9xBuddy(url, tracker, 'TikTok Media')
  ], 10000);
}

// ---------- 3. .facebook ----------
async function downloadFacebook(url, tracker = null) {
  const photoRegex = /facebook\.com\/(?:photo(?:\.php)?|[^/]+\/photos|share\/p)\b|[?&]fbid=\d+/i;
  const videoRegex = /(?:facebook\.com|fb\.watch)\/(?:watch|reel|videos|share\/[vr]|[^/]+\/videos)\b|[?&]v=\d+/i;

  const fromHtml = async (ua, label) => {
    try {
      const res = await http.get(url, {
        headers: { 'User-Agent': ua, 'Accept-Language': 'en-US,en;q=0.9' },
        timeout: 7000
      });
      const html = String(res.data || '');
      const finalUrl = res.request?.res?.responseUrl || url;
      if (detectPrivateOrDeleted(res.status, `${finalUrl} ${html.slice(0, 2500)}`) && !/browser_native_|og:video/i.test(html)) {
        tracker?.record(label, { status: res.status, message: 'private or login required', privateOrDeleted: true });
        return null;
      }

      const isPhoto = (photoRegex.test(url) || photoRegex.test(finalUrl)) && !videoRegex.test(finalUrl);
      if (isPhoto) {
        const viewerImg = html.match(/"viewer_image":\{"height":\d+,"width":\d+,"uri":"([^"]+)"/) ||
          html.match(/"photo_image":\{"uri":"([^"]+)"/);
        const photoUrl = unescapeJsonUrl((viewerImg && viewerImg[1]) || extractMetaTag(html, 'og:image'));
        if (photoUrl && isSafeRemoteUrl(photoUrl) && !photoUrl.includes('rsrc.php') && !photoUrl.includes('static.xx.fbcdn')) {
          return { success: true, source: label, type: 'photo', url: photoUrl, title: extractMetaTag(html, 'og:title') || 'Facebook Photo', requiresBufferUpload: true };
        }
      }

      const ogVid = extractMetaTag(html, 'og:video:secure_url') || extractMetaTag(html, 'og:video');
      const hd = html.match(/"browser_native_hd_url":"([^"]+)"/) ||
        html.match(/"playable_url_quality_hd":"([^"]+)"/) ||
        html.match(/"hd_src":"([^"]+)"/);
      const sd = html.match(/"browser_native_sd_url":"([^"]+)"/) ||
        html.match(/"playable_url":"([^"]+)"/) ||
        html.match(/"sd_src":"([^"]+)"/);
      const hdUrl = unescapeJsonUrl(ogVid || (hd && hd[1]) || '');
      const sdUrl = unescapeJsonUrl((sd && sd[1]) || '');
      const primary = hdUrl && isSafeRemoteUrl(hdUrl) ? hdUrl : (sdUrl && isSafeRemoteUrl(sdUrl) ? sdUrl : '');
      if (primary) {
        return {
          success: true,
          source: label,
          type: 'video',
          url: primary,
          fallbackUrls: sdUrl && sdUrl !== primary && isSafeRemoteUrl(sdUrl) ? [sdUrl] : [],
          title: extractMetaTag(html, 'og:title') || 'Facebook Video',
          thumbnailUrl: extractMetaTag(html, 'og:image') || '',
          requiresBufferUpload: true
        };
      }
      const ogImg = extractMetaTag(html, 'og:image');
      if (!videoRegex.test(finalUrl) && ogImg && isSafeRemoteUrl(ogImg) && !ogImg.includes('rsrc.php') && !ogImg.includes('static.xx.fbcdn')) {
        return { success: true, source: label, type: 'photo', url: ogImg, title: extractMetaTag(html, 'og:title') || 'Facebook Photo', requiresBufferUpload: true };
      }
      tracker?.record(label, { status: res.status, message: 'no fb media in html' });
    } catch (err) {
      tracker?.record(label, err);
    }
    return null;
  };

  const fromSiputzx = (async () => {
    try {
      const res = await http.get(`${PUBLIC_APIS.siputzxFacebook}?url=${encodeURIComponent(url)}`, { timeout: 8000 });
      const d = res.data?.data || res.data?.result;
      const list = Array.isArray(d) ? d : (d ? [d] : []);
      const urls = list.map((x) => (typeof x === 'string' ? x : (x?.url || x?.hd || x?.sd || ''))).filter((u) => isSafeRemoteUrl(u));
      if (urls.length > 0) {
        return {
          success: true,
          source: 'siputzx-fb',
          type: 'video',
          url: urls[0],
          fallbackUrls: urls.slice(1, 3),
          title: 'Facebook Video',
          requiresBufferUpload: true
        };
      }
      tracker?.record('siputzx-fb', { status: res.status, message: 'empty fb result' });
    } catch (err) {
      tracker?.record('siputzx-fb', err);
    }
    return null;
  })();

  const fromDavid = (async () => {
    try {
      const res = await http.get(`${PUBLIC_APIS.davidcyrilFacebook}?url=${encodeURIComponent(url)}`, { timeout: 8000 });
      const r = res.data?.result || res.data?.data || {};
      const hd = r.hd || r.url || r.video;
      const sd = r.sd || '';
      const primary = isSafeRemoteUrl(hd) ? hd : (isSafeRemoteUrl(sd) ? sd : '');
      if (primary) {
        return {
          success: true,
          source: 'davidcyril-fb',
          type: 'video',
          url: primary,
          fallbackUrls: sd && sd !== primary && isSafeRemoteUrl(sd) ? [sd] : [],
          title: r.title || 'Facebook Video',
          thumbnailUrl: isSafeRemoteUrl(r.thumbnail) ? r.thumbnail : '',
          requiresBufferUpload: true
        };
      }
      tracker?.record('davidcyril-fb', { status: res.status, message: 'empty fb result' });
    } catch (err) {
      tracker?.record('davidcyril-fb', err);
    }
    return null;
  })();

  return firstValidMedia([
    fromHtml(BROWSER_UA, 'fb-html-web'),
    fromHtml(CRAWLER_UA, 'fb-html-bot'),
    fromSiputzx,
    fromDavid,
    fetchViaSiputzxSavefrom(url, tracker, 'Facebook Video'),
    fetchViaSiputzx9xBuddy(url, tracker, 'Facebook Video')
  ], 14000);
}

// ---------- 4. .pinterest ----------
function pickPinterestVideo(vList) {
  if (!vList || typeof vList !== 'object') return null;
  const entries = Object.values(vList).filter((v) => v && v.url && isSafeRemoteUrl(v.url));
  const mp4s = entries
    .filter((v) => /\.mp4(?:\?|$)/i.test(v.url))
    .sort((a, b) => ((b.width || 0) * (b.height || 0)) - ((a.width || 0) * (a.height || 0)));
  if (mp4s.length > 0) return { url: mp4s[0].url, isHls: false, fallbackUrls: mp4s.slice(1, 3).map((x) => x.url) };
  const hls = entries
    .filter((v) => /\.m3u8(?:\?|$)/i.test(v.url))
    .sort((a, b) => ((b.width || 0) * (b.height || 0)) - ((a.width || 0) * (a.height || 0)));
  if (hls.length > 0) return { url: hls[0].url, isHls: true, fallbackUrls: [] };
  return null;
}

async function downloadPinterest(url, tracker = null) {
  let resolvedUrl = url;
  let pinId = (resolvedUrl.match(/\/pin\/(\d+)/) || [])[1] || '';
  let cachedHtml = '';

  if (!pinId) {
    try {
      const res = await http.get(url, { headers: { 'User-Agent': BROWSER_UA }, timeout: 5500 });
      cachedHtml = String(res.data || '');
      resolvedUrl = res.request?.res?.responseUrl || url;
      const canon = cachedHtml.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i)?.[1] || extractMetaTag(cachedHtml, 'og:url');
      pinId = (resolvedUrl.match(/\/pin\/(\d+)/) || [])[1] || ((canon || '').match(/\/pin\/(\d+)/) || [])[1] || '';
    } catch (err) {
      tracker?.record('pin-resolve', err);
    }
  }

  const fromPinResource = (async () => {
    if (!pinId) return null;
    try {
      const sourcePath = `/pin/${pinId}/`;
      const dataParam = JSON.stringify({ options: { id: String(pinId), field_set_key: 'unauth_react_main_pin' } });
      const endpoint = `https://www.pinterest.com/resource/PinResource/get/?source_url=${encodeURIComponent(sourcePath)}&data=${encodeURIComponent(dataParam)}`;
      const res = await http.get(endpoint, {
        headers: {
          'User-Agent': BROWSER_UA,
          'X-Requested-With': 'XMLHttpRequest',
          'X-Pinterest-AppState': 'active',
          'X-Pinterest-Source-Url': sourcePath,
          Referer: `https://www.pinterest.com${sourcePath}`
        },
        timeout: 6500
      });
      const pin = res.data?.resource_response?.data;
      if (pin && pin.id) {
        const title = pin.title || pin.grid_title || 'Pinterest Media';
        const mainVid = pickPinterestVideo(pin.videos?.video_list);
        if (mainVid) {
          return {
            success: true,
            source: 'pin-resource',
            type: 'video',
            url: mainVid.url,
            fallbackUrls: mainVid.fallbackUrls,
            isHls: mainVid.isHls,
            title,
            thumbnailUrl: pin.images?.['736x']?.url || pin.images?.orig?.url || '',
            requiresBufferUpload: true
          };
        }
        if (Array.isArray(pin.carousel_data?.carousel_slots) && pin.carousel_data.carousel_slots.length > 0) {
          const urls = pin.carousel_data.carousel_slots
            .map((s) => s.images?.orig?.url || s.images?.['736x']?.url)
            .filter((u) => isSafeRemoteUrl(u));
          if (urls.length === 1) return { success: true, source: 'pin-resource', type: 'photo', url: urls[0], title };
          if (urls.length > 1) return { success: true, source: 'pin-resource', type: 'photos', urls: urls.slice(0, 10), title };
        }
        const origImg = pin.images?.orig?.url || pin.images?.['736x']?.url;
        if (origImg && isSafeRemoteUrl(origImg)) {
          return { success: true, source: 'pin-resource', type: 'photo', url: origImg, title };
        }
      }
      tracker?.record('pin-resource', { status: res.status, message: 'empty pin data' });
    } catch (err) {
      tracker?.record('pin-resource', err);
    }
    return null;
  })();

  const fromHtml = async (ua, label) => {
    try {
      const html = (ua === BROWSER_UA && cachedHtml)
        ? cachedHtml
        : String((await http.get(resolvedUrl, { headers: { 'User-Agent': ua }, timeout: 6500 })).data || '');
      const unesc = html.replace(/\\u002F/gi, '/').replace(/\\\//g, '/');
      const ogVid = extractMetaTag(html, 'og:video:secure_url') || extractMetaTag(html, 'og:video');
      if (ogVid && isSafeRemoteUrl(ogVid)) {
        return { success: true, source: label, type: 'video', url: ogVid, title: extractMetaTag(html, 'og:title') || 'Pinterest Video', requiresBufferUpload: true };
      }
      const mp4 = unesc.match(/https:\/\/v\d*\.pinimg\.com\/videos\/[^\s"'<>\\]+\.mp4/i);
      if (mp4 && mp4[0] && isSafeRemoteUrl(mp4[0])) {
        return { success: true, source: label, type: 'video', url: mp4[0], title: extractMetaTag(html, 'og:title') || 'Pinterest Video', requiresBufferUpload: true };
      }
      const hls = unesc.match(/https:\/\/v\d*\.pinimg\.com\/videos\/[^\s"'<>\\]+\.m3u8/i);
      if (hls && hls[0] && isSafeRemoteUrl(hls[0])) {
        return { success: true, source: label, type: 'video', url: hls[0], isHls: true, title: extractMetaTag(html, 'og:title') || 'Pinterest Video', requiresBufferUpload: true };
      }
      if (!/"is_video":true|"video_list":\{|v\.pinimg\.com\/videos/i.test(unesc)) {
        const ogImg = extractMetaTag(html, 'og:image');
        if (ogImg && isSafeRemoteUrl(ogImg)) {
          return {
            success: true,
            source: label,
            type: 'photo',
            url: ogImg.replace(/\/(?:236x|474x|564x|736x)\//, '/originals/'),
            title: extractMetaTag(html, 'og:title') || 'Pinterest Photo'
          };
        }
      }
      tracker?.record(label, { message: 'no pin media in html' });
    } catch (err) {
      tracker?.record(label, err);
    }
    return null;
  };

  const fromDavid = (async () => {
    try {
      const res = await http.get(`${PUBLIC_APIS.davidcyrilPinterest}?url=${encodeURIComponent(resolvedUrl)}`, { timeout: 7500 });
      const dUrl = res.data?.result?.url || res.data?.result?.video || res.data?.result?.image;
      if (dUrl && isSafeRemoteUrl(dUrl)) {
        const isVid = /\.mp4(?:\?|$)/i.test(dUrl) || res.data?.result?.type === 'video';
        return { success: true, source: 'davidcyril-pin', type: isVid ? 'video' : 'photo', url: dUrl, title: 'Pinterest Media', requiresBufferUpload: true };
      }
      tracker?.record('davidcyril-pin', { status: res.status, message: 'empty pin result' });
    } catch (err) {
      tracker?.record('davidcyril-pin', err);
    }
    return null;
  })();

  return firstValidMedia([
    fromPinResource,
    fromHtml(BROWSER_UA, 'pin-html-web'),
    fromHtml(TELEGRAM_BOT_UA, 'pin-html-bot'),
    fromDavid,
    fetchViaSiputzxSavefrom(resolvedUrl, tracker, 'Pinterest Media'),
    fetchViaSiputzx9xBuddy(resolvedUrl, tracker, 'Pinterest Media')
  ], 13500);
}

// ---------- 5. .threads ----------
async function downloadThreads(url, tracker = null) {
  const normalized = String(url || '').replace(/threads\.net/i, 'threads.com');
  const m = normalized.match(/threads\.com\/@([^/?#]+)\/post\/([A-Za-z0-9_-]+)/i);
  const mediaPageUrl = m ? `https://www.threads.com/@${m[1]}/post/${m[2]}/media` : normalized;

  const fromMediaPage = (async () => {
    try {
      const res = await http.get(mediaPageUrl, {
        headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'en-US,en;q=0.9' },
        timeout: 7000
      });
      const html = String(res.data || '');
      if (detectPrivateOrDeleted(res.status, html.slice(0, 2500)) && !/video_versions|og:video/i.test(html)) {
        tracker?.record('threads-media', { status: res.status, message: 'private or login required', privateOrDeleted: true });
        return null;
      }
      const items = [];
      for (const vm of html.matchAll(/"video_versions":\[[^\]]*?"url":"([^"]+)"/g)) {
        items.push({ type: 'video', url: unescapeJsonUrl(vm[1]) });
      }
      if (items.length === 0) {
        const ogVid = extractMetaTag(html, 'og:video:secure_url') || extractMetaTag(html, 'og:video');
        if (ogVid && isSafeRemoteUrl(ogVid)) items.push({ type: 'video', url: ogVid });
      }
      if (items.length === 0) {
        const ogImg = extractMetaTag(html, 'og:image');
        if (ogImg && isSafeRemoteUrl(ogImg) && !/static\.cdninstagram/i.test(ogImg)) {
          items.push({ type: 'photo', url: ogImg });
        }
      }
      const clean = dedupeItems(items);
      if (clean.length === 1) {
        return { success: true, source: 'threads-media', type: clean[0].type, url: clean[0].url, title: extractMetaTag(html, 'og:title') || 'Threads Media', requiresBufferUpload: true };
      }
      if (clean.length > 1) {
        return {
          success: true,
          source: 'threads-media',
          type: clean.every((i) => i.type === 'photo') ? 'photos' : 'mixed',
          urls: clean.map((i) => i.url).slice(0, 10),
          items: clean.slice(0, 10),
          title: 'Threads Album',
          requiresBufferUpload: true
        };
      }
      tracker?.record('threads-media', { status: res.status, message: 'no media in threads /media' });
    } catch (err) {
      tracker?.record('threads-media', err);
    }
    return null;
  })();

  const fromHtml = (async () => {
    try {
      const res = await http.get(normalized, { headers: { 'User-Agent': TELEGRAM_BOT_UA }, timeout: 6500 });
      const html = String(res.data || '');
      const ogVid = extractMetaTag(html, 'og:video:secure_url') || extractMetaTag(html, 'og:video');
      const ogImg = extractMetaTag(html, 'og:image');
      if (ogVid && isSafeRemoteUrl(ogVid)) {
        return { success: true, source: 'threads-og', type: 'video', url: ogVid, thumbnailUrl: isSafeRemoteUrl(ogImg) ? ogImg : '', title: extractMetaTag(html, 'og:title') || 'Threads Video', requiresBufferUpload: true };
      }
      if (ogImg && isSafeRemoteUrl(ogImg) && !/static\.cdninstagram/i.test(ogImg)) {
        return { success: true, source: 'threads-og', type: 'photo', url: ogImg, title: extractMetaTag(html, 'og:title') || 'Threads Photo', requiresBufferUpload: true };
      }
      tracker?.record('threads-og', { status: res.status, message: 'no og media' });
    } catch (err) {
      tracker?.record('threads-og', err);
    }
    return null;
  })();

  return firstValidMedia([
    fromMediaPage,
    fromHtml,
    fetchViaSiputzxSavefrom(normalized, tracker, 'Threads Media'),
    fetchViaSiputzx9xBuddy(normalized, tracker, 'Threads Media')
  ], 13500);
}

// ---------- 6. .capcut ----------
async function downloadCapCut(url, tracker = null) {
  const isPlaceholder = (u) => /cc_landing\/video_en/i.test(String(u || ''));

  const fromDavid = (async () => {
    try {
      const res = await http.get(`${PUBLIC_APIS.davidcyrilCapcut}?url=${encodeURIComponent(url)}`, { timeout: 8000 });
      const r = res.data?.result || res.data?.data || {};
      const vid = r.videoUrl || r.video_url || r.video || r.originalVideoUrl || r.url || r.download_url;
      if ((res.data?.success || res.data?.status) && vid && isSafeRemoteUrl(vid) && !isPlaceholder(vid)) {
        return {
          success: true,
          source: 'davidcyril-capcut',
          type: 'video',
          url: vid,
          title: r.title || 'CapCut Template',
          thumbnailUrl: isSafeRemoteUrl(r.thumbnail || r.cover) ? (r.thumbnail || r.cover) : '',
          requiresBufferUpload: true
        };
      }
      tracker?.record('davidcyril-capcut', { status: res.status, message: 'empty capcut result' });
    } catch (err) {
      tracker?.record('davidcyril-capcut', err);
    }
    return null;
  })();

  const fromHtmlAndApi = (async () => {
    try {
      const res = await http.get(url, { headers: { 'User-Agent': BROWSER_UA }, timeout: 6500 });
      const finalUrl = res.request?.res?.responseUrl || url;
      const html = String(res.data || '');
      const tplId = (finalUrl.match(/(?:template-detail\/|template_id=)(\d{12,})/) || [])[1] || '';

      if (tplId) {
        try {
          const apiRes = await http.get(`https://www.capcut.com/api/template/detail?template_id=${tplId}`, {
            headers: { 'User-Agent': BROWSER_UA, Referer: finalUrl },
            timeout: 5500
          });
          const td = apiRes.data?.data;
          const apiVid = td?.video_url || td?.play_url || td?.template_video_url;
          if (apiVid && isSafeRemoteUrl(apiVid) && !isPlaceholder(apiVid)) {
            return {
              success: true,
              source: 'capcut-api',
              type: 'video',
              url: apiVid,
              title: td?.title || td?.short_title || 'CapCut Template',
              thumbnailUrl: isSafeRemoteUrl(td?.cover_url) ? td.cover_url : '',
              requiresBufferUpload: true
            };
          }
          tracker?.record('capcut-api', { status: apiRes.status, message: 'no video in template detail' });
        } catch (err) {
          tracker?.record('capcut-api', err);
        }
      }

      const ogVid = extractMetaTag(html, 'og:video') || extractMetaTag(html, 'og:video:secure_url');
      if (ogVid && isSafeRemoteUrl(ogVid) && !isPlaceholder(ogVid)) {
        return { success: true, source: 'capcut-html', type: 'video', url: ogVid, title: extractMetaTag(html, 'og:title') || 'CapCut Template', requiresBufferUpload: true };
      }

      const vidMatches = [...html.matchAll(/"(?:videoUrl|video_url|playUrl|play_url|template_video_url)"\s*:\s*"([^"]+)"/g)]
        .map((m) => unescapeJsonUrl(m[1]))
        .filter((u) => isSafeRemoteUrl(u) && !isPlaceholder(u));
      if (vidMatches[0]) {
        return { success: true, source: 'capcut-html', type: 'video', url: vidMatches[0], title: extractMetaTag(html, 'og:title') || 'CapCut Template', requiresBufferUpload: true };
      }
      tracker?.record('capcut-html', { status: res.status, message: 'no capcut video in html' });
    } catch (err) {
      tracker?.record('capcut-html', err);
    }
    return null;
  })();

  return firstValidMedia([
    fromDavid,
    fromHtmlAndApi,
    fetchViaSiputzx9xBuddy(url, tracker, 'CapCut Template'),
    fetchViaSiputzxSavefrom(url, tracker, 'CapCut Template')
  ], 13500);
}

// ---------- 7. .am (Alight Motion) ----------
async function downloadAlightMotion(url, tracker = null) {
  let finalUrl = url;
  let templateTitle = 'Template Alight Motion';
  let previewThumb = '';

  const inspectHtml = (html, srcUrl, label) => {
    const title = extractMetaTag(html, 'og:title') || extractMetaTag(html, 'twitter:title') ||
      (html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || '').trim();
    if (title) templateTitle = decodeHtmlAttr(title).slice(0, 120);

    const ogImg = extractMetaTag(html, 'og:image') || extractMetaTag(html, 'twitter:image');
    if (ogImg && isSafeRemoteUrl(ogImg)) previewThumb = ogImg;

    const ogVid = extractMetaTag(html, 'og:video:secure_url') ||
      extractMetaTag(html, 'og:video') ||
      extractMetaTag(html, 'twitter:player:stream');
    if (ogVid && isSafeRemoteUrl(ogVid) && /\.(mp4|mov|webm)(?:\?|$)/i.test(ogVid)) {
      return {
        success: true,
        source: label,
        type: 'video',
        url: ogVid,
        thumbnailUrl: previewThumb,
        title: templateTitle,
        templateUrl: finalUrl,
        requiresBufferUpload: true
      };
    }

    const vidTag = html.match(/<video[^>]+src=["']([^"']+)["']/i)?.[1] ||
      html.match(/<source[^>]+src=["']([^"']+\.mp4[^"']*)["']/i)?.[1];
    if (vidTag) {
      const resolvedVid = unescapeJsonUrl(decodeHtmlAttr(vidTag));
      if (isSafeRemoteUrl(resolvedVid)) {
        return {
          success: true,
          source: label,
          type: 'video',
          url: resolvedVid,
          thumbnailUrl: previewThumb,
          title: templateTitle,
          templateUrl: finalUrl,
          requiresBufferUpload: true
        };
      }
    }

    const jsonVid = html.match(/"(?:previewVideo|preview_video|videoUrl|video_url|mediaUrl|media_url|mp4Url)"\s*:\s*"([^"]+\.mp4[^"]*)"/i)?.[1];
    if (jsonVid) {
      const vUrl = unescapeJsonUrl(jsonVid);
      if (isSafeRemoteUrl(vUrl)) {
        return {
          success: true,
          source: label,
          type: 'video',
          url: vUrl,
          thumbnailUrl: previewThumb,
          title: templateTitle,
          templateUrl: finalUrl,
          requiresBufferUpload: true
        };
      }
    }

    // Check Firebase Dynamic Link target query param if present
    try {
      const uObj = new URL(srcUrl);
      const innerLink = uObj.searchParams.get('link') || uObj.searchParams.get('ofl');
      if (innerLink && isSafeRemoteUrl(innerLink)) finalUrl = innerLink;
    } catch (_) {}
    return null;
  };

  const fromUa = async (ua, label) => {
    try {
      const res = await http.get(url, {
        headers: { 'User-Agent': ua, 'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8' },
        timeout: 7000
      });
      finalUrl = res.request?.res?.responseUrl || finalUrl;
      const html = String(res.data || '');
      const hit = inspectHtml(html, finalUrl, label);
      if (hit) return hit;
      tracker?.record(label, { status: res.status, message: 'no preview video in AM HTML' });
    } catch (err) {
      tracker?.record(label, err);
    }
    return null;
  };

  const videoHit = await firstValidMedia([
    fromUa(BROWSER_UA, 'am-html-web'),
    fromUa(TELEGRAM_BOT_UA, 'am-html-bot'),
    fetchViaSiputzx9xBuddy(url, tracker, 'Template Alight Motion'),
    fetchViaSiputzxSavefrom(url, tracker, 'Template Alight Motion')
  ], 12000);

  if (videoHit) {
    return { ...videoHit, templateUrl: videoHit.templateUrl || finalUrl || url };
  }

  // Fallback: Alight Motion share links often only host the template metadata/cover (no direct MP4 stream)
  if (isSafeRemoteUrl(finalUrl)) {
    return {
      success: true,
      source: 'am-template-link',
      type: previewThumb ? 'photo' : 'template_link',
      url: previewThumb || '',
      title: templateTitle,
      templateUrl: url,
      isTemplateOnly: true
    };
  }
  return null;
}

// ---------- 8. .x (Twitter / X) ----------
async function downloadTwitterX(url, tracker = null) {
  const m = String(url).match(/(?:twitter\.com|x\.com|fxtwitter\.com|vxtwitter\.com)\/([^/?#]+)\/status\/(\d+)/i);
  const idOnly = m ? m[2] : (String(url).match(/status\/(\d+)/i)?.[1] || '');
  const user = m ? m[1] : 'i';
  if (!idOnly) {
    tracker?.record('x-parse', { status: 400, message: 'ID status X tidak ditemukan' });
    return null;
  }

  const fromFx = (async () => {
    try {
      const res = await http.get(`https://api.fxtwitter.com/${encodeURIComponent(user)}/status/${idOnly}`, { timeout: 6500 });
      const tweet = res.data?.tweet;
      if (tweet?.media?.all && Array.isArray(tweet.media.all) && tweet.media.all.length > 0) {
        const items = dedupeItems(
          tweet.media.all.map((item) => {
            if ((item.type === 'video' || item.type === 'gif') && item.url) {
              return { type: 'video', url: item.url, thumbnailUrl: item.thumbnail_url || '', duration: Number(item.duration || 0) || 0 };
            }
            if (item.type === 'photo' && item.url) return { type: 'photo', url: item.url };
            return null;
          })
        );
        const title = String(tweet.text || 'X Media').slice(0, 140);
        if (items.length === 1) {
          return { success: true, source: 'fxtwitter', type: items[0].type, url: items[0].url, thumbnailUrl: items[0].thumbnailUrl || '', duration: items[0].duration || 0, title };
        }
        if (items.length > 1) {
          return {
            success: true,
            source: 'fxtwitter',
            type: items.every((i) => i.type === 'photo') ? 'photos' : 'mixed',
            urls: items.map((i) => i.url).slice(0, 10),
            items: items.slice(0, 10),
            title
          };
        }
      }
      if (Number(res.data?.code) === 404) {
        tracker?.record('fxtwitter', { status: 404, message: 'tweet not found', privateOrDeleted: true });
        return null;
      }
      tracker?.record('fxtwitter', { status: res.status, message: 'tweet tanpa media' });
    } catch (err) {
      tracker?.record('fxtwitter', err);
    }
    return null;
  })();

  const fromVx = (async () => {
    try {
      const res = await http.get(`https://api.vxtwitter.com/${encodeURIComponent(user)}/status/${idOnly}`, { timeout: 6500 });
      const media = Array.isArray(res.data?.media_extended) ? res.data.media_extended : [];
      if (media.length > 0) {
        const items = dedupeItems(
          media.map((x) => {
            if ((x.type === 'video' || x.type === 'gif') && x.url) {
              return { type: 'video', url: x.url, thumbnailUrl: x.thumbnail_url || '', duration: Number(x.duration_millis ? x.duration_millis / 1000 : 0) || 0 };
            }
            if (x.type === 'image' && x.url) return { type: 'photo', url: x.url };
            return null;
          })
        );
        const title = String(res.data?.text || 'X Media').slice(0, 140);
        if (items.length === 1) {
          return { success: true, source: 'vxtwitter', type: items[0].type, url: items[0].url, thumbnailUrl: items[0].thumbnailUrl || '', duration: items[0].duration || 0, title };
        }
        if (items.length > 1) {
          return {
            success: true,
            source: 'vxtwitter',
            type: items.every((i) => i.type === 'photo') ? 'photos' : 'mixed',
            urls: items.map((i) => i.url).slice(0, 10),
            items: items.slice(0, 10),
            title
          };
        }
      }
      tracker?.record('vxtwitter', { status: res.status, message: 'no media_extended' });
    } catch (err) {
      tracker?.record('vxtwitter', err);
    }
    return null;
  })();

  const fromSyndication = (async () => {
    try {
      const token = ((Number(idOnly) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
      const res = await http.get(`https://cdn.syndication.twimg.com/tweet-result?id=${idOnly}&token=${token}`, { timeout: 6000 });
      const tw = res.data;
      if (tw && Array.isArray(tw.mediaDetails) && tw.mediaDetails.length > 0) {
        const items = [];
        for (const mi of tw.mediaDetails) {
          if ((mi.type === 'video' || mi.type === 'animated_gif') && mi.video_info?.variants) {
            const mp4s = mi.video_info.variants
              .filter((v) => v.content_type === 'video/mp4' && isSafeRemoteUrl(v.url))
              .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
            if (mp4s[0]) items.push({ type: 'video', url: mp4s[0].url, thumbnailUrl: mi.media_url_https || '' });
          } else if (mi.media_url_https && isSafeRemoteUrl(mi.media_url_https)) {
            items.push({ type: 'photo', url: mi.media_url_https });
          }
        }
        const clean = dedupeItems(items);
        const title = String(tw.text || 'X Media').slice(0, 140);
        if (clean.length === 1) return { success: true, source: 'tw-syndication', type: clean[0].type, url: clean[0].url, thumbnailUrl: clean[0].thumbnailUrl || '', title };
        if (clean.length > 1) {
          return {
            success: true,
            source: 'tw-syndication',
            type: clean.every((i) => i.type === 'photo') ? 'photos' : 'mixed',
            urls: clean.map((i) => i.url).slice(0, 10),
            items: clean.slice(0, 10),
            title
          };
        }
      }
      tracker?.record('tw-syndication', { status: res.status, message: 'no mediaDetails' });
    } catch (err) {
      tracker?.record('tw-syndication', err);
    }
    return null;
  })();

  const fromSiputzx = (async () => {
    try {
      const res = await http.get(`${PUBLIC_APIS.siputzxTwitter}?url=${encodeURIComponent(url)}`, { timeout: 7000 });
      const d = res.data?.data;
      const vid = d?.downloadLink || d?.video_hd || d?.video_sd || d?.video || d?.url;
      if (res.data?.status && vid && isSafeRemoteUrl(vid)) {
        return { success: true, source: 'siputzx-twitter', type: 'video', url: vid, title: d?.videoTitle || 'X Video', requiresBufferUpload: true };
      }
      tracker?.record('siputzx-twitter', { status: res.status, message: 'no media' });
    } catch (err) {
      tracker?.record('siputzx-twitter', err);
    }
    return null;
  })();

  return firstValidMedia([
    fromFx,
    fromVx,
    fromSyndication,
    fromSiputzx,
    fetchViaSiputzx9xBuddy(url, tracker, 'X Media'),
    fetchViaSiputzxSavefrom(url, tracker, 'X Media')
  ], 13000);
}

// ---------- 9 & 10. .lagu & .spotify (FULL ORIGINAL AUDIO ONLY — NO 30s PREVIEWS) ----------
function parseDurationSec(label) {
  const parts = String(label || '').trim().split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function collectYouTubeVideoRenderers(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) collectYouTubeVideoRenderers(item, out);
    return out;
  }
  if (node.videoRenderer && node.videoRenderer.videoId) {
    const vr = node.videoRenderer;
    const title = (vr.title?.runs || []).map((r) => r.text || '').join('') || vr.title?.simpleText || '';
    const channel = (vr.ownerText?.runs || vr.longBylineText?.runs || []).map((r) => r.text || '').join('');
    const durText = vr.lengthText?.simpleText || (vr.lengthText?.runs || []).map((r) => r.text || '').join('');
    const thumbs = vr.thumbnail?.thumbnails || [];
    out.push({
      videoId: vr.videoId,
      title,
      channel,
      durationSec: parseDurationSec(durText),
      thumbnailUrl: thumbs.length ? thumbs[thumbs.length - 1].url : ''
    });
    return out;
  }
  for (const val of Object.values(node)) {
    collectYouTubeVideoRenderers(val, out);
  }
  return out;
}

async function resolveOfficialSongMetadata(rawQuery) {
  const query = String(rawQuery || '').trim();
  if (!query) return null;
  const qLower = query.toLowerCase();
  const qTokens = qLower.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((t) => t.length >= 2);

  const idPromise = http.get(`https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=6&country=ID`, { timeout: 2800 });
  const usPromise = http.get(`https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=6&country=US`, { timeout: 2800 });
  const dzPromise = http.get(`https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=6`, { timeout: 2200 });

  // Return promptly once iTunes ID responds with candidates (wait at most 180ms extra for US/Deezer), hard cap 2400ms
  const raceSettled = await new Promise((resolve) => {
    let itunesIdRes = { status: 'rejected' };
    let itunesUsRes = { status: 'rejected' };
    let deezerRes = { status: 'rejected' };
    let done = false;
    let remaining = 3;
    let graceTimer = null;

    const finish = () => {
      if (done) return;
      done = true;
      if (graceTimer) clearTimeout(graceTimer);
      clearTimeout(hardTimer);
      resolve([itunesIdRes, itunesUsRes, deezerRes]);
    };

    const hardTimer = setTimeout(finish, 2400);
    const checkAll = () => { if (--remaining <= 0) finish(); };

    idPromise
      .then((v) => {
        itunesIdRes = { status: 'fulfilled', value: v };
        if (Array.isArray(v?.data?.results) && v.data.results.length > 0 && !graceTimer) {
          graceTimer = setTimeout(finish, 180);
        }
      })
      .catch(() => {})
      .finally(checkAll);

    usPromise
      .then((v) => { itunesUsRes = { status: 'fulfilled', value: v }; })
      .catch(() => {})
      .finally(checkAll);

    dzPromise
      .then((v) => { deezerRes = { status: 'fulfilled', value: v }; })
      .catch(() => {})
      .finally(checkAll);
  });

  const [itunesIdRes, itunesUsRes, deezerRes] = raceSettled;

  const candidates = [];
  const pushItunes = (res, sourceBonus = 0) => {
    if (res.status !== 'fulfilled') return;
    const rows = res.value.data?.results || [];
    for (let idx = 0; idx < rows.length; idx++) {
      const item = rows[idx];
      if (!item.trackName || !item.artistName) continue;
      candidates.push({
        trackName: String(item.trackName).trim(),
        artistName: String(item.artistName).trim(),
        durationSec: Math.round(Number(item.trackTimeMillis || 0) / 1000),
        artworkUrl: String(item.artworkUrl100 || '').replace(/100x100bb/i, '600x600bb'),
        rankBonus: Math.max(0, 20 - idx * 3) + sourceBonus
      });
    }
  };
  pushItunes(itunesIdRes, 4);
  pushItunes(itunesUsRes, 0);
  if (deezerRes.status === 'fulfilled') {
    const rows = deezerRes.value.data?.data || [];
    for (let idx = 0; idx < rows.length; idx++) {
      const item = rows[idx];
      if (!item.title || !item.artist?.name) continue;
      candidates.push({
        trackName: String(item.title).trim(),
        artistName: String(item.artist.name).trim(),
        durationSec: Number(item.duration || 0),
        artworkUrl: item.album?.cover_big || item.album?.cover_medium || '',
        rankBonus: Math.max(0, 18 - idx * 3)
      });
    }
  }
  if (candidates.length === 0) return null;

  // Count how often each artist appears across matching releases (original hits appear repeatedly across albums/singles)
  const artistFreq = new Map();
  for (const c of candidates) {
    const key = c.artistName.toLowerCase().trim();
    artistFreq.set(key, (artistFreq.get(key) || 0) + 1);
  }

  const badMods = [
    'karaoke', 'cover', 'remix', 'instrumental', 'ringtone', 'tribute', '8-bit',
    'slowed', 'sped up', 'parody', 'dj', 'koplo', 'funkot', 'breakbeat',
    'bootleg', 'jedag jedug', 'jj', 'version', 'tapi bukan', 'ai'
  ];
  const hasBadWord = (text, word) => {
    const esc = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`\\b${esc}\\b`, 'i').test(text);
  };

  let best = null;
  let bestScore = -1e9;
  for (const c of candidates) {
    const tLow = c.trackName.toLowerCase();
    const aLow = c.artistName.toLowerCase();
    const combined = `${tLow} ${aLow}`;
    const tWords = tLow.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
    let score = c.rankBonus || 0;
    let uniqueArtistHits = 0;
    let trackHits = 0;

    for (const tok of qTokens) {
      const inTitle = tLow.includes(tok);
      const inArtist = aLow.includes(tok);
      if (inTitle) { score += 22; trackHits++; }
      if (inArtist && !inTitle) { score += 32; uniqueArtistHits++; }
    }
    if (tLow === qLower) score += 50;
    if (uniqueArtistHits > 0 && trackHits > 0) score += 30;
    // Reward repeated official catalog appearances by the same artist
    const freq = artistFreq.get(aLow.trim()) || 1;
    if (freq > 1) score += Math.min(24, (freq - 1) * 12);
    score -= Math.max(0, tWords.length - trackHits) * 6;
    for (const mod of badMods) {
      if (hasBadWord(combined, mod) && !hasBadWord(qLower, mod)) score -= 85;
    }
    if (c.durationSec >= 90 && c.durationSec <= 480) score += 12;
    else if (c.durationSec > 0 && c.durationSec < 90) score -= 40;
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

function scoreSongCandidate(title, uploader, durationSec, sourceBonus, rawQuery, meta) {
  if (durationSec > 0 && durationSec < 45) return -1e9;
  const qLower = String(rawQuery || '').toLowerCase();
  if (durationSec > 660 && !/(full album|mix|hour|playlist|nonstop)/i.test(qLower)) return -1e9;

  const tLow = String(title || '').toLowerCase();
  const cLow = String(uploader || '').toLowerCase();
  const fullLow = `${tLow} ${cLow}`;
  const expectedTitle = meta ? meta.trackName.toLowerCase() : qLower;
  const expectedArtist = meta ? meta.artistName.toLowerCase() : '';
  const expectedDur = meta && meta.durationSec > 45 ? meta.durationSec : 0;

  const qWords = qLower.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length >= 2);
  const titleWords = expectedTitle.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length >= 2);
  const artistWords = expectedArtist.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length >= 2);

  let score = sourceBonus || 0;
  if (cLow.endsWith('- topic')) score += 45;
  if (cLow.includes('vevo') || cLow.includes('official')) score += 25;
  if (tLow.includes('official audio') || tLow.includes('provided to youtube')) score += 28;
  else if (tLow.includes('audio') || tLow.includes('lyric') || tLow.includes('lirik')) score += 10;

  let matchedTitleTokens = 0;
  for (const w of titleWords) {
    if (tLow.includes(w)) { score += 18; matchedTitleTokens++; }
  }
  if (titleWords.length > 0 && matchedTitleTokens === 0) score -= 90;

  for (const w of qWords) {
    if (fullLow.includes(w)) score += 10;
  }
  for (const w of artistWords) {
    if (fullLow.includes(w)) score += 24;
  }
  if (expectedDur > 0 && durationSec > 0) {
    const diff = Math.abs(durationSec - expectedDur);
    if (diff <= 8) score += 45;
    else if (diff <= 18) score += 25;
    else if (diff <= 30) score += 8;
    else if (diff > 35) score -= 85;
  }

  const badMods = [
    'cover', 'karaoke', 'instrumental', 'slowed', 'reverb', 'nightcore', 'sped up', 'speed up',
    'remix', 'mashup', 'mash up', 'live', 'parody', 'reaction', 'tiktok', 'tik tok', '8d',
    'ai cover', 'ai version', 'robot', 'lofi', 'lo-fi', 'demo', '1 hour', 'loop', 'shorts',
    'teaser', 'snippet', 'preview', 'piano', 'violin', 'guitar', 'dj', 'koplo', 'funkot',
    'breakbeat', 'bootleg', 'jedag jedug', 'jj'
  ];
  for (const mod of badMods) {
    const esc = mod.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\\b${esc}\\b`, 'i');
    if (re.test(fullLow) && !re.test(qLower)) score -= 120;
  }
  return score;
}

async function searchYouTubeSongCandidates(queries, rawQuery, meta) {
  const uniqueQ = [...new Set(queries.filter(Boolean))].slice(0, 2);
  const seen = new Set();
  const collected = [];
  const results = await Promise.allSettled(
    uniqueQ.map((q) =>
      http.post(
        'https://www.youtube.com/youtubei/v1/search?prettyPrint=false',
        {
          query: q,
          context: { client: { clientName: 'WEB', clientVersion: '2.20241126.01.00', hl: 'id', gl: 'ID' } }
        },
        { headers: { 'Content-Type': 'application/json' }, timeout: 3200 }
      )
    )
  );
  for (const r of results) {
    if (r.status !== 'fulfilled') continue;
    for (const item of collectYouTubeVideoRenderers(r.value.data)) {
      if (!item.videoId || seen.has(item.videoId)) continue;
      seen.add(item.videoId);
      collected.push(item);
    }
  }

  return collected
    .map((item) => ({
      ...item,
      score: scoreSongCandidate(item.title, item.channel, item.durationSec, item.channel.toLowerCase().endsWith('- topic') ? 20 : 0, rawQuery, meta)
    }))
    .filter((item) => item.score > -1e8)
    .sort((a, b) => b.score - a.score);
}

let _audiusHostCache = { url: '', expiresAt: 0 };
async function getAudiusHost() {
  if (_audiusHostCache.url && _audiusHostCache.expiresAt > Date.now()) return _audiusHostCache.url;
  try {
    const res = await http.get('https://api.audius.co', { timeout: 2500 });
    const picked = res.data?.data?.[0];
    if (picked && isSafeRemoteUrl(picked)) {
      _audiusHostCache = { url: picked, expiresAt: Date.now() + 6 * 60 * 60 * 1000 };
      return picked;
    }
  } catch (_) {}
  return 'https://discoveryprovider.audius.co';
}

async function fetchAudiusBestSong(queries, rawQuery, meta) {
  try {
    const host = await getAudiusHost();
    const seen = new Set();
    const items = [];
    for (const q of [...new Set(queries.filter(Boolean))].slice(0, 2)) {
      const sr = await http.get(`${host}/v1/tracks/search?query=${encodeURIComponent(q)}`, { timeout: 3200 }).catch(() => null);
      for (const t of (sr?.data?.data || [])) {
        if (!t || !t.id || seen.has(t.id)) continue;
        seen.add(t.id);
        const dur = Number(t.duration || 0);
        if (dur < 45) continue;
        const sc = scoreSongCandidate(t.title, t.user?.name || '', dur, 0, rawQuery, meta);
        items.push({ track: t, dur, score: sc });
      }
      if (items.some((x) => x.score >= 20)) break;
    }
    items.sort((a, b) => b.score - a.score);
    for (const best of items.slice(0, 2)) {
      if (best.score < 20) break;
      const streamUrl = `${host}/v1/tracks/${best.track.id}/stream`;
      const res = await axios.get(streamUrl, {
        responseType: 'arraybuffer',
        maxRedirects: 6,
        maxContentLength: SAFE_UPLOAD_MAX_BYTES,
        timeout: 16000
      }).catch(() => null);
      if (res && res.data && res.data.byteLength > 32768) {
        return {
          success: true,
          source: 'audius',
          type: 'audio',
          buffer: Buffer.from(res.data),
          contentType: String(res.headers?.['content-type'] || 'audio/mpeg').toLowerCase(),
          title: meta ? meta.trackName : best.track.title,
          artist: meta ? meta.artistName : (best.track.user?.name || 'Original Artist'),
          duration: best.dur || (meta ? meta.durationSec : 0) || 0,
          thumbnailUrl: meta?.artworkUrl || best.track.artwork?.['480x480'] || '',
          requiresBufferUpload: true
        };
      }
    }
  } catch (_) {}
  return null;
}

let _scClientIdCache = { id: '', expiresAt: 0 };
let _scClientIdInflight = null;
async function getSoundCloudClientId() {
  if (_scClientIdCache.id && _scClientIdCache.expiresAt > Date.now()) return _scClientIdCache.id;
  if (_scClientIdInflight) return _scClientIdInflight;
  _scClientIdInflight = (async () => {
    try {
      const home = await http.get('https://soundcloud.com/', { timeout: 3800, headers: { 'User-Agent': BROWSER_UA } });
      const scripts = [...String(home.data || '').matchAll(/https:\/\/a-v2\.sndcdn\.com\/assets\/[^"']+\.js/g)].map((m) => m[0]);
      const targets = scripts.slice(-6).reverse();
      if (targets.length === 0) return '';
      const found = await Promise.any(
        targets.map(async (sUrl) => {
          const js = await http.get(sUrl, { timeout: 3000 });
          const m = String(js?.data || '').match(/client_id:"([a-zA-Z0-9_-]{24,40})"/);
          if (m && m[1]) return m[1];
          throw new Error('no cid');
        })
      ).catch(() => '');
      if (found) {
        _scClientIdCache = { id: found, expiresAt: Date.now() + 12 * 60 * 60 * 1000 };
        return found;
      }
    } catch (_) {}
    return '';
  })().finally(() => {
    _scClientIdInflight = null;
  });
  return _scClientIdInflight;
}

async function fetchSoundCloudBestSong(queries, rawQuery, meta) {
  try {
    const cid = await getSoundCloudClientId();
    if (!cid) return null;
    const seen = new Set();
    const items = [];
    for (const q of [...new Set(queries.filter(Boolean))].slice(0, 2)) {
      const sr = await http.get('https://api-v2.soundcloud.com/search/tracks', {
        params: { q, client_id: cid, limit: 12 },
        timeout: 3500
      }).catch(() => null);
      for (const t of (sr?.data?.collection || [])) {
        if (!t || !t.id || seen.has(t.id) || t.policy !== 'ALLOW') continue;
        seen.add(t.id);
        const dur = Math.round(Number(t.duration || 0) / 1000);
        if (dur < 45) continue;
        const sc = scoreSongCandidate(t.title, t.user?.username || '', dur, t.user?.verified ? 15 : 0, rawQuery, meta);
        items.push({ track: t, dur, score: sc });
      }
      if (items.some((x) => x.score >= 20)) break;
    }
    items.sort((a, b) => b.score - a.score);
    for (const best of items.slice(0, 2)) {
      if (best.score < 20) break;
      const transcodings = best.track.media?.transcodings || [];
      const prog = transcodings.find((x) => x.format?.protocol === 'progressive' && String(x.format?.mime_type).includes('mpeg'));
      const aacHls = transcodings.find((x) => x.preset === 'aac_96k' || (x.format?.protocol === 'hls' && String(x.format?.mime_type).includes('mp4')));
      const chosen = prog || aacHls;
      if (!chosen) continue;

      const resolved = await http.get(chosen.url, {
        params: { client_id: cid, track_authorization: best.track.track_authorization },
        timeout: 3500
      }).catch(() => null);
      const streamUrl = resolved?.data?.url;
      if (!streamUrl || !isSafeRemoteUrl(streamUrl)) continue;

      if (chosen.format?.protocol === 'progressive') {
        const res = await axios.get(streamUrl, {
          responseType: 'arraybuffer',
          maxContentLength: SAFE_UPLOAD_MAX_BYTES,
          timeout: 12000
        }).catch(() => null);
        if (res && res.data && res.data.byteLength > 32768) {
          return {
            success: true,
            source: 'soundcloud',
            type: 'audio',
            buffer: Buffer.from(res.data),
            contentType: 'audio/mpeg',
            title: meta ? meta.trackName : best.track.title,
            artist: meta ? meta.artistName : (best.track.user?.username || 'Original Artist'),
            duration: best.dur || (meta ? meta.durationSec : 0) || 0,
            thumbnailUrl: meta?.artworkUrl || best.track.artwork_url || '',
            requiresBufferUpload: true
          };
        }
      } else {
        const m3u8Res = await http.get(streamUrl, { timeout: 3500 }).catch(() => null);
        const m3u8Text = String(m3u8Res?.data || '');
        const segUrls = [];
        const initMatch = m3u8Text.match(/#EXT-X-MAP:URI="([^"]+)"/);
        if (initMatch && initMatch[1] && isSafeRemoteUrl(initMatch[1])) segUrls.push(initMatch[1]);
        for (const line of m3u8Text.split(/\r?\n/)) {
          const l = line.trim();
          if (l.startsWith('http') && isSafeRemoteUrl(l)) segUrls.push(l);
        }
        if (segUrls.length === 0) continue;
        const chunks = [];
        let ok = true;
        for (let i = 0; i < segUrls.length; i += 24) {
          const batch = segUrls.slice(i, i + 24);
          const bufs = await Promise.all(
            batch.map((u) => axios.get(u, { responseType: 'arraybuffer', timeout: 4500 }).then((r) => Buffer.from(r.data)))
          ).catch(() => null);
          if (!bufs) { ok = false; break; }
          chunks.push(...bufs);
        }
        if (ok && chunks.length > 0) {
          const fullBuf = Buffer.concat(chunks);
          if (fullBuf.length > 32768 && fullBuf.length < SAFE_UPLOAD_MAX_BYTES) {
            return {
              success: true,
              source: 'soundcloud-hls',
              type: 'audio',
              buffer: fullBuf,
              contentType: 'audio/mp4',
              title: meta ? meta.trackName : best.track.title,
              artist: meta ? meta.artistName : (best.track.user?.username || 'Original Artist'),
              duration: best.dur || (meta ? meta.durationSec : 0) || 0,
              thumbnailUrl: meta?.artworkUrl || best.track.artwork_url || '',
              requiresBufferUpload: true
            };
          }
        }
      }
    }
  } catch (_) {}
  return null;
}

async function downloadSongByTitle(rawQuery, forcedMeta = null) {
  const query = String(rawQuery || '').trim();
  if (!query) return { success: false };

  const task = (async () => {
    // Warm SoundCloud client_id and Audius host in parallel with metadata lookup
    getSoundCloudClientId().catch(() => '');
    getAudiusHost().catch(() => '');

    const meta = forcedMeta || (await resolveOfficialSongMetadata(query).catch(() => null));
    const ytQueries = [];
    const altQueries = [];
    if (meta && meta.artistName && meta.trackName) {
      ytQueries.push(`${meta.artistName} - ${meta.trackName} official audio`);
      ytQueries.push(`${meta.trackName} ${meta.artistName} audio`);
      altQueries.push(`${meta.trackName} ${meta.artistName}`);
    }
    ytQueries.push(`${query} official audio`);
    altQueries.push(query);

    const ytRankedPromise = searchYouTubeSongCandidates(ytQueries, query, meta).catch(() => []);
    const scPromise = fetchSoundCloudBestSong(altQueries, query, meta).catch(() => null);
    const audiusPromise = fetchAudiusBestSong(altQueries, query, meta).catch(() => null);

    const ytDirectPromise = (async () => {
      const ranked = await ytRankedPromise;
      const cand = ranked.find((c) => c.score >= 20);
      if (!cand) return null;
      const ytAudio = await fetchYouTubeDirect(cand.videoId, true).catch(() => null);
      if (!ytAudio || !ytAudio.url) return null;
      const dl = await downloadUrlWithMeta(ytAudio.url, ytAudio.headers || {}, SAFE_UPLOAD_MAX_BYTES).catch(() => null);
      if (!dl || !dl.buffer || dl.buffer.length <= 32768) return null;
      return {
        success: true,
        source: ytAudio.source || 'yt-audio',
        type: 'audio',
        buffer: dl.buffer,
        contentType: dl.contentType || 'audio/mp4',
        title: meta ? meta.trackName : cand.title,
        artist: (meta ? meta.artistName : cand.channel.replace(/\s*-\s*Topic$/i, '').trim()) || 'Original Artist',
        duration: cand.durationSec || (meta ? meta.durationSec : 0) || 0,
        thumbnailUrl: meta?.artworkUrl || cand.thumbnailUrl || '',
        requiresBufferUpload: true
      };
    })();

    const fastWin = await firstValidMedia([scPromise, audiusPromise, ytDirectPromise], 6500);
    if (fastWin) return fastWin;

    const ytRanked = await ytRankedPromise;
    const cand = ytRanked.find((c) => !(c.durationSec > 0 && c.durationSec < 45));
    if (cand) {
      const notube = await fetchYouTubeViaNotube(cand.videoId, 'mp3').catch(() => null);
      if (notube && notube.url) {
        const dl = await downloadUrlWithMeta(notube.url, notube.headers || {}, SAFE_UPLOAD_MAX_BYTES).catch(() => null);
        if (dl && dl.buffer && dl.buffer.length > 32768) {
          return {
            success: true,
            source: 'notube-mp3',
            type: 'audio',
            buffer: dl.buffer,
            contentType: 'audio/mpeg',
            title: meta ? meta.trackName : cand.title,
            artist: (meta ? meta.artistName : cand.channel.replace(/\s*-\s*Topic$/i, '').trim()) || 'Original Artist',
            duration: cand.durationSec || (meta ? meta.durationSec : 0) || 0,
            thumbnailUrl: meta?.artworkUrl || cand.thumbnailUrl || '',
            requiresBufferUpload: true
          };
        }
      }
    }
    return { success: false, error: 'Lagu tidak ditemukan' };
  })();

  return withTimeout(task, EXTRACT_DEADLINE_MS, 'Pencarian lagu timeout').catch(() => ({
    success: false,
    timedOut: true
  }));
}

async function downloadSpotify(url, tracker = null) {
  let resolvedUrl = url;
  if (/spotify\.link|spoti\.fi/i.test(url)) {
    try {
      const r = await http.get(url, { headers: { 'User-Agent': BROWSER_UA }, timeout: 5500 });
      resolvedUrl = r.request?.res?.responseUrl || url;
    } catch (err) {
      tracker?.record('spotify-resolve', err);
    }
  }

  let trackTitle = '';
  let artistName = '';
  let artworkUrl = '';
  let durationSec = 0;

  const isPreviewUrl = (u) => /mp3-preview|p\.scdn\.co|previewUrl|preview_url/i.test(String(u || ''));

  const metaTask = (async () => {
    const [oeRes, pageRes] = await Promise.allSettled([
      http.get(`https://open.spotify.com/oembed?url=${encodeURIComponent(resolvedUrl)}`, { timeout: 5500 }),
      http.get(resolvedUrl, { headers: { 'User-Agent': CRAWLER_UA }, timeout: 5500 })
    ]);
    if (oeRes.status === 'fulfilled' && oeRes.value.data) {
      if (oeRes.value.data.title) trackTitle = String(oeRes.value.data.title).trim();
      if (oeRes.value.data.thumbnail_url) artworkUrl = String(oeRes.value.data.thumbnail_url).trim();
    }
    if (pageRes.status === 'fulfilled') {
      const html = String(pageRes.value.data || '');
      if (detectPrivateOrDeleted(pageRes.value.status, html.slice(0, 2000))) {
        tracker?.record('spotify-page', { status: pageRes.value.status, message: 'track not found', privateOrDeleted: true });
      }
      const rawTitle = (html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || '').replace(/\|\s*Spotify.*$/i, '').trim();
      const cleaned = decodeHtmlAttr(rawTitle);
      const m = cleaned.match(/^(.+?)\s*-\s*(?:song and lyrics by|Song, Lyrics, and Music Video by|single by|by)\s+(.+)$/i);
      if (m) {
        trackTitle = m[1].trim();
        artistName = m[2].trim();
      } else if (!trackTitle && cleaned) {
        trackTitle = cleaned;
      }
      if (!artworkUrl) {
        const ogImg = extractMetaTag(html, 'og:image');
        if (ogImg && isSafeRemoteUrl(ogImg)) artworkUrl = ogImg;
      }
      const durMeta = extractMetaTag(html, 'music:duration');
      if (durMeta && Number(durMeta) > 35) durationSec = Number(durMeta);
    }
  })().catch(() => {});

  const fromDavid = (async () => {
    try {
      const res = await http.get(`${PUBLIC_APIS.davidcyrilSpotify}?url=${encodeURIComponent(resolvedUrl)}`, { timeout: 8000 });
      const d = res.data?.result || res.data || {};
      const dlUrl = d.DownloadLink || d.downloadLink || d.download_url || d.download || d.url || d.audio;
      if (d.title && !trackTitle) trackTitle = String(d.title).trim();
      if ((d.artist || d.author) && !artistName) artistName = String(d.artist || d.author).trim();
      if (dlUrl && isSafeRemoteUrl(dlUrl) && !/spotify\.com/i.test(dlUrl) && !isPreviewUrl(dlUrl)) {
        return {
          success: true,
          source: 'davidcyril-spotify',
          type: 'audio',
          url: dlUrl,
          title: d.title || trackTitle || 'Spotify Track',
          artist: d.artist || d.author || artistName || 'Original Artist',
          thumbnailUrl: artworkUrl || d.thumbnail || '',
          duration: durationSec || 0,
          requiresBufferUpload: true
        };
      }
      tracker?.record('davidcyril-spotify', { status: res.status, message: 'no full audio link' });
    } catch (err) {
      tracker?.record('davidcyril-spotify', err);
    }
    return null;
  })();

  const fromSiputzx = (async () => {
    try {
      const res = await http.get(`${PUBLIC_APIS.siputzxSpotify}?url=${encodeURIComponent(resolvedUrl)}`, { timeout: 8000 });
      const d = res.data?.data;
      const dlUrl = d?.download || d?.url || d?.audio;
      if (d?.title && !trackTitle) trackTitle = String(d.title).trim();
      if ((d?.artis || d?.artist) && !artistName) artistName = String(d.artis || d.artist).trim();
      if (res.data?.status && dlUrl && isSafeRemoteUrl(dlUrl) && !isPreviewUrl(dlUrl)) {
        return {
          success: true,
          source: 'siputzx-spotify',
          type: 'audio',
          url: dlUrl,
          title: d?.title || trackTitle || 'Spotify Track',
          artist: d?.artis || d?.artist || artistName || 'Original Artist',
          thumbnailUrl: artworkUrl || d?.image || '',
          duration: durationSec || 0,
          requiresBufferUpload: true
        };
      }
      tracker?.record('siputzx-spotify', { status: res.status, message: 'no full audio link' });
    } catch (err) {
      tracker?.record('siputzx-spotify', err);
    }
    return null;
  })();

  const directHit = await firstValidMedia([fromDavid, fromSiputzx], 7500);
  if (directHit) return directHit;

  await withTimeout(metaTask, 4000, 'spotify meta timeout').catch(() => {});
  const searchQuery = [trackTitle, artistName].filter(Boolean).join(' ').trim();
  if (!searchQuery) {
    tracker?.record('spotify-meta', { status: 404, message: 'gagal membaca judul lagu Spotify' });
    return null;
  }

  const forcedMeta = trackTitle && artistName
    ? { trackName: trackTitle, artistName, durationSec, artworkUrl }
    : null;
  const fullSong = await downloadSongByTitle(searchQuery, forcedMeta);
  if (fullSong && fullSong.success) {
    return {
      ...fullSong,
      title: trackTitle || fullSong.title,
      artist: artistName || fullSong.artist,
      thumbnailUrl: artworkUrl || fullSong.thumbnailUrl || '',
      duration: fullSong.duration || durationSec || 0
    };
  }
  tracker?.record('spotify-full-fallback', { message: 'lagu full tidak ditemukan' });
  return null;
}

// ---------- Media download, HLS remux & FFmpeg size compression ----------
async function downloadUrlWithMeta(mediaUrl, extraHeaders = {}, maxBytes = SAFE_UPLOAD_MAX_BYTES, timeoutMs = 18000) {
  if (!isSafeRemoteUrl(mediaUrl)) throw new Error('URL media tidak valid');
  const res = await axios.get(mediaUrl, {
    responseType: 'arraybuffer',
    maxRedirects: 6,
    maxContentLength: maxBytes,
    maxBodyLength: maxBytes,
    timeout: timeoutMs,
    headers: { 'User-Agent': BROWSER_UA, ...extraHeaders },
    validateStatus: (s) => s >= 200 && s < 300
  });
  const finalUrl = res.request?.res?.responseUrl || mediaUrl;
  if (!isSafeRemoteUrl(finalUrl)) throw new Error('Redirect URL tidak diizinkan');
  const buffer = Buffer.from(res.data || []);
  if (!buffer.length) throw new Error('File media kosong');
  if (buffer.length > TELEGRAM_MAX_BYTES) {
    const err = new Error('Ukuran file melebihi 50 MB');
    err.httpStatus = 413;
    throw err;
  }
  const contentType = String(res.headers?.['content-type'] || '').toLowerCase();
  if (contentType.includes('text/html') && buffer.length < 150000) {
    throw new Error('Sumber mengembalikan halaman HTML, bukan file media');
  }
  return { buffer, contentType, size: buffer.length };
}

async function remuxHlsToMp4Buffer(hlsUrl) {
  if (!isSafeRemoteUrl(hlsUrl)) throw new Error('URL HLS tidak valid');
  const tmpDir = makeTempDir('sp_hls_');
  const outPath = path.join(tmpDir, 'video.mp4');
  try {
    try {
      await runFfmpeg(['-y', '-user_agent', BROWSER_UA, '-i', hlsUrl, '-c', 'copy', '-bsf:a', 'aac_adtstoasc', '-movflags', '+faststart', outPath], 20000);
    } catch (_) {
      await runFfmpeg(['-y', '-user_agent', BROWSER_UA, '-i', hlsUrl, '-c', 'copy', '-movflags', '+faststart', outPath], 20000).catch(() => {});
    }
    if (fs.existsSync(outPath) && fs.statSync(outPath).size > 2048) {
      return fs.readFileSync(outPath);
    }
    throw new Error('Gagal mengubah stream HLS ke MP4');
  } finally {
    cleanupDir(tmpDir);
  }
}

async function compressVideoUnderLimit(inputBuf, remainingMs = 18000) {
  if (!Buffer.isBuffer(inputBuf) || inputBuf.length <= SAFE_UPLOAD_MAX_BYTES) return inputBuf;
  if (remainingMs < 7000) return null;
  const dir = makeTempDir('sp_cmp_');
  try {
    const inPath = path.join(dir, 'in.mp4');
    fs.writeFileSync(inPath, inputBuf);
    const profiles = [
      { scale: 'scale=-2:480', crf: '31', audioBr: '96k' },
      { scale: 'scale=-2:360', crf: '34', audioBr: '64k' }
    ];
    for (const p of profiles) {
      const outPath = path.join(dir, `out_${p.crf}.mp4`);
      try {
        await runFfmpeg([
          '-y', '-i', inPath,
          '-vf', p.scale,
          '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', p.crf,
          '-c:a', 'aac', '-b:a', p.audioBr,
          '-movflags', '+faststart',
          outPath
        ], Math.min(18000, remainingMs));
        if (fs.existsSync(outPath)) {
          const stat = fs.statSync(outPath);
          if (stat.size > 4096 && stat.size <= COMPRESS_TARGET_BYTES) {
            console.log(`[DL:COMPRESS] Compressed ${(inputBuf.length / 1024 / 1024).toFixed(2)}MB -> ${(stat.size / 1024 / 1024).toFixed(2)}MB (${p.scale})`);
            return fs.readFileSync(outPath);
          }
        }
      } catch (_) {}
    }
    return null;
  } finally {
    cleanupDir(dir);
  }
}

async function prepareThumbJpeg(thumbnailUrl, maxSize = 320) {
  if (!thumbnailUrl || !isSafeRemoteUrl(thumbnailUrl)) return null;
  try {
    const res = await axios.get(thumbnailUrl, {
      responseType: 'arraybuffer',
      timeout: 2000,
      maxContentLength: 5 * 1024 * 1024,
      headers: { 'User-Agent': BROWSER_UA }
    });
    const raw = Buffer.from(res.data || []);
    if (raw.length < 512) return null;
    return await sharp(raw).resize(maxSize, maxSize, { fit: 'cover' }).jpeg({ quality: 82 }).toBuffer();
  } catch (_) {
    return null;
  }
}

// ---------- Direct HTTPS Telegram Bot API sender (fresh agent + 3 retries) ----------
function telegramJsonPost(token, method, payloadObj, timeoutMs = TELEGRAM_UPLOAD_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const bodyBuf = Buffer.from(JSON.stringify(payloadObj), 'utf8');
    const freshAgent = new https.Agent({ keepAlive: false, maxSockets: 1 });
    let settled = false;
    let timer = null;

    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try { freshAgent.destroy(); } catch (_) {}
      if (err) reject(err);
      else resolve(val);
    };

    const req = https.request(
      {
        hostname: 'api.telegram.org',
        port: 443,
        path: `/bot${token}/${method}`,
        method: 'POST',
        agent: freshAgent,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': String(bodyBuf.length),
          Connection: 'close'
        }
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let parsed = null;
          try { parsed = JSON.parse(raw); } catch (_) {}
          if (res.statusCode >= 200 && res.statusCode < 300 && parsed && parsed.ok) {
            return finish(null, parsed.result);
          }
          const desc = sanitizeErrorMessage((parsed && parsed.description) || `HTTP ${res.statusCode}`, token);
          const err = new Error(desc);
          err.httpStatus = res.statusCode;
          err.retryAfter = Number(parsed && parsed.parameters && parsed.parameters.retry_after) || 0;
          finish(err);
        });
        res.on('error', (err) => finish(err));
      }
    );

    timer = setTimeout(() => {
      const err = new Error(`${method} timeout`);
      err.code = 'ETIMEDOUT';
      try { req.destroy(err); } catch (_) {}
      finish(err);
    }, timeoutMs);

    req.on('error', (err) => finish(err));
    req.end(bodyBuf);
  });
}

function telegramMultipartPost(token, method, fields, files, timeoutMs = TELEGRAM_UPLOAD_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const boundary = `----SpiderizDL${crypto.randomBytes(10).toString('hex')}`;
    const chunks = [];
    for (const [k, v] of Object.entries(fields || {})) {
      if (v === undefined || v === null || v === '') continue;
      chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${String(v)}\r\n`, 'utf8'));
    }
    for (const f of (files || [])) {
      if (!f || !f.buffer || !f.buffer.length) continue;
      chunks.push(Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${f.field}"; filename="${f.filename}"\r\nContent-Type: ${f.contentType}\r\n\r\n`,
        'utf8'
      ));
      chunks.push(f.buffer);
      chunks.push(Buffer.from('\r\n', 'utf8'));
    }
    chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
    const bodyBuf = Buffer.concat(chunks);

    const freshAgent = new https.Agent({ keepAlive: false, maxSockets: 1 });
    let settled = false;
    let timer = null;

    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try { freshAgent.destroy(); } catch (_) {}
      if (err) reject(err);
      else resolve(val);
    };

    const req = https.request(
      {
        hostname: 'api.telegram.org',
        port: 443,
        path: `/bot${token}/${method}`,
        method: 'POST',
        agent: freshAgent,
        headers: {
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'Content-Length': String(bodyBuf.length),
          Connection: 'close'
        }
      },
      (res) => {
        const respChunks = [];
        res.on('data', (c) => respChunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(respChunks).toString('utf8');
          let parsed = null;
          try { parsed = JSON.parse(raw); } catch (_) {}
          if (res.statusCode >= 200 && res.statusCode < 300 && parsed && parsed.ok) {
            return finish(null, parsed.result);
          }
          const desc = sanitizeErrorMessage((parsed && parsed.description) || `HTTP ${res.statusCode}`, token);
          const err = new Error(desc);
          err.httpStatus = res.statusCode;
          err.retryAfter = Number(parsed && parsed.parameters && parsed.parameters.retry_after) || 0;
          finish(err);
        });
        res.on('error', (err) => finish(err));
      }
    );

    timer = setTimeout(() => {
      const err = new Error(`${method} timeout`);
      err.code = 'ETIMEDOUT';
      try { req.destroy(err); } catch (_) {}
      finish(err);
    }, timeoutMs);

    req.on('error', (err) => finish(err));
    req.end(bodyBuf);
  });
}

async function sendTelegramWithRetry(ctx, method, execFn) {
  const token = resolveBotToken(ctx);
  const maxAttempts = 1 + RETRY_DELAYS_MS.length;
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await execFn(token);
    } catch (err) {
      lastErr = err;
      const safe = sanitizeErrorMessage(err, token);
      if (err && err.httpStatus === 429 && attempt < maxAttempts) {
        const waitMs = Math.min(Math.max(1, err.retryAfter || 2) * 1000, 6000);
        console.warn(`[DL:TG] ${method} 429 retry after ${waitMs}ms`);
        await sleep(waitMs);
        continue;
      }
      if (isTransientNetworkError(err) && attempt < maxAttempts) {
        const delayMs = RETRY_DELAYS_MS[attempt - 1];
        console.warn(`[DL:TG] ${method} gagal (${safe}) attempt ${attempt}/${maxAttempts}, retry ${delayMs}ms`);
        await sleep(delayMs);
        continue;
      }
      throw new Error(safe);
    }
  }
  throw new Error(sanitizeErrorMessage(lastErr, token));
}

async function sendProcessingReply(ctx) {
  try {
    await sendTelegramWithRetry(ctx, 'sendMessage', (token) => {
      if (!token || !ctx?.chat?.id) return ctx.reply(DOWNLOAD_PROCESSING_TEXT);
      return telegramJsonPost(token, 'sendMessage', {
        chat_id: ctx.chat.id,
        text: DOWNLOAD_PROCESSING_TEXT
      }, 10000);
    });
  } catch (_) {
    await ctx.reply(DOWNLOAD_PROCESSING_TEXT).catch(() => {});
  }
}

async function sendSafeText(ctx, text, extra = {}) {
  try {
    const token = resolveBotToken(ctx);
    if (token && ctx?.chat?.id) {
      return await sendTelegramWithRetry(ctx, 'sendMessage', (tk) =>
        telegramJsonPost(tk, 'sendMessage', {
          chat_id: ctx.chat.id,
          text: String(text || ''),
          ...(extra.reply_markup ? { reply_markup: extra.reply_markup } : {}),
          ...(extra.disable_web_page_preview ? { link_preview_options: { is_disabled: true } } : {})
        }, 10000)
      );
    }
  } catch (_) {}
  return ctx.reply(String(text || ''), extra).catch(() => {});
}

// ---------- High-level Telegram media delivery (URL first, buffer fallback, album group) ----------
async function deliverSingleMedia(ctx, item, opts = {}) {
  const token = resolveBotToken(ctx);
  const chatId = ctx?.chat?.id;
  if (!chatId) throw new Error('Chat ID tidak ditemukan');

  const type = item.type || 'video';
  const caption = String(opts.caption || '').trim().slice(0, 1024);
  const replyMarkup = opts.replyMarkup || null;
  const replyMarkupJson = replyMarkup ? JSON.stringify(replyMarkup) : '';
  const duration = item.duration > 0 ? Math.round(item.duration) : 0;
  const extraHeaders = item.headers || {};
  const candidates = [item.url, ...(Array.isArray(item.fallbackUrls) ? item.fallbackUrls : [])].filter((u) => u && isSafeRemoteUrl(u));

  if (type === 'audio' && item.buffer) {
    const thumbBuf = await prepareThumbJpeg(item.thumbnailUrl, 320);
    const safeBase = `${item.artist || 'Audio'} - ${item.title || 'SPIDERIZ'}`.replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 68) || 'audio';
    const ct = String(item.contentType || '').toLowerCase();
    const ext = ct.includes('mpeg') ? 'mp3' : (ct.includes('ogg') ? 'ogg' : 'm4a');
    const mime = ext === 'mp3' ? 'audio/mpeg' : (ext === 'ogg' ? 'audio/ogg' : 'audio/mp4');
    console.log(`[DL:SEND] upload audio buffer ${(item.buffer.length / 1024 / 1024).toFixed(2)}MB (${ext})`);
    const files = [{ field: 'audio', filename: `${safeBase}.${ext}`, contentType: mime, buffer: item.buffer }];
    if (thumbBuf) files.push({ field: 'thumbnail', filename: 'thumb.jpg', contentType: 'image/jpeg', buffer: thumbBuf });
    return sendTelegramWithRetry(ctx, 'sendAudio', (tk) =>
      telegramMultipartPost(tk, 'sendAudio', {
        chat_id: chatId,
        caption,
        title: String(item.title || 'SPIDERIZ Audio').slice(0, 120),
        performer: String(item.artist || 'Original Artist').slice(0, 120),
        ...(duration > 0 ? { duration } : {}),
        ...(replyMarkupJson ? { reply_markup: replyMarkupJson } : {}),
        ...(thumbBuf ? { thumbnail: 'attach://thumbnail' } : {})
      }, files, 28000)
    );
  }

  // 1) Try direct remote URL first (zero Vercel RAM / upload overhead!)
  if (!item.requiresBufferUpload && !item.isHls && token) {
    for (const remoteUrl of candidates) {
      try {
        if (type === 'photo') {
          console.log('[DL:SEND] direct URL sendPhoto');
          return await sendTelegramWithRetry(ctx, 'sendPhoto', (tk) =>
            telegramJsonPost(tk, 'sendPhoto', {
              chat_id: chatId,
              photo: remoteUrl,
              ...(caption ? { caption } : {}),
              ...(replyMarkup ? { reply_markup: replyMarkup } : {})
            }, 15000)
          );
        }
        if (type === 'audio') {
          console.log('[DL:SEND] direct URL sendAudio');
          return await sendTelegramWithRetry(ctx, 'sendAudio', (tk) =>
            telegramJsonPost(tk, 'sendAudio', {
              chat_id: chatId,
              audio: remoteUrl,
              title: String(item.title || 'SPIDERIZ Audio').slice(0, 120),
              performer: String(item.artist || 'Original Artist').slice(0, 120),
              ...(duration > 0 ? { duration } : {}),
              ...(caption ? { caption } : {}),
              ...(replyMarkup ? { reply_markup: replyMarkup } : {})
            }, 18000)
          );
        }
        console.log('[DL:SEND] direct URL sendVideo');
        return await sendTelegramWithRetry(ctx, 'sendVideo', (tk) =>
          telegramJsonPost(tk, 'sendVideo', {
            chat_id: chatId,
            video: remoteUrl,
            supports_streaming: true,
            ...(duration > 0 ? { duration } : {}),
            ...(caption ? { caption } : {}),
            ...(replyMarkup ? { reply_markup: replyMarkup } : {})
          }, 20000)
        );
      } catch (directErr) {
        console.warn(`[DL:SEND] direct URL gagal (${sanitizeErrorMessage(directErr, token)}), fallback ke buffer upload`);
      }
    }
  }

  // 2) Buffer download + optional FFmpeg compress if > 48MB + multipart upload with 3 retries
  let lastErr = null;
  for (let i = 0; i < candidates.length; i++) {
    const remoteUrl = candidates[i];
    try {
      let buffer;
      let contentType = '';
      if (item.isHls) {
        buffer = await remuxHlsToMp4Buffer(remoteUrl);
        contentType = 'video/mp4';
      } else {
        // First try up to 48MB; if server reports > 48MB and this is the last video URL, try compressing
        const dl = await downloadUrlWithMeta(remoteUrl, extraHeaders, TELEGRAM_MAX_BYTES, 18000);
        buffer = dl.buffer;
        contentType = dl.contentType;
      }

      if (type === 'video' && buffer.length > SAFE_UPLOAD_MAX_BYTES) {
        if (i < candidates.length - 1) {
          console.warn(`[DL:SEND] video ${(buffer.length / 1024 / 1024).toFixed(2)}MB > 48MB, coba kualitas lebih rendah`);
          continue;
        }
        const compressed = await compressVideoUnderLimit(buffer, opts.remainingMs || 18000);
        if (!compressed) {
          const e = new Error('Ukuran video di atas 50 MB dan gagal dikompres dalam batas waktu');
          e.httpStatus = 413;
          throw e;
        }
        buffer = compressed;
      }

      const detectedType = type === 'audio'
        ? 'audio'
        : (contentType.startsWith('image/') ? 'photo' : (contentType.startsWith('audio/') ? 'audio' : (contentType.startsWith('video/') ? 'video' : type)));

      console.log(`[DL:SEND] buffer upload ${detectedType} ${(buffer.length / 1024 / 1024).toFixed(2)}MB`);

      if (detectedType === 'photo') {
        return await sendTelegramWithRetry(ctx, 'sendPhoto', (tk) =>
          telegramMultipartPost(tk, 'sendPhoto', {
            chat_id: chatId,
            ...(caption ? { caption } : {}),
            ...(replyMarkupJson ? { reply_markup: replyMarkupJson } : {})
          }, [{ field: 'photo', filename: 'photo.jpg', contentType: 'image/jpeg', buffer }], 20000)
        );
      }

      if (detectedType === 'audio') {
        const thumbBuf = await prepareThumbJpeg(item.thumbnailUrl, 320);
        const safeBase = `${item.artist || 'Audio'} - ${item.title || 'SPIDERIZ'}`.replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 68) || 'audio';
        const ext = contentType.includes('mpeg') ? 'mp3' : (contentType.includes('ogg') ? 'ogg' : 'm4a');
        const mime = ext === 'mp3' ? 'audio/mpeg' : (ext === 'ogg' ? 'audio/ogg' : 'audio/mp4');
        const files = [{ field: 'audio', filename: `${safeBase}.${ext}`, contentType: mime, buffer }];
        if (thumbBuf) files.push({ field: 'thumbnail', filename: 'thumb.jpg', contentType: 'image/jpeg', buffer: thumbBuf });
        return await sendTelegramWithRetry(ctx, 'sendAudio', (tk) =>
          telegramMultipartPost(tk, 'sendAudio', {
            chat_id: chatId,
            ...(caption ? { caption } : {}),
            title: String(item.title || 'SPIDERIZ Audio').slice(0, 120),
            performer: String(item.artist || 'Original Artist').slice(0, 120),
            ...(duration > 0 ? { duration } : {}),
            ...(replyMarkupJson ? { reply_markup: replyMarkupJson } : {}),
            ...(thumbBuf ? { thumbnail: 'attach://thumbnail' } : {})
          }, files, 28000)
        );
      }

      const thumbBuf = await prepareThumbJpeg(item.thumbnailUrl, 320);
      const files = [{ field: 'video', filename: 'video.mp4', contentType: 'video/mp4', buffer }];
      if (thumbBuf) files.push({ field: 'thumbnail', filename: 'thumb.jpg', contentType: 'image/jpeg', buffer: thumbBuf });
      return await sendTelegramWithRetry(ctx, 'sendVideo', (tk) =>
        telegramMultipartPost(tk, 'sendVideo', {
          chat_id: chatId,
          supports_streaming: 'true',
          ...(duration > 0 ? { duration } : {}),
          ...(caption ? { caption } : {}),
          ...(replyMarkupJson ? { reply_markup: replyMarkupJson } : {}),
          ...(thumbBuf ? { thumbnail: 'attach://thumbnail' } : {})
        }, files, 30000)
      );
    } catch (err) {
      lastErr = err;
      console.warn(`[DL:SEND] candidate #${i + 1} gagal (${sanitizeErrorMessage(err, token)})`);
    }
  }
  throw lastErr || new Error('Gagal mengirim media ke Telegram');
}

async function deliverAlbum(ctx, items, caption = '', headers = {}, requiresBuffer = false) {
  const clean = items.filter((it) => it && it.url && isSafeRemoteUrl(it.url)).slice(0, 10);
  if (clean.length === 0) throw new Error('Album kosong');
  if (clean.length === 1) return deliverSingleMedia(ctx, { ...clean[0], headers, requiresBufferUpload: requiresBuffer }, { caption });

  const chatId = ctx?.chat?.id;
  const token = resolveBotToken(ctx);

  // 1) Try direct URL sendMediaGroup first (fast & keeps carousel as true Telegram album!)
  if (!requiresBuffer && token) {
    try {
      const media = clean.map((it, idx) => ({
        type: it.type === 'video' ? 'video' : 'photo',
        media: it.url,
        ...(it.type === 'video' ? { supports_streaming: true } : {}),
        ...(idx === 0 && caption ? { caption: caption.slice(0, 1024) } : {})
      }));
      console.log(`[DL:SEND] direct URL sendMediaGroup (${media.length} items)`);
      return await sendTelegramWithRetry(ctx, 'sendMediaGroup', (tk) =>
        telegramJsonPost(tk, 'sendMediaGroup', { chat_id: chatId, media }, 22000)
      );
    } catch (err) {
      console.warn(`[DL:SEND] direct sendMediaGroup gagal (${sanitizeErrorMessage(err, token)}), coba upload buffer`);
    }
  }

  // 2) Buffer upload as sendMediaGroup
  if (token) {
    try {
      const files = [];
      const media = [];
      let totalBytes = 0;
      for (let idx = 0; idx < clean.length; idx++) {
        const it = clean[idx];
        const dl = await downloadUrlWithMeta(it.url, headers, 16 * 1024 * 1024, 10000);
        totalBytes += dl.size;
        if (totalBytes > SAFE_UPLOAD_MAX_BYTES) break;
        const field = `file${idx}`;
        const isVid = it.type === 'video' || dl.contentType.startsWith('video/');
        files.push({
          field,
          filename: isVid ? `media_${idx}.mp4` : `media_${idx}.jpg`,
          contentType: isVid ? 'video/mp4' : 'image/jpeg',
          buffer: dl.buffer
        });
        media.push({
          type: isVid ? 'video' : 'photo',
          media: `attach://${field}`,
          ...(isVid ? { supports_streaming: true } : {}),
          ...(idx === 0 && caption ? { caption: caption.slice(0, 1024) } : {})
        });
      }
      if (media.length >= 2) {
        console.log(`[DL:SEND] buffer sendMediaGroup (${media.length} items, ${(totalBytes / 1024 / 1024).toFixed(2)}MB)`);
        return await sendTelegramWithRetry(ctx, 'sendMediaGroup', (tk) =>
          telegramMultipartPost(tk, 'sendMediaGroup', { chat_id: chatId, media: JSON.stringify(media) }, files, 30000)
        );
      }
    } catch (err) {
      console.warn(`[DL:SEND] buffer sendMediaGroup gagal (${sanitizeErrorMessage(err, token)}), kirim satu per satu`);
    }
  }

  // 3) Final fallback: send items individually so user still gets the media
  let sentCount = 0;
  for (let i = 0; i < clean.length; i++) {
    try {
      await deliverSingleMedia(ctx, { ...clean[i], headers, requiresBufferUpload: requiresBuffer }, { caption: i === 0 ? caption : '' });
      sentCount++;
    } catch (_) {}
  }
  if (sentCount === 0) throw new Error('Gagal mengirim album ke Telegram');
}

// ---------- Core dispatcher ----------
async function downloadMedia(platform, rawUrl) {
  const valid = validatePlatformUrl(platform, rawUrl);
  if (!valid.ok) return { success: false, invalidUrl: true, error: valid.usage };
  const url = valid.url;
  const tracker = createAttemptTracker(platform);

  const runExtractor = async () => {
    if (platform === 'tiktok') return downloadTikTok(url, tracker);
    if (platform === 'instagram') return downloadInstagram(url, tracker);
    if (platform === 'pinterest') return downloadPinterest(url, tracker);
    if (platform === 'spotify') return downloadSpotify(url, tracker);
    if (platform === 'facebook') return downloadFacebook(url, tracker);
    if (platform === 'threads') return downloadThreads(url, tracker);
    if (platform === 'capcut') return downloadCapCut(url, tracker);
    if (platform === 'am') return downloadAlightMotion(url, tracker);
    if (platform === 'x') return downloadTwitterX(url, tracker);
    return null;
  };

  let res = null;
  try {
    res = await withTimeout(runExtractor(), EXTRACT_DEADLINE_MS, `${platform} extract timeout`);
  } catch (err) {
    tracker.record(`${platform}-deadline`, err);
  }

  if (res && res.success) {
    console.log(`[DL:${platform.toUpperCase()}] OK source=${res.source || '-'} type=${res.type || '-'}`);
    return res;
  }
  return tracker.buildFailure(`Semua sumber ${platform.toUpperCase()} sedang gagal merespon`);
}

async function handleDownloadCommand(ctx, rawCmd, argsText, hooks = {}) {
  const cmd = String(rawCmd || '').toLowerCase();
  const platform = COMMAND_ALIAS_MAP[cmd];
  if (!platform) return false;

  const userId = ctx?.from?.id || '-';
  const input = String(argsText || '').trim();
  const token = resolveBotToken(ctx);
  const deadlineAt = Date.now() + TOTAL_JOB_DEADLINE_MS;
  const remainingMs = () => Math.max(1000, deadlineAt - Date.now());
  let limitCharged = false;

  const refundIfCharged = () => {
    if (limitCharged && typeof hooks.refundLimit === 'function') {
      limitCharged = false;
      try { hooks.refundLimit(); } catch (_) {}
    }
  };

  try {
    console.log(`[DL] cmd=.${cmd} platform=${platform} user=${userId} received`);

    // 1. Strict validation BEFORE charging limit or replying processing
    if (platform === 'lagu') {
      if (!input) {
        await sendSafeText(ctx, 'Kirim judul & penyanyinya abangku, contoh: .lagu goyang dumang cita citata');
        return true;
      }
    } else {
      const check = validatePlatformUrl(platform, input);
      if (!check.ok) {
        await sendSafeText(ctx, check.usage);
        return true;
      }
      console.log(`[DL] cmd=.${cmd} platform=${platform} link valid`);
    }

    // 2. Limit check (if wired by bot/index.js)
    if (typeof hooks.checkAndUseLimit === 'function') {
      const lim = hooks.checkAndUseLimit();
      if (lim && !lim.ok) {
        await sendSafeText(ctx, lim.message || 'Maaf limit kamu sudah habis abangku.');
        return true;
      }
      limitCharged = true;
    }

    // 3. Mandatory immediate acknowledgment
    await sendProcessingReply(ctx);

    // 4. .lagu search & full original audio send
    if (platform === 'lagu') {
      const result = await withTimeout(downloadSongByTitle(input), Math.min(26000, remainingMs()), 'lagu timeout');
      if (!result || !result.success || (!result.buffer && !result.url)) {
        refundIfCharged();
        console.log(`[DL:LAGU] not found query="${input}"`);
        await sendSafeText(ctx, `Lagu "${input}" ga ketemu abangku, coba tulis judul + nama penyanyinya ya.`);
        return true;
      }
      const caption = `🎵 ${result.title || input} — ${result.artist || 'Original Artist'}\n\nSPIDERIZ BOT`;
      await withTimeout(deliverSingleMedia(ctx, result, { caption, remainingMs: remainingMs() }), remainingMs(), 'lagu send timeout');
      console.log(`[DL:LAGU] SENT "${result.title}" source=${result.source || '-'} dur=${result.duration || 0}s`);
      return true;
    }

    // 5. Link extraction
    const validUrl = validatePlatformUrl(platform, input).url;
    const result = await withTimeout(downloadMedia(platform, validUrl), Math.min(EXTRACT_DEADLINE_MS + 1000, remainingMs()), 'extract timeout');

    if (!result || !result.success) {
      refundIfCharged();
      if (result && result.privateOrDeleted) {
        console.log(`[DL:${platform.toUpperCase()}] FAIL private/deleted`);
        await sendSafeText(ctx, PRIVATE_OR_DELETED_TEXT);
        return true;
      }
      console.log(`[DL:${platform.toUpperCase()}] FAIL ${result?.debug || result?.error || 'unknown'}`);
      await sendSafeText(ctx, `Waduh gagal download .${cmd} abangku, semua sumber lagi sibuk atau gagal. Coba lagi sebentar ya.`);
      return true;
    }

    // 6. Special handling for Alight Motion (.am) template button
    let replyMarkup = null;
    if (platform === 'am') {
      const tplUrl = result.templateUrl || validUrl;
      if (isSafeRemoteUrl(tplUrl)) {
        replyMarkup = {
          inline_keyboard: [[{ text: '📥 Buka Template AM', url: tplUrl }]]
        };
      }
      if (result.type === 'template_link') {
        await sendSafeText(
          ctx,
          `✨ ${result.title || 'Template Alight Motion'}\n\nVideo preview tidak tersedia dari halaman template, langsung buka templatenya lewat tombol di bawah ya abangku.`,
          { reply_markup: replyMarkup, disable_web_page_preview: false }
        );
        console.log('[DL:AM] SENT template link button');
        return true;
      }
    }

    const baseCaption = result.title
      ? `${String(result.title).slice(0, 180)}\n\nSPIDERIZ BOT`
      : 'SPIDERIZ BOT';

    // 7. Send album (carousel / multi-photo / mixed) OR single media
    if ((result.type === 'photos' || result.type === 'mixed') && (Array.isArray(result.items) || Array.isArray(result.urls))) {
      const albumItems = Array.isArray(result.items) && result.items.length > 0
        ? result.items
        : result.urls.map((u) => ({ type: 'photo', url: u }));
      if (albumItems.length >= 2) {
        await withTimeout(
          deliverAlbum(ctx, albumItems, baseCaption, result.headers || {}, Boolean(result.requiresBufferUpload)),
          remainingMs(),
          'album send timeout'
        );
        console.log(`[DL:${platform.toUpperCase()}] SENT album (${albumItems.length} items)`);
        return true;
      }
      if (albumItems.length === 1) {
        await withTimeout(
          deliverSingleMedia(ctx, { ...albumItems[0], headers: result.headers, requiresBufferUpload: result.requiresBufferUpload }, { caption: baseCaption, replyMarkup, remainingMs: remainingMs() }),
          remainingMs(),
          'single send timeout'
        );
        console.log(`[DL:${platform.toUpperCase()}] SENT single item from album`);
        return true;
      }
    }

    await withTimeout(
      deliverSingleMedia(ctx, result, { caption: baseCaption, replyMarkup, remainingMs: remainingMs() }),
      remainingMs(),
      'media send timeout'
    );
    console.log(`[DL:${platform.toUpperCase()}] SENT type=${result.type} source=${result.source || '-'}`);
    return true;
  } catch (err) {
    refundIfCharged();
    const safeMsg = sanitizeErrorMessage(err, token);
    console.error(`[DL:${platform.toUpperCase()}] ERROR:`, safeMsg);
    if (err && (err.httpStatus === 413 || /50\s*MB|48\s*MB/i.test(safeMsg))) {
      await sendSafeText(ctx, `Waduh ukuran filenya kebesaran di atas batas kirim bot Telegram (50 MB) abangku, coba link video yang lebih pendek ya.`);
    } else if (/timeout/i.test(safeMsg)) {
      await sendSafeText(ctx, `Waduh proses .${cmd} keburu timeout abangku, server sumbernya lagi lambat. Coba ulangi lagi ya.`);
    } else {
      await sendSafeText(ctx, `Waduh gagal proses .${cmd} abangku (${safeMsg}), coba lagi atau pakai link lain ya.`);
    }
    return true;
  }
}

module.exports = {
  DOWNLOAD_COMMANDS,
  DOWNLOAD_PROCESSING_TEXT,
  PRIVATE_OR_DELETED_TEXT,
  COMMAND_ALIAS_MAP,
  PLATFORM_RULES,
  validatePlatformUrl,
  isSafeRemoteUrl,
  sanitizeErrorMessage,
  isTransientNetworkError,
  handleDownloadCommand,
  downloadMedia,
  downloadSongByTitle,
  downloadUrlWithMeta
};
