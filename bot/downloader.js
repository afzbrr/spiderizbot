const axios = require('axios');
const fs = require('fs');
const os = require('os');
const path = require('path');

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CRAWLER_UA = 'WhatsApp/2.23.20.0 A';
const YT_VR_UA = 'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip';

// Hardcoded public no-key / no-cookie downloader APIs (tanpa Env Var)
const PUBLIC_DL_APIS = {
  tikwm: 'https://www.tikwm.com/api/',
  siputzxSavefrom: 'https://api.siputzx.my.id/api/d/savefrom',
  siputzx9xBuddy: 'https://api.siputzx.my.id/api/d/9xbuddy',
  siputzxTiktokV2: 'https://api.siputzx.my.id/api/d/tiktok/v2',
  siputzxTwitter: 'https://api.siputzx.my.id/api/d/twitter',
  siputzxFacebook: 'https://api.siputzx.my.id/api/d/facebook',
  siputzxInstagram: 'https://api.siputzx.my.id/api/d/instagram',
  siputzxSssInstagram: 'https://api.siputzx.my.id/api/d/sssinstagram',
  siputzxPinterest: 'https://api.siputzx.my.id/api/d/pinterest',
  siputzxSpotify: 'https://api.siputzx.my.id/api/d/spotify',
  davidcyrilTiktok: 'https://apis.davidcyriltech.my.id/download/tiktok',
  davidcyrilYtmp4: 'https://apis.davidcyriltech.my.id/download/ytmp4',
  davidcyrilFacebook: 'https://apis.davidcyriltech.my.id/facebook',
  davidcyrilInstagram: 'https://apis.davidcyriltech.my.id/instagram',
  davidcyrilPinterest: 'https://apis.davidcyriltech.my.id/pinterest',
  davidcyrilSpotify: 'https://apis.davidcyriltech.my.id/spotifydl',
  davidcyrilCapcut: 'https://apis.davidcyriltech.my.id/capcut'
};

function ensureDownloaderTempDir(subName = '') {
  const dir = subName ? path.join(os.tmpdir(), 'spideriz_dl', subName) : path.join(os.tmpdir(), 'spideriz_dl');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const http = axios.create({
  timeout: 9000,
  maxRedirects: 8,
  headers: {
    'User-Agent': BROWSER_UA
  }
});

function firstValidMedia(tasks, timeoutMs = 12000) {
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

function serializeBodySnippet(data, maxLen = 220) {
  if (data == null) return '';
  if (Buffer.isBuffer(data)) {
    return data.toString('utf8', 0, Math.min(data.length, maxLen)).replace(/\s+/g, ' ').trim();
  }
  if (typeof data === 'object') {
    try {
      return JSON.stringify(data).slice(0, maxLen);
    } catch (_) {
      return String(data).slice(0, maxLen);
    }
  }
  return String(data).replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function extractAxiosErrorInfo(err) {
  const status = err?.response?.status || err?.httpStatus || null;
  const code = err?.code || '';
  const bodySnippet = err?.bodySnippet || serializeBodySnippet(err?.response?.data);
  const msg = String(err?.message || 'Unknown network error');
  return { status, code, message: msg, bodySnippet };
}

function detectMetaAuthExpired(status, bodyOrUrl = '') {
  const s = Number(status || 0);
  const txt = String(bodyOrUrl || '');
  if (/Page Not Found|Halaman Tidak Ditemukan|Sorry, this page isn&#39;t available|Sorry, this page isn't available/i.test(txt)) {
    return false;
  }
  if (s === 401) return true;
  if (s === 403 && /(login_required|checkpoint|challenge_required|accounts\/login|require_login|please log in|you must log in|fbcdn|cdninstagram|graphql)/i.test(txt)) {
    return true;
  }
  return /accounts\/login|login_required|checkpoint_required|challenge_required|"require_login":true|Please log in|You must log in to continue|login\.php\?next=/i.test(txt);
}

function createAttemptTracker(platform) {
  const attempts = [];
  let authExpired = false;
  let lastStatus = null;
  return {
    record(source, errOrInfo) {
      const info = errOrInfo instanceof Error
        ? extractAxiosErrorInfo(errOrInfo)
        : {
            status: errOrInfo?.status || null,
            code: errOrInfo?.code || '',
            message: String(errOrInfo?.message || 'No media found'),
            bodySnippet: serializeBodySnippet(errOrInfo?.bodySnippet || errOrInfo?.data)
          };
      if (info.status) lastStatus = info.status;
      if (errOrInfo?.authExpired || ((platform === 'instagram' || platform === 'facebook' || platform === 'threads') && detectMetaAuthExpired(info.status, `${info.message} ${info.bodySnippet}`))) {
        authExpired = true;
      }
      attempts.push({ source, ...info });
    },
    buildFailure(fallbackMsg = 'Media tidak ditemukan atau dibatasi') {
      const authHit = attempts.find(a => detectMetaAuthExpired(a.status, `${a.message} ${a.bodySnippet}`));
      const timeoutHit = attempts.find(a => /ECONNABORTED|ETIMEDOUT/i.test(String(a.code || '')) || /timeout/i.test(String(a.message || '')));
      const httpErrHit = attempts.find(a => Number(a.status) >= 400 && Number(a.status) !== 404);
      const nonOkHit = attempts.find(a => a.status && Number(a.status) !== 200 && Number(a.status) !== 404);
      const picked = authHit || timeoutHit || httpErrHit || nonOkHit || attempts[attempts.length - 1] || null;
      const summary = attempts
        .slice(0, 5)
        .map(a => `${a.source}:${a.status || a.code || 'ERR'}(${(a.message || '').slice(0, 60)})`)
        .join(' | ');
      return {
        success: false,
        platform,
        authExpired: Boolean(authExpired || authHit),
        status: picked?.status || lastStatus || null,
        code: picked?.code || '',
        error: picked?.message || fallbackMsg,
        responseBody: picked?.bodySnippet || '',
        debug: summary || fallbackMsg,
        attempts
      };
    }
  };
}

function normalizeUrl(rawUrl) {
  let u = String(rawUrl || '').trim();
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) {
    u = `https://${u}`;
  }
  return u;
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
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

function extractMetaTag(html, prop) {
  const s = String(html || '');
  const m1 = s.match(new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']+)["']`, 'i'));
  if (m1 && m1[1]) return decodeHtmlAttr(m1[1]);
  const m2 = s.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${prop}["']`, 'i'));
  if (m2 && m2[1]) return decodeHtmlAttr(m2[1]);
  return '';
}

function extractYouTubeId(url) {
  const m = String(url || '').match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?.*v=|shorts\/|embed\/|live\/)|music\.youtube\.com\/watch\?.*v=)([a-zA-Z0-9_-]{11})/);
  return m ? m[1] : null;
}

async function fetchYouTubeDirect(videoId, audioOnly = false) {
  if (!videoId) return null;
  const clients = [
    {
      client: { clientName: 'ANDROID_VR', clientVersion: '1.60.19', androidSdkVersion: 32, hl: 'en', gl: 'US' },
      ua: YT_VR_UA
    },
    {
      client: { clientName: 'ANDROID', clientVersion: '19.29.37', androidSdkVersion: 30, hl: 'en', gl: 'US' },
      ua: 'com.google.android.youtube/19.29.37 (Linux; U; Android 11) gzip'
    },
    {
      client: { clientName: 'IOS', clientVersion: '19.45.4', deviceModel: 'iPhone16,2', hl: 'en', gl: 'US' },
      ua: 'com.google.ios.youtube/19.45.4 (iPhone16,2; U; CPU iOS 17_5_1 like Mac OS X;)'
    },
    {
      client: {
        clientName: 'TVHTML5_SIMPLY_EMBEDDED_PLAYER',
        clientVersion: '2.0',
        hl: 'en',
        gl: 'US'
      },
      ua: BROWSER_UA,
      thirdParty: { embedUrl: 'https://www.youtube.com/' }
    }
  ];

  const results = await Promise.allSettled(
    clients.map(async (cfg) => {
      const payload = {
        videoId,
        context: {
          client: cfg.client,
          ...(cfg.thirdParty ? { thirdParty: cfg.thirdParty } : {})
        }
      };
      const res = await http.post(
        'https://www.youtube.com/youtubei/v1/player?prettyPrint=false',
        payload,
        { headers: { 'Content-Type': 'application/json', 'User-Agent': cfg.ua }, timeout: 5000 }
      );
      const data = res.data || {};
      if (data.playabilityStatus?.status && data.playabilityStatus.status !== 'OK') return null;
      const title = data.videoDetails?.title || 'YouTube Media';
      const sd = data.streamingData || {};

      if (audioOnly) {
        const audios = (sd.adaptiveFormats || [])
          .filter(f => f.url && f.mimeType && f.mimeType.startsWith('audio/'))
          .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
        const picked = audios.find(f => f.mimeType.includes('mp4a')) || audios[0];
        if (picked && picked.url) {
          return {
            success: true,
            type: 'audio',
            url: picked.url,
            fallbackUrls: audios.slice(1, 3).map(a => a.url),
            title,
            requiresBufferUpload: true,
            headers: { 'User-Agent': cfg.ua }
          };
        }
      }

      const maxBytes = 47 * 1024 * 1024;
      const allCombined = (sd.formats || [])
        .filter(f => f.url)
        .sort((a, b) => (b.height || 0) - (a.height || 0));
      const underLimit = allCombined.filter(f => !f.contentLength || Number(f.contentLength) <= maxBytes);
      const combined = underLimit.length > 0 ? [...underLimit, ...allCombined.filter(f => !underLimit.includes(f))] : allCombined;
      if (combined.length > 0) {
        return {
          success: true,
          type: 'video',
          url: combined[0].url,
          fallbackUrls: combined.slice(1, 3).map(f => f.url),
          title,
          requiresBufferUpload: true,
          headers: { 'User-Agent': cfg.ua }
        };
      }
      return null;
    })
  );

  for (const r of results) {
    if (r.status === 'fulfilled' && r.value) return r.value;
  }
  return null;
}

async function fetchYouTubeVideoViaNotube(videoId) {
  if (!videoId) return null;
  const ytUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const bases = ['https://s61.notube.net', 'https://s60.notube.net'];
  const tryBase = async (base) => {
    try {
      const wRes = await http.post(
        `${base}/recover_weight.php`,
        new URLSearchParams({ url: ytUrl, format: 'mp4', lang: 'en', subscribed: 'false' }).toString(),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://notube.net', Referer: 'https://notube.net/' }, timeout: 5000 }
      );
      const token = wRes.data && wRes.data.token;
      if (!token) return null;
      const fRes = await http.post(
        `${base}/recover_file.php`,
        new URLSearchParams({
          url: ytUrl,
          format: 'mp4',
          name_mp4: wRes.data.name_mp4 || 'video.mp4',
          lang: 'en',
          token,
          subscribed: 'false',
          playlist: 'false',
          adblock: 'false'
        }).toString(),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://notube.net', Referer: 'https://notube.net/' }, timeout: 9000 }
      );
      if (!fRes.data || (fRes.data.retour !== 'OK' && String(fRes.data).indexOf('OK') === -1)) return null;
      const dlPage = await http.get(`https://notube.net/en/download?token=${encodeURIComponent(token)}`, { headers: { 'User-Agent': BROWSER_UA }, timeout: 5000 });
      const m = String(dlPage.data || '').match(/https:\/\/s\d+\.notube\.net\/download\.php\?[^"'\s<>]+/);
      if (m && m[0]) {
        return {
          success: true,
          type: 'video',
          url: m[0],
          title: wRes.data.titre_mp4 || 'YouTube Video',
          requiresBufferUpload: true,
          headers: { 'User-Agent': BROWSER_UA, Referer: 'https://notube.net/' }
        };
      }
    } catch (_) {}
    return null;
  };
  return await firstValidMedia(bases.map((base) => tryBase(base)), 11000);
}

async function searchYouTubeVideoIds(query) {
  if (!query) return [];
  try {
    const res = await http.post(
      'https://www.youtube.com/youtubei/v1/search?prettyPrint=false',
      {
        query,
        context: {
          client: {
            clientName: 'WEB',
            clientVersion: '2.20241126.01.00',
            hl: 'en',
            gl: 'US'
          }
        }
      },
      { headers: { 'Content-Type': 'application/json' } }
    );
    const txt = JSON.stringify(res.data || {});
    const ids = new Set();
    for (const m of txt.matchAll(/"videoId":"([a-zA-Z0-9_-]{11})"/g)) {
      ids.add(m[1]);
      if (ids.size >= 5) break;
    }
    return [...ids];
  } catch (_) {
    return [];
  }
}

async function fetchViaSiputzxSavefrom(url, tracker = null, defaultTitle = 'Media Download') {
  try {
    const res = await http.get(`${PUBLIC_DL_APIS.siputzxSavefrom}?url=${encodeURIComponent(url)}`, { timeout: 11000 });
    const rows = Array.isArray(res.data?.data) ? res.data.data : [];
    if (!res.data?.status || rows.length === 0) {
      tracker?.record('siputzx-savefrom', { status: res.status, message: 'Empty savefrom response', bodySnippet: res.data });
      return null;
    }
    for (const row of rows) {
      if (row?.type === 'error') {
        tracker?.record('siputzx-savefrom', { status: res.status, message: row?.data?.html || 'Savefrom link error', bodySnippet: row?.data });
        continue;
      }
      const entries = Array.isArray(row?.data) ? row.data : [];
      for (const entry of entries) {
        const title = entry?.meta?.title || defaultTitle;
        const urlList = Array.isArray(entry?.url) ? entry.url : [];
        const playable = urlList.filter(u =>
          u &&
          u.url &&
          /^https?:\/\//i.test(u.url) &&
          !u.isConverterUI &&
          !/sf-converter\.com\/convert/i.test(u.url) &&
          !u.no_audio
        );
        const mp4s = playable
          .filter(u => String(u.ext || u.type || '').toLowerCase() === 'mp4' || /\.mp4(?:\?|$)/i.test(u.url))
          .sort((a, b) => (Number(b.qualityNumber || b.quality || (String(b.subname || '').toUpperCase() === 'HD' ? 720 : 360)) || 0) - (Number(a.qualityNumber || a.quality || (String(a.subname || '').toUpperCase() === 'HD' ? 720 : 360)) || 0));
        if (mp4s.length > 0) {
          return {
            success: true,
            type: 'video',
            url: mp4s[0].url,
            fallbackUrls: mp4s.slice(1, 3).map(x => x.url),
            title,
            requiresBufferUpload: true
          };
        }
        const directFallback = entry?.hd?.url || entry?.sd?.url || (typeof entry?.hd === 'string' ? entry.hd : '') || (typeof entry?.sd === 'string' ? entry.sd : '');
        if (directFallback && /^https?:\/\//i.test(directFallback)) {
          return {
            success: true,
            type: 'video',
            url: directFallback,
            title,
            requiresBufferUpload: true
          };
        }
        const imgs = playable.filter(u => /^(jpg|jpeg|png|webp)$/i.test(String(u.ext || u.type || '')) || /\.(jpg|jpeg|png|webp)(?:\?|$)/i.test(u.url));
        if (imgs.length === 1) {
          return { success: true, type: 'photo', url: imgs[0].url, title, requiresBufferUpload: true };
        }
        if (imgs.length > 1) {
          return { success: true, type: 'photos', urls: imgs.slice(0, 10).map(x => x.url), title, requiresBufferUpload: true };
        }
        const audios = playable.filter(u => /^(mp3|m4a|ogg)$/i.test(String(u.ext || u.type || '')));
        if (audios.length > 0) {
          return { success: true, type: 'audio', url: audios[0].url, title, requiresBufferUpload: true };
        }
      }
    }
    tracker?.record('siputzx-savefrom', { status: res.status, message: 'No direct playable URL in savefrom payload', bodySnippet: res.data });
  } catch (err) {
    tracker?.record('siputzx-savefrom', err);
  }
  return null;
}

async function fetchViaSiputzx9xBuddy(url, tracker = null, defaultTitle = 'Media Download') {
  try {
    const res = await http.get(`${PUBLIC_DL_APIS.siputzx9xBuddy}?url=${encodeURIComponent(url)}`, { timeout: 11000 });
    const d = res.data?.data;
    const formats = Array.isArray(d?.formats) ? d.formats : [];
    if (!res.data?.status || formats.length === 0) {
      tracker?.record('siputzx-9xbuddy', { status: res.status, message: 'Empty 9xbuddy formats', bodySnippet: res.data });
      return null;
    }
    const title = d.title || defaultTitle;
    const direct = formats
      .map(f => {
        const rawUrl = String(f?.url || '').startsWith('//') ? `https:${f.url}` : String(f?.url || '');
        return { ...f, resolvedUrl: rawUrl };
      })
      .filter(f => f && !f.external && /^https?:\/\//i.test(f.resolvedUrl));

    const mp4s = direct
      .filter(f => String(f.ext || f.type || '').toLowerCase() === 'mp4' || /\.mp4(?:\?|$)/i.test(f.resolvedUrl))
      .sort((a, b) => (parseInt(String(b.quality || '0'), 10) || 0) - (parseInt(String(a.quality || '0'), 10) || 0));
    if (mp4s.length > 0) {
      return {
        success: true,
        type: 'video',
        url: mp4s[0].resolvedUrl,
        fallbackUrls: mp4s.slice(1, 3).map(x => x.resolvedUrl),
        title,
        requiresBufferUpload: true
      };
    }

    const imgs = direct.filter(f => /^(jpg|jpeg|png|webp)$/i.test(String(f.ext || f.type || '')));
    if (imgs.length === 1) {
      return { success: true, type: 'photo', url: imgs[0].resolvedUrl, title, requiresBufferUpload: true };
    }
    if (imgs.length > 1) {
      return { success: true, type: 'photos', urls: imgs.slice(0, 10).map(x => x.resolvedUrl), title, requiresBufferUpload: true };
    }
    tracker?.record('siputzx-9xbuddy', { status: res.status, message: 'No direct playable URL in 9xbuddy formats', bodySnippet: res.data });
  } catch (err) {
    tracker?.record('siputzx-9xbuddy', err);
  }
  return null;
}

async function downloadTikTok(url, tracker = null) {
  const fromTikwm = (async () => {
    try {
      const res = await http.post(
        PUBLIC_DL_APIS.tikwm,
        new URLSearchParams({ url, hd: '1' }).toString(),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 6500 }
      );
      const data = res.data && res.data.data;
      if (data) {
        if (Array.isArray(data.images) && data.images.length > 0) {
          const imgs = data.images.slice(0, 10);
          return imgs.length === 1
            ? { success: true, type: 'photo', url: imgs[0], title: data.title || 'TikTok Photo' }
            : { success: true, type: 'photos', urls: imgs, title: data.title || 'TikTok Slide' };
        }
        const videoUrl = data.hdplay || data.play || data.wmplay;
        if (videoUrl) {
          return {
            success: true,
            type: 'video',
            url: videoUrl,
            audioUrl: data.music || null,
            title: data.title || 'TikTok Video'
          };
        }
      }
      tracker?.record('tikwm', { status: res.status, message: res.data?.msg || 'No TikTok media returned', bodySnippet: res.data });
    } catch (err) {
      tracker?.record('tikwm', err);
    }
    return null;
  })();

  const fromSiputzx = (async () => {
    try {
      const sRes = await http.get(`${PUBLIC_DL_APIS.siputzxTiktokV2}?url=${encodeURIComponent(url)}`, { timeout: 6500 });
      const d = sRes.data?.data;
      if (sRes.data?.status && d) {
        const imgs = Array.isArray(d.images) ? d.images.filter(Boolean) : [];
        if (imgs.length === 1) return { success: true, type: 'photo', url: imgs[0], title: d.title || 'TikTok Photo' };
        if (imgs.length > 1) return { success: true, type: 'photos', urls: imgs.slice(0, 10), title: d.title || 'TikTok Slide' };
        const vid = d.download?.hd || d.download?.nowm || d.download?.video?.[0] || d.play || d.video;
        if (vid && /^https?:\/\//i.test(vid)) {
          return { success: true, type: 'video', url: vid, title: d.title || 'TikTok Video' };
        }
      }
      tracker?.record('siputzx-tiktok-v2', { status: sRes.status, message: 'No TikTok media', bodySnippet: sRes.data });
    } catch (err) {
      tracker?.record('siputzx-tiktok-v2', err);
    }
    return null;
  })();

  const fromDavid = (async () => {
    try {
      const dcRes = await http.get(`${PUBLIC_DL_APIS.davidcyrilTiktok}?url=${encodeURIComponent(url)}`, { timeout: 6500 });
      const vid = dcRes.data?.result?.video || dcRes.data?.result?.hd || dcRes.data?.result?.nowm;
      if (dcRes.data?.success && vid && /^https?:\/\//i.test(vid)) {
        return { success: true, type: 'video', url: vid, title: dcRes.data?.result?.title || 'TikTok Video' };
      }
      tracker?.record('davidcyril-tiktok', { status: dcRes.status, message: dcRes.data?.message || 'No TikTok media', bodySnippet: dcRes.data });
    } catch (err) {
      tracker?.record('davidcyril-tiktok', err);
    }
    return null;
  })();

  const fromHtml = (async () => {
    try {
      const res = await http.get(url, { headers: { 'User-Agent': BROWSER_UA }, timeout: 6500 });
      const html = String(res.data || '');
      const m = html.match(/"playAddr":"([^"]+)"/) || html.match(/"downloadAddr":"([^"]+)"/);
      if (m && m[1]) {
        return {
          success: true,
          type: 'video',
          url: unescapeJsonUrl(m[1]),
          title: 'TikTok Video',
          requiresBufferUpload: true
        };
      }
      tracker?.record('tiktok-html', { status: res.status, message: 'No playAddr found in HTML' });
    } catch (err) {
      tracker?.record('tiktok-html', err);
    }
    return null;
  })();

  return await firstValidMedia([fromTikwm, fromSiputzx, fromDavid, fromHtml], 10500);
}

async function downloadTwitterX(url, tracker = null) {
  const m = String(url).match(/(?:twitter\.com|x\.com|fxtwitter\.com|vxtwitter\.com)\/([^/?#]+)\/status\/(\d+)/i);
  const idOnly = m ? m[2] : (String(url).match(/status\/(\d+)/i)?.[1] || '');
  const user = m ? m[1] : 'i';
  if (!idOnly) {
    tracker?.record('x-parse', { status: 400, message: 'ID status X/Twitter tidak ditemukan di link' });
    return null;
  }

  const fromFx = (async () => {
    try {
      const res = await http.get(`https://api.fxtwitter.com/${user}/status/${idOnly}`, { timeout: 6500 });
      const tweet = res.data && res.data.tweet;
      if (tweet && tweet.media && Array.isArray(tweet.media.all) && tweet.media.all.length > 0) {
        const items = tweet.media.all
          .map(item => {
            if ((item.type === 'video' || item.type === 'gif') && item.url) return { type: 'video', url: item.url };
            if (item.type === 'photo' && item.url) return { type: 'photo', url: item.url };
            return null;
          })
          .filter(Boolean);
        const hasVideo = items.some(i => i.type === 'video');
        const hasPhoto = items.some(i => i.type === 'photo');
        const title = (tweet.text || 'X Media').slice(0, 120);
        if (hasVideo && hasPhoto) return { success: true, type: 'mixed', items: items.slice(0, 10), title };
        if (hasVideo) {
          return items.length === 1
            ? { success: true, type: 'video', url: items[0].url, title }
            : { success: true, type: 'mixed', items: items.slice(0, 10), title };
        }
        if (items.length > 1) return { success: true, type: 'photos', urls: items.map(i => i.url).slice(0, 10), title };
        if (items.length === 1) return { success: true, type: 'photo', url: items[0].url, title };
      }
      tracker?.record('fxtwitter', { status: res.status, message: res.data?.message || 'Tweet tidak memiliki media', bodySnippet: res.data });
    } catch (err) {
      tracker?.record('fxtwitter', err);
    }
    return null;
  })();

  const fromVx = (async () => {
    try {
      const res = await http.get(`https://api.vxtwitter.com/${user}/status/${idOnly}`, { timeout: 6500 });
      const media = res.data && res.data.media_extended;
      if (Array.isArray(media) && media.length > 0) {
        const vid = media.find(x => (x.type === 'video' || x.type === 'gif') && x.url);
        const imgs = media.filter(x => x.type === 'image' && x.url).map(x => x.url);
        const title = (res.data.text || 'X Media').slice(0, 120);
        if (vid && imgs.length > 0) {
          const items = media
            .map(x => ((x.type === 'video' || x.type === 'gif') && x.url ? { type: 'video', url: x.url } : (x.type === 'image' && x.url ? { type: 'photo', url: x.url } : null)))
            .filter(Boolean);
          return { success: true, type: 'mixed', items: items.slice(0, 10), title };
        }
        if (vid) return { success: true, type: 'video', url: vid.url, title };
        if (imgs.length > 1) return { success: true, type: 'photos', urls: imgs.slice(0, 10), title };
        if (imgs.length === 1) return { success: true, type: 'photo', url: imgs[0], title };
      }
      tracker?.record('vxtwitter', { status: res.status, message: 'No media_extended', bodySnippet: res.data });
    } catch (err) {
      tracker?.record('vxtwitter', err);
    }
    return null;
  })();

  const fromSyndication = (async () => {
    try {
      const token = ((Number(idOnly) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
      const synRes = await http.get(`https://cdn.syndication.twimg.com/tweet-result?id=${idOnly}&token=${token}`, {
        headers: { 'User-Agent': BROWSER_UA },
        timeout: 6500
      });
      const tw = synRes.data;
      if (tw && Array.isArray(tw.mediaDetails) && tw.mediaDetails.length > 0) {
        const items = [];
        for (const mItem of tw.mediaDetails) {
          if ((mItem.type === 'video' || mItem.type === 'animated_gif') && mItem.video_info?.variants) {
            const mp4s = mItem.video_info.variants
              .filter(v => v.content_type === 'video/mp4' && v.url)
              .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
            if (mp4s[0]) items.push({ type: 'video', url: mp4s[0].url });
          } else if (mItem.media_url_https) {
            items.push({ type: 'photo', url: mItem.media_url_https });
          }
        }
        const title = (tw.text || 'X Media').slice(0, 120);
        if (items.length === 1) return { success: true, type: items[0].type, url: items[0].url, title };
        if (items.length > 1) {
          if (items.every(i => i.type === 'photo')) return { success: true, type: 'photos', urls: items.map(i => i.url).slice(0, 10), title };
          return { success: true, type: 'mixed', items: items.slice(0, 10), title };
        }
      }
      tracker?.record('tw-syndication', { status: synRes.status, message: 'No mediaDetails', bodySnippet: synRes.data });
    } catch (err) {
      tracker?.record('tw-syndication', err);
    }
    return null;
  })();

  const fromSiputzxTwitter = (async () => {
    try {
      const spRes = await http.get(`${PUBLIC_DL_APIS.siputzxTwitter}?url=${encodeURIComponent(url)}`, { timeout: 6500 });
      const d = spRes.data?.data;
      const vid = d?.downloadLink || d?.video_hd || d?.video_sd || d?.video || d?.url;
      if (spRes.data?.status && vid && /^https?:\/\//i.test(vid)) {
        return { success: true, type: 'video', url: vid, title: d?.videoTitle || 'X Video', requiresBufferUpload: true };
      }
      tracker?.record('siputzx-twitter', { status: spRes.status, message: spRes.data?.error || 'No media in siputzx-twitter', bodySnippet: spRes.data });
    } catch (err) {
      tracker?.record('siputzx-twitter', err);
    }
    return null;
  })();

  return await firstValidMedia([
    fromFx,
    fromVx,
    fromSyndication,
    fromSiputzxTwitter,
    fetchViaSiputzx9xBuddy(url, tracker, 'X Media'),
    fetchViaSiputzxSavefrom(url, tracker, 'X Media')
  ], 11000);
}

function pickPinterestVideoFromList(vList) {
  if (!vList || typeof vList !== 'object') return null;
  const entries = Object.values(vList).filter(v => v && v.url && /^https?:\/\//i.test(v.url));
  const mp4s = entries
    .filter(v => /\.mp4(?:\?|$)/i.test(v.url))
    .sort((a, b) => ((b.width || 0) * (b.height || 0)) - ((a.width || 0) * (a.height || 0)));
  if (mp4s.length > 0) {
    return { url: mp4s[0].url, isHls: false };
  }
  const hls = entries
    .filter(v => /\.m3u8(?:\?|$)/i.test(v.url))
    .sort((a, b) => ((b.width || 0) * (b.height || 0)) - ((a.width || 0) * (a.height || 0)));
  if (hls.length > 0) {
    return { url: hls[0].url, isHls: true };
  }
  return null;
}

let pinterestCookieCache = { cookie: '', csrf: '', expiresAt: 0 };
async function getPinterestSessionCookies(forceRefresh = false) {
  if (!forceRefresh && pinterestCookieCache.cookie && pinterestCookieCache.expiresAt > Date.now()) {
    return pinterestCookieCache;
  }
  try {
    const home = await http.get('https://www.pinterest.com/', {
      headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html,application/xhtml+xml' },
      timeout: 5500
    });
    const setCookies = (home.headers['set-cookie'] || []).map(c => c.split(';')[0]).join('; ');
    const csrf = setCookies.match(/csrftoken=([^;]+)/)?.[1] || '';
    pinterestCookieCache = {
      cookie: setCookies,
      csrf,
      expiresAt: Date.now() + 10 * 60 * 1000
    };
    return pinterestCookieCache;
  } catch (_) {
    return { cookie: '', csrf: '' };
  }
}

async function fetchPinterestPinJson(pinId) {
  if (!pinId) return null;
  const sourcePath = `/pin/${pinId}/`;
  const dataParam = JSON.stringify({ options: { id: String(pinId), field_set_key: 'unauth_react_main_pin' } });
  const endpoint = `https://www.pinterest.com/resource/PinResource/get/?source_url=${encodeURIComponent(sourcePath)}&data=${encodeURIComponent(dataParam)}`;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const headers = {
        'User-Agent': BROWSER_UA,
        'X-Requested-With': 'XMLHttpRequest',
        'X-Pinterest-AppState': 'active',
        'X-Pinterest-Source-Url': sourcePath,
        'X-Pinterest-PWS-Handler': 'www/pin/[id].js',
        Referer: `https://www.pinterest.com${sourcePath}`
      };
      if (attempt === 1) {
        const sess = await getPinterestSessionCookies(true);
        if (sess.cookie) headers.Cookie = sess.cookie;
        if (sess.csrf) headers['X-CSRFToken'] = sess.csrf;
      }
      const res = await http.get(endpoint, { headers, timeout: 6000 });
      const pd = res.data?.resource_response?.data;
      if (pd && pd.id) return pd;
    } catch (err) {
      if (attempt === 0 && err.response?.status === 403) continue;
    }
  }
  return null;
}

async function downloadPinterest(url, tracker = null) {
  let resolvedUrl = url;
  let pinId = (resolvedUrl.match(/\/pin\/(\d+)/) || [])[1] || '';
  let cachedHtml = '';

  // Resolve short links like pin.it/xxx to canonical /pin/<id>/
  if (!pinId) {
    try {
      const res = await http.get(url, {
        headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html,application/xhtml+xml' },
        timeout: 5500
      });
      cachedHtml = String(res.data || '');
      resolvedUrl = res.request?.res?.responseUrl || url;
      const canon = cachedHtml.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i)?.[1] || extractMetaTag(cachedHtml, 'og:url');
      pinId = (resolvedUrl.match(/\/pin\/(\d+)/) || [])[1] || ((canon || '').match(/\/pin\/(\d+)/) || [])[1] || '';
    } catch (err) {
      tracker?.record('pin-shortlink', err);
    }
  }

  const fromPinResource = (async () => {
    if (!pinId) return null;
    try {
      const pin = await fetchPinterestPinJson(pinId);
      if (pin) {
        const title = pin.title || pin.grid_title || pin.seo_title || 'Pinterest Media';

        const mainVid = pickPinterestVideoFromList(pin.videos?.video_list);
        if (mainVid) {
          return {
            success: true,
            type: 'video',
            url: mainVid.url,
            isHls: mainVid.isHls,
            title,
            requiresBufferUpload: true
          };
        }

        if (Array.isArray(pin.story_pin_data?.pages) && pin.story_pin_data.pages.length > 0) {
          const items = [];
          for (const page of pin.story_pin_data.pages) {
            for (const block of (page.blocks || [])) {
              const vPicked = pickPinterestVideoFromList(block.video?.video_list);
              if (vPicked) {
                items.push({ type: 'video', url: vPicked.url, isHls: vPicked.isHls });
                continue;
              }
              const imgUrl = block.image?.images?.originals?.url || block.image?.images?.['736x']?.url;
              if (imgUrl && !items.some(i => i.url === imgUrl)) {
                items.push({ type: 'photo', url: imgUrl });
              }
            }
          }
          const vids = items.filter(i => i.type === 'video');
          if (vids.length === 1 && items.length === 1) {
            return { success: true, type: 'video', url: vids[0].url, isHls: vids[0].isHls, title, requiresBufferUpload: true };
          }
          if (vids.length > 0) {
            return { success: true, type: 'mixed', items: items.slice(0, 10), title, requiresBufferUpload: true };
          }
          const photos = items.filter(i => i.type === 'photo').map(i => i.url);
          if (photos.length === 1) return { success: true, type: 'photo', url: photos[0], title };
          if (photos.length > 1) return { success: true, type: 'photos', urls: photos.slice(0, 10), title };
        }

        if (Array.isArray(pin.carousel_data?.carousel_slots) && pin.carousel_data.carousel_slots.length > 0) {
          const urls = pin.carousel_data.carousel_slots
            .map(s => s.images?.orig?.url || s.images?.['736x']?.url || s.images?.['564x']?.url)
            .filter(Boolean);
          if (urls.length === 1) return { success: true, type: 'photo', url: urls[0], title };
          if (urls.length > 1) return { success: true, type: 'photos', urls: urls.slice(0, 10), title };
        }

        if (pin.is_video || pin.is_playable) {
          const embedSrc = pin.embed?.src;
          if (embedSrc && /\.mp4/i.test(embedSrc)) {
            return { success: true, type: 'video', url: embedSrc, title };
          }
        } else {
          const origImg = pin.images?.orig?.url || pin.images?.['736x']?.url || pin.images?.['564x']?.url;
          if (origImg) {
            return { success: true, type: 'photo', url: origImg, title };
          }
        }
      } else {
        tracker?.record('pin-resource', { message: 'PinResource JSON returned empty' });
      }
    } catch (err) {
      tracker?.record('pin-resource', err);
    }
    return null;
  })();

  const fromHtml = async (ua) => {
    try {
      const html = (ua === BROWSER_UA && cachedHtml)
        ? cachedHtml
        : String((await http.get(resolvedUrl, { headers: { 'User-Agent': ua, 'Accept-Language': 'en-US,en;q=0.9' }, timeout: 6500 })).data || '');
      const unesc = html.replace(/\\u002F/gi, '/').replace(/\\\//g, '/');

      const ogVid = extractMetaTag(html, 'og:video:secure_url') || extractMetaTag(html, 'og:video');
      if (ogVid && /^https?:\/\//i.test(ogVid)) {
        return { success: true, type: 'video', url: ogVid, title: extractMetaTag(html, 'og:title') || 'Pinterest Video', requiresBufferUpload: true };
      }

      const directMp4 = unesc.match(/https:\/\/v\d*\.pinimg\.com\/videos\/[^\s"'<>\\]+\.mp4/i);
      if (directMp4 && directMp4[0]) {
        return { success: true, type: 'video', url: directMp4[0], title: extractMetaTag(html, 'og:title') || 'Pinterest Video', requiresBufferUpload: true };
      }

      const directHls = unesc.match(/https:\/\/v\d*\.pinimg\.com\/videos\/[^\s"'<>\\]+\.m3u8/i);
      if (directHls && directHls[0]) {
        return { success: true, type: 'video', url: directHls[0], isHls: true, title: extractMetaTag(html, 'og:title') || 'Pinterest Video', requiresBufferUpload: true };
      }

      const pwsMatch = html.match(/<script[^>]+id="__PWS_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
      if (pwsMatch && pwsMatch[1]) {
        try {
          const parsed = JSON.parse(pwsMatch[1]);
          const pinsObj = parsed?.props?.initialReduxState?.pins || {};
          const pin = (pinId && pinsObj[pinId]) || Object.values(pinsObj)[0];
          if (pin) {
            const picked = pickPinterestVideoFromList(pin.videos?.video_list || pin.story_pin_data?.pages?.[0]?.blocks?.[0]?.video?.video_list);
            if (picked) {
              return { success: true, type: 'video', url: picked.url, isHls: picked.isHls, title: pin.title || 'Pinterest Video', requiresBufferUpload: true };
            }
            if (!pin.is_video && !pin.is_playable) {
              const origUrl = pin.images?.orig?.url || pin.images?.['736x']?.url;
              if (origUrl) return { success: true, type: 'photo', url: origUrl, title: pin.title || 'Pinterest Image' };
            }
          }
        } catch (_) {}
      }

      const htmlNoStyle = unesc.replace(/<style[\s\S]*?<\/style>/gi, '');
      const hasVideoMarkers = /"is_video":true|"video_list":\{|v\.pinimg\.com\/videos/i.test(htmlNoStyle);
      if (hasVideoMarkers) {
        return null;
      }

      const ogImg = extractMetaTag(html, 'og:image');
      if (ogImg) {
        return {
          success: true,
          type: 'photo',
          url: ogImg.replace(/\/(?:236x|474x|564x|736x)\//, '/originals/'),
          title: extractMetaTag(html, 'og:title') || 'Pinterest Image'
        };
      }
      const origImg = htmlNoStyle.match(/https:\/\/i\.pinimg\.com\/originals\/[^\s"'\\<>]+\.(?:jpg|jpeg|png|webp)/i);
      if (origImg && origImg[0]) {
        return { success: true, type: 'photo', url: origImg[0], title: 'Pinterest Image' };
      }
      tracker?.record('pin-html', { message: 'No media found in Pinterest HTML' });
    } catch (err) {
      tracker?.record('pin-html', err);
    }
    return null;
  };

  const fromDavid = (async () => {
    try {
      const dcPin = await http.get(`${PUBLIC_DL_APIS.davidcyrilPinterest}?url=${encodeURIComponent(resolvedUrl)}`, { timeout: 7000 });
      const dUrl = dcPin.data?.result?.url || dcPin.data?.result?.video || dcPin.data?.result?.image;
      if (dcPin.data?.success && dUrl && /^https?:\/\//i.test(dUrl)) {
        const isVid = /\.mp4(?:\?|$)/i.test(dUrl) || dcPin.data?.result?.type === 'video';
        return { success: true, type: isVid ? 'video' : 'photo', url: dUrl, title: 'Pinterest Media', requiresBufferUpload: true };
      }
      tracker?.record('davidcyril-pin', { status: dcPin.status, message: dcPin.data?.message || 'No Pinterest media', bodySnippet: dcPin.data });
    } catch (err) {
      tracker?.record('davidcyril-pin', err);
    }
    return null;
  })();

  const fromSiputzxPin = (async () => {
    try {
      const spRes = await http.get(`${PUBLIC_DL_APIS.siputzxPinterest}?url=${encodeURIComponent(resolvedUrl)}`, { timeout: 7000 });
      const d = spRes.data?.data;
      const vid = d?.url || d?.video || d?.media?.url;
      if (spRes.data?.status && vid && /^https?:\/\//i.test(vid)) {
        const isVid = /\.mp4(?:\?|$)/i.test(vid) || d?.type === 'video';
        return { success: true, type: isVid ? 'video' : 'photo', url: vid, title: d?.title || 'Pinterest Media', requiresBufferUpload: true };
      }
      tracker?.record('siputzx-pin', { status: spRes.status, message: spRes.data?.message || 'No Pinterest media', bodySnippet: spRes.data });
    } catch (err) {
      tracker?.record('siputzx-pin', err);
    }
    return null;
  })();

  return await firstValidMedia([
    fromPinResource,
    fromHtml(BROWSER_UA),
    fromHtml('TelegramBot (like TwitterBot)'),
    fromDavid,
    fromSiputzxPin,
    fetchViaSiputzx9xBuddy(resolvedUrl, tracker, 'Pinterest Media'),
    fetchViaSiputzxSavefrom(resolvedUrl, tracker, 'Pinterest Media')
  ], 11500);
}

async function downloadFacebook(url, tracker = null) {
  const photoRegex = /facebook\.com\/(?:photo(?:\.php)?|[^/]+\/photos|share\/p)\b|[?&]fbid=\d+/i;
  const videoRegex = /(?:facebook\.com|fb\.watch)\/(?:watch|reel|videos|share\/[vr]|[^/]+\/videos)\b|[?&]v=\d+/i;

  const headerVariants = [
    {
      'User-Agent': BROWSER_UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Site': 'none',
      'Sec-Fetch-User': '?1',
      'Upgrade-Insecure-Requests': '1'
    },
    {
      'User-Agent': CRAWLER_UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9'
    }
  ];

  const fromHtml = async (hdrs) => {
    try {
      const res = await http.get(url, { headers: hdrs, timeout: 7000 });
      const html = String(res.data || '');
      const finalUrl = res.request?.res?.responseUrl || url;

      if (detectMetaAuthExpired(res.status, `${finalUrl} ${html.slice(0, 2500)}`)) {
        tracker?.record('fb-html', {
          status: res.status === 200 ? 401 : res.status,
          message: 'Facebook login/cookie required',
          bodySnippet: finalUrl,
          authExpired: true
        });
      }

      const isPhotoLink = (photoRegex.test(url) || photoRegex.test(finalUrl)) && !videoRegex.test(finalUrl);
      const isVideoLink = videoRegex.test(url) || videoRegex.test(finalUrl);

      if (isPhotoLink) {
        const viewerImg =
          html.match(/"viewer_image":\{"height":\d+,"width":\d+,"uri":"([^"]+)"/) ||
          html.match(/"photo_image":\{"uri":"([^"]+)"/) ||
          html.match(/"image":\{"uri":"(https:[^"]+scontent[^"]+)"/);
        const ogImg = extractMetaTag(html, 'og:image');
        const photoUrl = unescapeJsonUrl((viewerImg && viewerImg[1]) || ogImg);
        if (photoUrl && /^https?:\/\//i.test(photoUrl) && !photoUrl.includes('rsrc.php') && !photoUrl.includes('static.xx.fbcdn')) {
          return {
            success: true,
            type: 'photo',
            url: photoUrl,
            title: extractMetaTag(html, 'og:title') || 'Facebook Photo',
            requiresBufferUpload: true
          };
        }
      }

      const relayBlocks = [...html.matchAll(/<script[^>]+type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi)];
      for (const rb of relayBlocks) {
        const body = rb[1] || '';
        if (!body.includes('RelayPrefetchedStreamCache') || !body.includes('videoDeliveryLegacyFields')) continue;
        try {
          const j = JSON.parse(body);
          const relayData = j?.require?.[0]?.[3]?.[0]?.__bbox?.require?.find(item => Array.isArray(item) && item.includes('RelayPrefetchedStreamCache'))?.[3]?.[1]?.__bbox?.result?.data;
          const v = relayData?.video;
          const att = v?.story?.attachments?.find(i => i?.media?.id === v?.id) || v?.creation_story?.attachments?.[0];
          const mediaObj = (att?.media?.videoDeliveryLegacyFields ? att.media : v?.creation_story?.short_form_video_context?.playback_video) || att?.media;
          const delivery = mediaObj?.videoDeliveryLegacyFields;
          const hdUrl = delivery?.browser_native_hd_url || delivery?.browser_native_sd_url;
          if (hdUrl && /^https?:\/\//i.test(hdUrl)) {
            return {
              success: true,
              type: 'video',
              url: hdUrl,
              title: v?.creation_story?.message?.text || extractMetaTag(html, 'og:title') || 'Facebook Video',
              requiresBufferUpload: true
            };
          }
        } catch (_) {}
      }

      const ogVid = extractMetaTag(html, 'og:video:secure_url') || extractMetaTag(html, 'og:video');
      const hd =
        html.match(/"browser_native_hd_url":"([^"]+)"/) ||
        html.match(/"playable_url_quality_hd":"([^"]+)"/) ||
        html.match(/"hd_src_no_ratelimit":"([^"]+)"/) ||
        html.match(/"hd_src":"([^"]+)"/);
      const sd =
        html.match(/"browser_native_sd_url":"([^"]+)"/) ||
        html.match(/"playable_url":"([^"]+)"/) ||
        html.match(/"sd_src_no_ratelimit":"([^"]+)"/) ||
        html.match(/"sd_src":"([^"]+)"/);
      const vidUrl = unescapeJsonUrl(ogVid || (hd && hd[1]) || (sd && sd[1]));
      if (vidUrl && /^https?:\/\//i.test(vidUrl)) {
        return {
          success: true,
          type: 'video',
          url: vidUrl,
          title: extractMetaTag(html, 'og:title') || 'Facebook Video',
          requiresBufferUpload: true
        };
      }

      const hasVideoMarkers =
        isVideoLink ||
        /"is_video":true|"browser_native_|"playable_url|"video_id":"\d+"/i.test(html) ||
        /^video/i.test(extractMetaTag(html, 'og:type'));
      if (hasVideoMarkers) {
        tracker?.record('fb-html', { status: res.status, message: 'Video page parsed but stream URL missing' });
        return null;
      }

      const ogImg = extractMetaTag(html, 'og:image');
      if (ogImg && !ogImg.includes('rsrc.php') && !ogImg.includes('static.xx.fbcdn')) {
        return {
          success: true,
          type: 'photo',
          url: ogImg,
          title: extractMetaTag(html, 'og:title') || 'Facebook Photo',
          requiresBufferUpload: true
        };
      }
      tracker?.record('fb-html', { status: res.status, message: 'No extractable Facebook media in HTML' });
    } catch (err) {
      tracker?.record('fb-html', err);
    }
    return null;
  };

  const fromMbasic = (async () => {
    try {
      const mbasicUrl = url
        .replace(/^https?:\/\/(?:www|m|web)\.facebook\.com/i, 'https://mbasic.facebook.com')
        .replace(/^https?:\/\/fb\.watch/i, 'https://mbasic.facebook.com');
      const mbRes = await http.get(mbasicUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
          Accept: 'text/html,application/xhtml+xml'
        },
        timeout: 6500
      });
      const mbHtml = String(mbRes.data || '');
      const mbFinalUrl = mbRes.request?.res?.responseUrl || mbasicUrl;
      if (detectMetaAuthExpired(mbRes.status, `${mbFinalUrl} ${mbHtml.slice(0, 2000)}`)) {
        tracker?.record('fb-mbasic', {
          status: mbRes.status === 200 ? 401 : mbRes.status,
          message: 'Facebook mbasic login required',
          bodySnippet: mbFinalUrl,
          authExpired: true
        });
      }
      const redir = mbHtml.match(/\/video_redirect\/\?src=([^"'&]+)/i);
      if (redir && redir[1]) {
        const vidUrl = decodeURIComponent(decodeHtmlAttr(redir[1]));
        if (/^https?:\/\//i.test(vidUrl)) {
          return { success: true, type: 'video', url: vidUrl, title: 'Facebook Video', requiresBufferUpload: true };
        }
      }
      tracker?.record('fb-mbasic', { status: mbRes.status, message: 'No video_redirect in mbasic HTML' });
    } catch (err) {
      tracker?.record('fb-mbasic', err);
    }
    return null;
  })();

  const fromPlugin = (async () => {
    try {
      const plug = await http.get(`https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(url)}`, {
        headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html' },
        timeout: 6500
      });
      const pHtml = String(plug.data || '');
      const hdP = pHtml.match(/"browser_native_hd_url":"([^"]+)"/) || pHtml.match(/"hd_src":"([^"]+)"/);
      const sdP = pHtml.match(/"browser_native_sd_url":"([^"]+)"/) || pHtml.match(/"sd_src":"([^"]+)"/);
      const pVid = unescapeJsonUrl((hdP && hdP[1]) || (sdP && sdP[1]));
      if (pVid && /^https?:\/\//i.test(pVid)) {
        return { success: true, type: 'video', url: pVid, title: 'Facebook Video', requiresBufferUpload: true };
      }
      tracker?.record('fb-plugin', { status: plug.status, message: 'No playable URL in video.php embed' });
    } catch (err) {
      tracker?.record('fb-plugin', err);
    }
    return null;
  })();

  const fromDavid = (async () => {
    try {
      const dcRes = await http.get(`${PUBLIC_DL_APIS.davidcyrilFacebook}?url=${encodeURIComponent(url)}`, { timeout: 7500 });
      const dls = dcRes.data?.result?.downloads;
      const vidUrl = dls?.hd?.url || dls?.sd?.url;
      if (dcRes.data?.success && vidUrl && /^https?:\/\//i.test(vidUrl)) {
        return {
          success: true,
          type: 'video',
          url: vidUrl,
          fallbackUrls: [dls?.sd?.url].filter(u => u && u !== vidUrl),
          title: dcRes.data?.result?.title || 'Facebook Video',
          requiresBufferUpload: true
        };
      }
      tracker?.record('davidcyril-fb', { status: dcRes.status, message: dcRes.data?.message || 'Empty response', bodySnippet: dcRes.data });
    } catch (err) {
      tracker?.record('davidcyril-fb', err);
    }
    return null;
  })();

  const fromSiputzxFb = (async () => {
    try {
      const fbRes = await http.get(`${PUBLIC_DL_APIS.siputzxFacebook}?url=${encodeURIComponent(url)}`, { timeout: 7500 });
      const list = fbRes.data?.data?.downloads;
      if (fbRes.data?.status && Array.isArray(list) && list.length > 0) {
        const hdItem = list.find(d => /hd|720|1080/i.test(String(d.quality || ''))) || list[0];
        if (hdItem?.url && /^https?:\/\//i.test(hdItem.url)) {
          return {
            success: true,
            type: 'video',
            url: hdItem.url,
            fallbackUrls: list.slice(1).map(d => d.url).filter(Boolean),
            title: fbRes.data?.data?.title || 'Facebook Video',
            requiresBufferUpload: true
          };
        }
      }
      tracker?.record('siputzx-fb', { status: fbRes.status, message: 'No Facebook downloads', bodySnippet: fbRes.data });
    } catch (err) {
      tracker?.record('siputzx-fb', err);
    }
    return null;
  })();

  return await firstValidMedia([
    fromDavid,
    fromHtml(headerVariants[0]),
    fromHtml(headerVariants[1]),
    fromPlugin,
    fromMbasic,
    fromSiputzxFb,
    fetchViaSiputzx9xBuddy(url, tracker, 'Facebook Video'),
    fetchViaSiputzxSavefrom(url, tracker, 'Facebook Video')
  ], 12500);
}

async function downloadInstagram(url, tracker = null) {
  let resolvedUrl = url;

  if (/instagram\.com\/share\//i.test(url)) {
    try {
      const headRes = await http.get(url, {
        headers: { 'User-Agent': BROWSER_UA },
        timeout: 5500
      });
      if (headRes.request?.res?.responseUrl) {
        resolvedUrl = headRes.request.res.responseUrl;
        if (/\/accounts\/login/i.test(resolvedUrl)) {
          tracker?.record('ig-share-redirect', {
            status: 401,
            message: 'Instagram redirected share link to login',
            bodySnippet: resolvedUrl,
            authExpired: true
          });
        }
      }
    } catch (err) {
      tracker?.record('ig-share-redirect', err);
    }
  }

  const isReelLink = /instagram\.com\/(?:reel|reels|tv)\//i.test(resolvedUrl);
  const scMatch = resolvedUrl.match(/instagram\.com\/(?:[A-Za-z0-9_.]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i);
  const shortcode = scMatch ? scMatch[1] : null;
  if (!shortcode) {
    tracker?.record('ig-parse', { status: 400, message: 'Shortcode Instagram tidak ditemukan di URL', bodySnippet: resolvedUrl });
  }

  const igPageHeaders = {
    'User-Agent': BROWSER_UA,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'Sec-Fetch-Dest': 'document',
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Site': 'none',
    'Sec-Fetch-User': '?1',
    'Upgrade-Insecure-Requests': '1'
  };

  const fromWebHtml = (async () => {
    if (!shortcode) return null;
    try {
      const pageRes = await http.get(`https://www.instagram.com/p/${shortcode}/`, { headers: igPageHeaders, timeout: 6500 });
      const html = String(pageRes.data || '');
      const finalUrl = pageRes.request?.res?.responseUrl || '';
      if (detectMetaAuthExpired(pageRes.status, `${finalUrl} ${html.slice(0, 2000)}`)) {
        tracker?.record('ig-web-html', {
          status: pageRes.status === 200 ? 401 : pageRes.status,
          message: 'Instagram login required / cookie expired',
          bodySnippet: finalUrl || html.slice(0, 160),
          authExpired: true
        });
      }
      const blocks = [...html.matchAll(/<script[^>]+type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi)];
      for (const b of blocks) {
        const content = b[1] || '';
        if (!content.includes('RelayPrefetchedStreamCache') || !content.includes('"code"')) continue;
        try {
          const parsed = JSON.parse(content);
          const data = parsed?.require?.[0]?.[3]?.[0]?.__bbox?.require?.find(([key]) => key === 'RelayPrefetchedStreamCache')?.[3]?.[1]?.__bbox?.result?.data?.xig_polaris_media?.if_not_gated_logged_out;
          if (!data) continue;
          const title = (data?.caption?.text || 'Instagram Media').slice(0, 140);
          if (Array.isArray(data.carousel_media) && data.carousel_media.length > 0) {
            const items = data.carousel_media.map(it => {
              if (Array.isArray(it.video_versions) && it.video_versions[0]?.url) return { type: 'video', url: it.video_versions[0].url };
              const img = it.image_versions2?.candidates?.[0]?.url;
              return img ? { type: 'photo', url: img } : null;
            }).filter(Boolean);
            if (items.length > 0) {
              if (items.every(i => i.type === 'photo')) {
                return items.length === 1
                  ? { success: true, type: 'photo', url: items[0].url, title, requiresBufferUpload: true }
                  : { success: true, type: 'photos', urls: items.map(i => i.url).slice(0, 10), title, requiresBufferUpload: true };
              }
              if (items.length === 1 && items[0].type === 'video') {
                return { success: true, type: 'video', url: items[0].url, title, requiresBufferUpload: true };
              }
              return { success: true, type: 'mixed', items: items.slice(0, 10), title, requiresBufferUpload: true };
            }
          }
          if (Array.isArray(data.video_versions) && data.video_versions[0]?.url) {
            return { success: true, type: 'video', url: data.video_versions[0].url, title, requiresBufferUpload: true };
          }
          const imgUrl = data.image_versions2?.candidates?.[0]?.url || data.display_uri;
          if (imgUrl) {
            return { success: true, type: 'photo', url: imgUrl, title, requiresBufferUpload: true };
          }
        } catch (_) {}
      }
      tracker?.record('ig-web-html', { status: pageRes.status, message: 'No polaris media payload in HTML' });
    } catch (err) {
      tracker?.record('ig-web-html', err);
    }
    return null;
  })();

  const fromEmbed = (async () => {
    if (!shortcode) return null;
    try {
      const res = await http.get(`https://www.instagram.com/p/${shortcode}/embed/captioned/`, {
        headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'en-US,en;q=0.9' },
        timeout: 6500
      });
      const html = String(res.data || '');
      const finalUrl = res.request?.res?.responseUrl || '';
      if (detectMetaAuthExpired(res.status, `${finalUrl} ${html.slice(0, 2000)}`)) {
        tracker?.record('ig-embed', {
          status: res.status === 200 ? 401 : res.status,
          message: 'Instagram embed gated / login required',
          bodySnippet: finalUrl || html.slice(0, 160),
          authExpired: true
        });
      }

      const sidecarItems = [];
      const sidecarBlock = html.match(/"edge_sidecar_to_children":\{"edges":\[([\s\S]*?)\]\}/);
      if (sidecarBlock && sidecarBlock[1]) {
        const nodes = sidecarBlock[1].split('"node":').slice(1);
        for (const n of nodes) {
          const isVid = /"is_video":true/.test(n);
          const vUrl = n.match(/"video_url":"([^"]+)"/);
          const dUrl = n.match(/"display_url":"([^"]+)"/);
          if (isVid && vUrl && vUrl[1]) {
            sidecarItems.push({ type: 'video', url: unescapeJsonUrl(decodeHtmlAttr(vUrl[1])) });
          } else if (dUrl && dUrl[1]) {
            sidecarItems.push({ type: 'photo', url: unescapeJsonUrl(decodeHtmlAttr(dUrl[1])) });
          }
        }
      }
      if (sidecarItems.length > 0) {
        const allPhotos = sidecarItems.every(i => i.type === 'photo');
        if (allPhotos && sidecarItems.length > 1) {
          return { success: true, type: 'photos', urls: sidecarItems.map(i => i.url).slice(0, 10), title: 'Instagram Photos', requiresBufferUpload: true };
        }
        if (allPhotos && sidecarItems.length === 1) {
          return { success: true, type: 'photo', url: sidecarItems[0].url, title: 'Instagram Photo', requiresBufferUpload: true };
        }
        if (sidecarItems.length === 1 && sidecarItems[0].type === 'video') {
          return { success: true, type: 'video', url: sidecarItems[0].url, title: 'Instagram Video', requiresBufferUpload: true };
        }
        return { success: true, type: 'mixed', items: sidecarItems.slice(0, 10), title: 'Instagram Media', requiresBufferUpload: true };
      }

      const vidMatch = html.match(/"video_url":"([^"]+)"/) || html.match(/<video[^>]+src="([^"]+)"/i);
      if (vidMatch && vidMatch[1]) {
        return {
          success: true,
          type: 'video',
          url: unescapeJsonUrl(decodeHtmlAttr(vidMatch[1])),
          title: 'Instagram Video',
          requiresBufferUpload: true
        };
      }
      if (!isReelLink && !/"is_video":true/.test(html)) {
        const dispMatch = html.match(/"display_url":"([^"]+)"/) || html.match(/class="EmbeddedMediaImage"[^>]+src="([^"]+)"/i);
        if (dispMatch && dispMatch[1]) {
          return {
            success: true,
            type: 'photo',
            url: unescapeJsonUrl(decodeHtmlAttr(dispMatch[1])),
            title: 'Instagram Photo',
            requiresBufferUpload: true
          };
        }
      }
      tracker?.record('ig-embed', { status: res.status, message: 'No video_url/display_url in embed' });
    } catch (err) {
      tracker?.record('ig-embed', err);
    }
    return null;
  })();

  const probeTargets = [
    { name: 'ig-og', url: resolvedUrl, ua: CRAWLER_UA },
    ...(shortcode ? [
      { name: 'uuinstagram', url: `https://www.uuinstagram.com/p/${shortcode}/`, ua: 'TelegramBot (like TwitterBot)' },
      { name: 'ddinstagram', url: `https://d.ddinstagram.com/p/${shortcode}/`, ua: 'TelegramBot (like TwitterBot)' }
    ] : [])
  ];
  const fromOgProbes = probeTargets.map((t) => (async () => {
    try {
      const res = await http.get(t.url, { headers: { 'User-Agent': t.ua }, timeout: 5500 });
      const html = String(res.data || '');
      const ogVid = extractMetaTag(html, 'og:video:secure_url') || extractMetaTag(html, 'og:video');
      if (ogVid && /^https?:\/\//i.test(ogVid)) {
        return { success: true, type: 'video', url: ogVid, title: 'Instagram Video', requiresBufferUpload: true };
      }
      if (!isReelLink && !/"is_video":true/.test(html)) {
        const ogImg = extractMetaTag(html, 'og:image');
        if (ogImg && /^https?:\/\//i.test(ogImg) && !ogImg.includes('rsrc.php')) {
          return { success: true, type: 'photo', url: ogImg, title: 'Instagram Photo', requiresBufferUpload: true };
        }
      }
      tracker?.record(t.name, { status: res.status, message: 'No OG media tag' });
    } catch (err) {
      tracker?.record(t.name, err);
    }
    return null;
  })());

  const fromGraphql = (async () => {
    if (!shortcode) return null;
    try {
      const gqlParams = new URLSearchParams({
        variables: JSON.stringify({ shortcode, fetch_tagged_user_count: null, hoisted_comment_id: null, hoisted_reply_id: null }),
        doc_id: '8845758582119845'
      });
      const gqlRes = await http.post('https://www.instagram.com/graphql/query', gqlParams.toString(), {
        headers: {
          'User-Agent': igPageHeaders['User-Agent'],
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-IG-App-ID': '936619743392459',
          Referer: `https://www.instagram.com/p/${shortcode}/`
        },
        timeout: 6500
      });
      const m = gqlRes.data?.data?.xdt_shortcode_media;
      if (m) {
        const title = (m.edge_media_to_caption?.edges?.[0]?.node?.text || 'Instagram Media').slice(0, 140);
        const sidecar = m.edge_sidecar_to_children?.edges;
        if (Array.isArray(sidecar) && sidecar.length > 0) {
          const items = sidecar.map(e => {
            const n = e?.node;
            if (!n) return null;
            if (n.is_video && n.video_url) return { type: 'video', url: n.video_url };
            if (n.display_url) return { type: 'photo', url: n.display_url };
            return null;
          }).filter(Boolean);
          if (items.length > 0) {
            if (items.every(i => i.type === 'photo')) {
              return items.length === 1
                ? { success: true, type: 'photo', url: items[0].url, title, requiresBufferUpload: true }
                : { success: true, type: 'photos', urls: items.map(i => i.url).slice(0, 10), title, requiresBufferUpload: true };
            }
            if (items.length === 1 && items[0].type === 'video') {
              return { success: true, type: 'video', url: items[0].url, title, requiresBufferUpload: true };
            }
            return { success: true, type: 'mixed', items: items.slice(0, 10), title, requiresBufferUpload: true };
          }
        }
        if (m.is_video && m.video_url) {
          return { success: true, type: 'video', url: m.video_url, title, requiresBufferUpload: true };
        }
        if (m.display_url) {
          return { success: true, type: 'photo', url: m.display_url, title, requiresBufferUpload: true };
        }
      }
      tracker?.record('ig-graphql', {
        status: gqlRes.status,
        message: 'GraphQL returned empty xdt_shortcode_media',
        bodySnippet: gqlRes.data,
        authExpired: detectMetaAuthExpired(gqlRes.status, serializeBodySnippet(gqlRes.data))
      });
    } catch (err) {
      tracker?.record('ig-graphql', err);
    }
    return null;
  })();

  const fromDavid = (async () => {
    try {
      const dcIg = await http.get(`${PUBLIC_DL_APIS.davidcyrilInstagram}?url=${encodeURIComponent(resolvedUrl)}`, { timeout: 7500 });
      const dlList = Array.isArray(dcIg.data?.result)
        ? dcIg.data.result
        : (dcIg.data?.result?.downloadUrl ? [{ url: dcIg.data.result.downloadUrl, type: dcIg.data.result.type }] : []);
      if (dcIg.data?.success && dlList.length > 0) {
        const items = dlList.map(m => {
          const mUrl = m?.downloadUrl || m?.url;
          if (!mUrl || !/^https?:\/\//i.test(mUrl)) return null;
          const isVid = String(m?.type || '').toLowerCase() === 'video' || /\.mp4(?:\?|$)/i.test(mUrl) || isReelLink;
          return { type: isVid ? 'video' : 'photo', url: mUrl };
        }).filter(Boolean);
        if (items.length === 1) {
          return { success: true, type: items[0].type, url: items[0].url, title: 'Instagram Media', requiresBufferUpload: true };
        }
        if (items.length > 1) {
          if (items.every(i => i.type === 'photo')) {
            return { success: true, type: 'photos', urls: items.map(i => i.url).slice(0, 10), title: 'Instagram Photos', requiresBufferUpload: true };
          }
          return { success: true, type: 'mixed', items: items.slice(0, 10), title: 'Instagram Media', requiresBufferUpload: true };
        }
      }
      tracker?.record('davidcyril-ig', { status: dcIg.status, message: dcIg.data?.message || 'Empty response', bodySnippet: dcIg.data });
    } catch (err) {
      tracker?.record('davidcyril-ig', err);
    }
    return null;
  })();

  const fromSiputzxIg = [PUBLIC_DL_APIS.siputzxInstagram, PUBLIC_DL_APIS.siputzxSssInstagram].map((ep) => (async () => {
    try {
      const sp = await http.get(`${ep}?url=${encodeURIComponent(resolvedUrl)}`, { timeout: 7000 });
      const arr = Array.isArray(sp.data?.data) ? sp.data.data : (sp.data?.data?.url ? [sp.data.data] : []);
      if (sp.data?.status && arr.length > 0) {
        const items = arr.map((it) => {
          const u = it?.url || it?.download_link || it;
          if (typeof u !== 'string' || !/^https?:\/\//i.test(u)) return null;
          const isVid = String(it?.type || '').toLowerCase() === 'video' || /\.mp4(?:\?|$)/i.test(u) || isReelLink;
          return { type: isVid ? 'video' : 'photo', url: u };
        }).filter(Boolean);
        if (items.length === 1) {
          return { success: true, type: items[0].type, url: items[0].url, title: 'Instagram Media', requiresBufferUpload: true };
        }
        if (items.length > 1) {
          if (items.every(i => i.type === 'photo')) {
            return { success: true, type: 'photos', urls: items.map(i => i.url).slice(0, 10), title: 'Instagram Photos', requiresBufferUpload: true };
          }
          return { success: true, type: 'mixed', items: items.slice(0, 10), title: 'Instagram Media', requiresBufferUpload: true };
        }
      }
    } catch (err) {
      tracker?.record('siputzx-ig', err);
    }
    return null;
  })());

  return await firstValidMedia([
    fromEmbed,
    fromGraphql,
    fromWebHtml,
    fromDavid,
    ...fromSiputzxIg,
    fetchViaSiputzx9xBuddy(resolvedUrl, tracker, 'Instagram Media'),
    fetchViaSiputzxSavefrom(resolvedUrl, tracker, 'Instagram Media'),
    ...fromOgProbes
  ], 13000);
}

async function downloadThreads(url, tracker = null) {
  const normalized = String(url || '').replace(/threads\.net/i, 'threads.com');
  const match = normalized.match(/\/@([^/]+)\/post\/([^/?#]+)/);
  const mediaUrl = match ? `https://www.threads.com/@${match[1]}/post/${match[2]}/media` : normalized;

  const fromThreadsMedia = (async () => {
    try {
      const res = await http.get(mediaUrl, {
        headers: {
          'User-Agent': BROWSER_UA,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          'Sec-Fetch-Dest': 'document',
          'Sec-Fetch-Mode': 'navigate',
          'Sec-Fetch-Site': 'none'
        },
        timeout: 6500
      });
      const html = String(res.data || '');
      if (detectMetaAuthExpired(res.status, html.slice(0, 2000))) {
        tracker?.record('threads-media', { status: res.status === 200 ? 401 : res.status, message: 'Threads login required', authExpired: true });
      }
      const blocks = [...html.matchAll(/<script[^>]+type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi)];
      let pk = '';
      let tId = '';
      for (const b of blocks) {
        const content = b[1] || '';
        if (!content.includes('RelayPrefetchedStreamCache') || content.includes('relatedPosts')) continue;
        if (!content.includes('video_versions') && !content.includes('image_versions2')) continue;
        try {
          const parsed = JSON.parse(content);
          const data = parsed?.require?.[0]?.[3]?.[0]?.__bbox?.require?.[0]?.[3]?.[1]?.__bbox?.result?.data?.data;
          if (pk && tId && data?.edges) {
            const post = data.edges.find(e => e.node?.id === pk)?.node?.thread_items?.find(it => it?.post?.id === tId)?.post;
            if (post) {
              const title = (post.caption?.text || 'Threads Media').slice(0, 140);
              if (Array.isArray(post.carousel_media) && post.carousel_media.length > 0) {
                const items = post.carousel_media.map(it => {
                  if (Array.isArray(it.video_versions) && it.video_versions[0]?.url) return { type: 'video', url: it.video_versions[0].url };
                  const img = it.image_versions2?.candidates?.[0]?.url;
                  return img ? { type: 'photo', url: img } : null;
                }).filter(Boolean);
                if (items.length > 0) {
                  if (items.every(i => i.type === 'photo')) {
                    return items.length === 1
                      ? { success: true, type: 'photo', url: items[0].url, title, requiresBufferUpload: true }
                      : { success: true, type: 'photos', urls: items.map(i => i.url).slice(0, 10), title, requiresBufferUpload: true };
                  }
                  if (items.length === 1 && items[0].type === 'video') {
                    return { success: true, type: 'video', url: items[0].url, title, requiresBufferUpload: true };
                  }
                  return { success: true, type: 'mixed', items: items.slice(0, 10), title, requiresBufferUpload: true };
                }
              }
              if (Array.isArray(post.video_versions) && post.video_versions[0]?.url) {
                return { success: true, type: 'video', url: post.video_versions[0].url, title, requiresBufferUpload: true };
              }
              const img = post.image_versions2?.candidates?.[0]?.url;
              if (img) {
                return { success: true, type: 'photo', url: img, title, requiresBufferUpload: true };
              }
            }
          }
          if (data?.pk && data?.id) {
            pk = data.pk;
            tId = data.id;
          }
        } catch (_) {}
      }

      const vidFallback = html.match(/"video_versions":\[\{"type":\d+,"url":"([^"]+)"/);
      if (vidFallback && vidFallback[1]) {
        return { success: true, type: 'video', url: unescapeJsonUrl(vidFallback[1]), title: 'Threads Video', requiresBufferUpload: true };
      }
      tracker?.record('threads-media', { status: res.status, message: 'No Threads media found in /media HTML' });
    } catch (err) {
      tracker?.record('threads-media', err);
    }
    return null;
  })();

  const fromHtmlVariants = [CRAWLER_UA, BROWSER_UA].map((ua) => (async () => {
    try {
      const res = await http.get(normalized, {
        headers: {
          'User-Agent': ua,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
        },
        timeout: 6500
      });
      const html = String(res.data || '');
      const ogVid = extractMetaTag(html, 'og:video:secure_url') || extractMetaTag(html, 'og:video');
      if (ogVid && /^https?:\/\//i.test(ogVid)) {
        return { success: true, type: 'video', url: ogVid, title: extractMetaTag(html, 'og:title') || 'Threads Video', requiresBufferUpload: true };
      }
      const vidMatch = html.match(/"video_versions":\[\{"type":\d+,"url":"([^"]+)"/);
      if (vidMatch && vidMatch[1]) {
        return { success: true, type: 'video', url: unescapeJsonUrl(vidMatch[1]), title: extractMetaTag(html, 'og:title') || 'Threads Video', requiresBufferUpload: true };
      }
      const ogImg = extractMetaTag(html, 'og:image');
      if (ogImg && !ogImg.includes('rsrc.php')) {
        return { success: true, type: 'photo', url: ogImg, title: extractMetaTag(html, 'og:title') || 'Threads Photo', requiresBufferUpload: true };
      }
      tracker?.record('threads-html', { status: res.status, message: 'No Threads OG media found' });
    } catch (err) {
      tracker?.record('threads-html', err);
    }
    return null;
  })());

  return await firstValidMedia([
    fromThreadsMedia,
    ...fromHtmlVariants,
    fetchViaSiputzx9xBuddy(normalized, tracker, 'Threads Media'),
    fetchViaSiputzxSavefrom(normalized, tracker, 'Threads Media')
  ], 11500);
}

async function downloadCapCut(url, tracker = null) {
  const isPlaceholder = (u) => /cc_landing\/video_en/i.test(String(u || ''));

  const fromDavid = (async () => {
    try {
      const dcRes = await http.get(`${PUBLIC_DL_APIS.davidcyrilCapcut}?url=${encodeURIComponent(url)}`, { timeout: 7500 });
      const r = dcRes.data?.result || dcRes.data?.data || {};
      const vidUrl = r.videoUrl || r.video_url || r.video || r.originalVideoUrl || r.url || r.download_url;
      if ((dcRes.data?.success || dcRes.data?.status) && vidUrl && /^https?:\/\//i.test(vidUrl) && !isPlaceholder(vidUrl)) {
        return {
          success: true,
          type: 'video',
          url: vidUrl,
          title: r.title || 'CapCut Template',
          requiresBufferUpload: true
        };
      }
      tracker?.record('davidcyril-capcut', { status: dcRes.status, message: dcRes.data?.message || 'Empty CapCut response', bodySnippet: dcRes.data });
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
          if (apiVid && /^https?:\/\//i.test(apiVid) && !isPlaceholder(apiVid)) {
            return {
              success: true,
              type: 'video',
              url: apiVid,
              title: td?.title || td?.short_title || 'CapCut Template',
              requiresBufferUpload: true
            };
          }
          tracker?.record('capcut-api', { status: apiRes.status, message: 'CapCut detail API returned no playable video' });
        } catch (err) {
          tracker?.record('capcut-api', err);
        }
      }

      const ogVid = extractMetaTag(html, 'og:video') || extractMetaTag(html, 'og:video:secure_url');
      if (ogVid && /^https?:\/\//i.test(ogVid) && !isPlaceholder(ogVid)) {
        return { success: true, type: 'video', url: ogVid, title: extractMetaTag(html, 'og:title') || 'CapCut Template', requiresBufferUpload: true };
      }

      const vidMatches = [...html.matchAll(/"(?:videoUrl|video_url|playUrl|play_url|template_video_url)"\s*:\s*"([^"]+)"/g)]
        .map(m => unescapeJsonUrl(m[1]))
        .filter(u => /^https?:\/\//i.test(u) && !isPlaceholder(u));
      if (vidMatches[0]) {
        return { success: true, type: 'video', url: vidMatches[0], title: extractMetaTag(html, 'og:title') || 'CapCut Template', requiresBufferUpload: true };
      }
      tracker?.record('capcut-html', { status: res.status, message: 'No CapCut template video found in HTML' });
    } catch (err) {
      tracker?.record('capcut-html', err);
    }
    return null;
  })();

  return await firstValidMedia([
    fromDavid,
    fromHtmlAndApi,
    fetchViaSiputzx9xBuddy(url, tracker, 'CapCut Template'),
    fetchViaSiputzxSavefrom(url, tracker, 'CapCut Template')
  ], 11500);
}

async function downloadSpotifyOrAppleMusic(platform, url, tracker = null) {
  let searchQuery = '';
  let trackTitle = platform === 'spotify' ? 'Spotify Audio' : 'Apple Music Audio';

  if (platform === 'spotify') {
    const fromDavid = (async () => {
      try {
        const dcRes = await http.get(`${PUBLIC_DL_APIS.davidcyrilSpotify}?url=${encodeURIComponent(url)}`, { timeout: 8500 });
        const d = dcRes.data?.result || dcRes.data || {};
        const dlUrl = d?.DownloadLink || d?.downloadLink || d?.download_url || d?.download || d?.url || d?.audio;
        if (dlUrl && /^https?:\/\//i.test(dlUrl) && !/spotify\.com/i.test(dlUrl)) {
          return {
            success: true,
            type: 'audio',
            url: dlUrl,
            title: d?.title || 'Spotify Audio',
            artist: d?.artist || d?.author || '',
            requiresBufferUpload: true
          };
        }
        if (d?.title) {
          trackTitle = d.artist ? `${d.title} - ${d.artist}` : d.title;
          searchQuery = trackTitle;
        }
        tracker?.record('davidcyril-spotify', { status: dcRes.status, message: dcRes.data?.message || 'No Spotify download link', bodySnippet: dcRes.data });
      } catch (err) {
        tracker?.record('davidcyril-spotify', err);
      }
      return null;
    })();

    const fromSiputzx = (async () => {
      try {
        const spRes = await http.get(`${PUBLIC_DL_APIS.siputzxSpotify}?url=${encodeURIComponent(url)}`, { timeout: 8000 });
        const d = spRes.data?.data;
        const dlUrl = d?.download || d?.url || d?.audio;
        if (spRes.data?.status && dlUrl && /^https?:\/\//i.test(dlUrl)) {
          return {
            success: true,
            type: 'audio',
            url: dlUrl,
            title: d?.title || 'Spotify Audio',
            artist: d?.artis || d?.artist || '',
            requiresBufferUpload: true
          };
        }
        if (d?.title && !searchQuery) {
          trackTitle = d.artis ? `${d.title} - ${d.artis}` : d.title;
          searchQuery = trackTitle;
        }
        tracker?.record('siputzx-spotify', { status: spRes.status, message: 'Spotify API returned no direct download URL', bodySnippet: spRes.data });
      } catch (err) {
        tracker?.record('siputzx-spotify', err);
      }
      return null;
    })();

    const fromMetaLookup = (async () => {
      try {
        const [oembedRes, pageRes] = await Promise.allSettled([
          http.get(`https://open.spotify.com/oembed?url=${encodeURIComponent(url)}`, { timeout: 5500 }),
          http.get(url, { headers: { 'User-Agent': CRAWLER_UA }, timeout: 5500 })
        ]);
        if (oembedRes.status === 'fulfilled' && oembedRes.value.data?.title) {
          trackTitle = oembedRes.value.data.title;
          searchQuery = oembedRes.value.data.title;
        }
        if (pageRes.status === 'fulfilled') {
          const html = String(pageRes.value.data || '');
          const rawTitle = (html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || '').replace(/\|\s*Spotify.*$/i, '').trim();
          const cleaned = decodeHtmlAttr(rawTitle).replace(/- Song, Lyrics, and Music Video by /i, ' - ').replace(/ - song and lyrics by /i, ' - ');
          if (cleaned) {
            trackTitle = cleaned;
            searchQuery = cleaned;
          }
        }
      } catch (_) {}
      return null;
    })();

    const directHit = await firstValidMedia([fromDavid, fromSiputzx], 9000);
    if (directHit) return directHit;
    await Promise.race([fromMetaLookup, new Promise((r) => setTimeout(r, 2000))]);
  } else {
    try {
      const trackId = url.match(/[?&]i=(\d+)/)?.[1] || url.match(/\/(\d+)(?:\?|$)/)?.[1];
      if (trackId) {
        const itunes = await http.get(`https://itunes.apple.com/lookup?id=${trackId}`, { timeout: 5500 });
        const item = itunes.data?.results?.[0];
        if (item && item.trackName) {
          trackTitle = `${item.trackName} - ${item.artistName || ''}`.trim();
          searchQuery = trackTitle;
        }
      }
    } catch (err) {
      tracker?.record('itunes-lookup', err);
    }
    if (!searchQuery) {
      try {
        const page = await http.get(url, { headers: { 'User-Agent': CRAWLER_UA }, timeout: 5500 });
        const html = String(page.data || '');
        const rawTitle = (html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || '').replace(/on Apple Music.*$/i, '').trim();
        if (rawTitle) {
          trackTitle = decodeHtmlAttr(rawTitle);
          searchQuery = trackTitle;
        }
      } catch (err) {
        tracker?.record('applemusic-html', err);
      }
    }
  }

  if (!searchQuery) {
    tracker?.record(`${platform}-meta`, { status: 404, message: 'Gagal membaca judul lagu dari link' });
    return null;
  }

  const fromYoutube = (async () => {
    const videoIds = await searchYouTubeVideoIds(`${searchQuery} official audio`);
    for (const vid of videoIds.slice(0, 2)) {
      const ytAudio = await fetchYouTubeDirect(vid, true);
      if (ytAudio) return { ...ytAudio, title: trackTitle };
    }
    return null;
  })();

  const fromSongSearch = downloadSongByTitle(searchQuery)
    .then((res) => (res && res.success ? { ...res, title: trackTitle || res.title } : null))
    .catch(() => null);

  const ytOrSong = await firstValidMedia([fromYoutube, fromSongSearch], 8500);
  if (ytOrSong) return ytOrSong;

  try {
    const itunes = await http.get(`https://itunes.apple.com/search?term=${encodeURIComponent(searchQuery)}&media=music&limit=1`, { timeout: 5000 });
    const item = itunes.data?.results?.[0];
    if (item && item.previewUrl) {
      return {
        success: true,
        type: 'audio',
        url: item.previewUrl,
        title: trackTitle,
        requiresBufferUpload: true
      };
    }
    tracker?.record('itunes-preview', { status: itunes.status, message: 'No iTunes preview found' });
  } catch (err) {
    tracker?.record('itunes-preview', err);
  }
  return null;
}

async function downloadYouTubeMedia(url, tracker = null) {
  const vid = extractYouTubeId(url);
  if (!vid) {
    tracker?.record('yt-parse', { status: 400, message: 'ID video YouTube tidak valid' });
    return null;
  }

  const fromDavid = (async () => {
    try {
      const dcRes = await http.get(`${PUBLIC_DL_APIS.davidcyrilYtmp4}?url=${encodeURIComponent(url)}`, { timeout: 8500 });
      const dUrl = dcRes.data?.result?.download_url || dcRes.data?.result?.url;
      if (dcRes.data?.success && dUrl && /^https?:\/\//i.test(dUrl)) {
        return {
          success: true,
          type: 'video',
          url: dUrl,
          title: dcRes.data?.result?.title || 'YouTube Video',
          requiresBufferUpload: true
        };
      }
      tracker?.record('davidcyril-ytmp4', { status: dcRes.status, message: dcRes.data?.message || 'Empty YouTube download URL', bodySnippet: dcRes.data });
    } catch (err) {
      tracker?.record('davidcyril-ytmp4', err);
    }
    return null;
  })();

  const fastWin = await firstValidMedia([
    fetchYouTubeDirect(vid, false),
    fromDavid,
    fetchViaSiputzx9xBuddy(url, tracker, 'YouTube Video'),
    fetchViaSiputzxSavefrom(url, tracker, 'YouTube Video')
  ], 10000);
  if (fastWin) return fastWin;

  tracker?.record('yt-fast', { status: 503, message: 'Fast YouTube extractors unavailable, trying NoTube' });
  const nt = await fetchYouTubeVideoViaNotube(vid);
  if (nt) return nt;
  tracker?.record('yt-notube', { status: 503, message: 'NoTube fallback failed or timed out' });

  return null;
}

function makeMediaDownloadError(message, extra = {}) {
  const err = new Error(message);
  if (extra.httpStatus) err.httpStatus = extra.httpStatus;
  if (extra.code) err.code = extra.code;
  if (extra.bodySnippet) err.bodySnippet = extra.bodySnippet;
  if (extra.authExpired) err.authExpired = true;
  return err;
}

async function downloadUrlWithMeta(mediaUrl, extraHeaders = {}, maxBytes = 47 * 1024 * 1024) {
  const baseHeaders = {
    'User-Agent': BROWSER_UA,
    ...extraHeaders
  };

  // Fast parallel Range chunking for GoogleVideo CDNs (eliminates 100s+ single-stream throttling)
  if (/googlevideo\.com/i.test(mediaUrl)) {
    const chunkSize = 1024 * 1024;
    try {
      const first = await axios.get(mediaUrl, {
        responseType: 'arraybuffer',
        timeout: 10000,
        headers: { ...baseHeaders, Range: `bytes=0-${chunkSize - 1}` },
        validateStatus: s => s === 200 || s === 206
      });
      const contentType = String(first.headers?.['content-type'] || '').toLowerCase();
      if (contentType.includes('text/html')) {
        const snippet = serializeBodySnippet(first.data);
        throw makeMediaDownloadError('Source returned HTML instead of media', {
          httpStatus: first.status,
          bodySnippet: snippet,
          authExpired: detectMetaAuthExpired(first.status, snippet)
        });
      }
      const firstBuf = Buffer.from(first.data);
      if (first.status === 200) {
        return { buffer: firstBuf, contentType };
      }
      const rangeHeader = String(first.headers?.['content-range'] || '');
      const total = Number(rangeHeader.split('/')[1] || 0);
      if (total > maxBytes) {
        throw makeMediaDownloadError('Ukuran file melebihi batas Telegram (48MB)', { httpStatus: 413 });
      }
      if (total > firstBuf.length) {
        const ranges = [];
        for (let start = firstBuf.length; start < total; start += chunkSize) {
          const end = Math.min(total - 1, start + chunkSize - 1);
          ranges.push({ start, end });
        }
        const chunks = [firstBuf];
        for (let i = 0; i < ranges.length; i += 4) {
          const batch = ranges.slice(i, i + 4);
          const bufs = await Promise.all(
            batch.map(({ start, end }) =>
              axios.get(mediaUrl, {
                responseType: 'arraybuffer',
                timeout: 10000,
                headers: { ...baseHeaders, Range: `bytes=${start}-${end}` }
              }).then(r => Buffer.from(r.data))
            )
          );
          chunks.push(...bufs);
        }
        return { buffer: Buffer.concat(chunks), contentType };
      }
      return { buffer: firstBuf, contentType };
    } catch (err) {
      if (err.httpStatus === 413 || err.httpStatus === 401 || err.httpStatus === 403 || err.message.includes('HTML') || err.message.includes('batas Telegram')) {
        throw err;
      }
      if (err.response?.status === 403 || err.response?.status === 401) {
        const snippet = serializeBodySnippet(err.response.data);
        throw makeMediaDownloadError(`HTTP ${err.response.status} saat mengunduh video`, {
          httpStatus: err.response.status,
          bodySnippet: snippet,
          authExpired: detectMetaAuthExpired(err.response.status, `${mediaUrl} ${snippet}`)
        });
      }
    }
  }

  try {
    const res = await axios.get(mediaUrl, {
      responseType: 'arraybuffer',
      timeout: 18000,
      maxContentLength: maxBytes,
      maxBodyLength: maxBytes,
      headers: baseHeaders
    });
    const contentType = String(res.headers?.['content-type'] || '').toLowerCase();
    const buffer = Buffer.from(res.data);
    if (contentType.includes('text/html') || contentType.includes('application/json')) {
      const snippet = serializeBodySnippet(buffer);
      throw makeMediaDownloadError(`Source returned ${contentType} instead of media`, {
        httpStatus: res.status,
        bodySnippet: snippet,
        authExpired: detectMetaAuthExpired(res.status, `${mediaUrl} ${snippet}`)
      });
    }
    if (buffer.length < 512) {
      throw makeMediaDownloadError('File media kosong/korup dari server sumber', { httpStatus: res.status });
    }
    return { buffer, contentType };
  } catch (err) {
    if (err.httpStatus || err.authExpired) throw err;
    const status = err.response?.status || null;
    const bodySnippet = serializeBodySnippet(err.response?.data);
    const isTooBig = err.code === 'ERR_FR_MAX_BODY_LENGTH_EXCEEDED' || /maxContentLength/i.test(String(err.message || ''));
    const msg = isTooBig
      ? 'Ukuran file melebihi batas Telegram (48MB)'
      : (status ? `HTTP ${status} saat mengunduh file media` : (err.message || 'Gagal mengunduh file media'));
    throw makeMediaDownloadError(msg, {
      httpStatus: isTooBig ? 413 : status,
      code: err.code || '',
      bodySnippet,
      authExpired: detectMetaAuthExpired(status, `${mediaUrl} ${bodySnippet}`)
    });
  }
}

async function downloadUrlAsBuffer(mediaUrl, extraHeaders = {}, maxBytes = 47 * 1024 * 1024) {
  const { buffer } = await downloadUrlWithMeta(mediaUrl, extraHeaders, maxBytes);
  return buffer;
}

async function downloadMedia(platform, rawUrl) {
  const url = normalizeUrl(rawUrl);
  const tracker = createAttemptTracker(platform);
  if (!url) {
    tracker.record(platform, { status: 400, message: 'URL kosong atau tidak valid' });
    return tracker.buildFailure('URL kosong atau tidak valid');
  }

  const runPlatform = async () => {
    if (platform === 'tiktok') return await downloadTikTok(url, tracker);
    if (platform === 'youtube') return await downloadYouTubeMedia(url, tracker);
    if (platform === 'spotify' || platform === 'am') return await downloadSpotifyOrAppleMusic(platform, url, tracker);
    if (platform === 'x') return await downloadTwitterX(url, tracker);
    if (platform === 'pinterest') return await downloadPinterest(url, tracker);
    if (platform === 'facebook') return await downloadFacebook(url, tracker);
    if (platform === 'instagram') return await downloadInstagram(url, tracker);
    if (platform === 'threads') return await downloadThreads(url, tracker);
    if (platform === 'capcut') return await downloadCapCut(url, tracker);
    return null;
  };

  let timedOut = false;
  const res = await Promise.race([
    runPlatform(),
    new Promise((resolve) => setTimeout(() => {
      timedOut = true;
      resolve(null);
    }, 18000))
  ]);

  if (res && res.success) return res;
  if (timedOut) {
    tracker.record(`${platform}-deadline`, { code: 'ETIMEDOUT', message: `Timeout melebihi 18 detik saat mengekstrak link ${platform.toUpperCase()}` });
  }

  return tracker.buildFailure(`Semua source ${platform.toUpperCase()} gagal merespons`);
}

function parseDurationSec(label) {
  const parts = String(label || '').trim().split(':').map(Number);
  if (parts.some(n => !Number.isFinite(n))) return 0;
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
    const title = (vr.title?.runs || []).map(r => r.text || '').join('') || vr.title?.simpleText || '';
    const channel = (vr.ownerText?.runs || vr.longBylineText?.runs || []).map(r => r.text || '').join('');
    const durText = vr.lengthText?.simpleText || (vr.lengthText?.runs || []).map(r => r.text || '').join('');
    const durationSec = parseDurationSec(durText);
    out.push({ videoId: vr.videoId, title, channel, durationSec });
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
  const qTokens = qLower.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(t => t.length >= 2);

  const [itunesIdRes, itunesUsRes, deezerRes] = await Promise.allSettled([
    http.get(`https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=6&country=ID`, { timeout: 6000 }),
    http.get(`https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=6&country=US`, { timeout: 6000 }),
    http.get(`https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=6`, { timeout: 6000 })
  ]);

  const candidates = [];
  const pushItunes = (res) => {
    if (res.status !== 'fulfilled') return;
    for (const item of (res.value.data?.results || [])) {
      if (!item.trackName || !item.artistName) continue;
      candidates.push({
        trackName: String(item.trackName).trim(),
        artistName: String(item.artistName).trim(),
        durationSec: Math.round(Number(item.trackTimeMillis || 0) / 1000),
        artworkUrl: String(item.artworkUrl100 || '').replace(/100x100bb/i, '600x600bb')
      });
    }
  };
  pushItunes(itunesIdRes);
  pushItunes(itunesUsRes);
  if (deezerRes.status === 'fulfilled') {
    for (const item of (deezerRes.value.data?.data || [])) {
      if (!item.title || !item.artist?.name) continue;
      candidates.push({
        trackName: String(item.title).trim(),
        artistName: String(item.artist.name).trim(),
        durationSec: Number(item.duration || 0),
        artworkUrl: item.album?.cover_big || item.album?.cover_medium || ''
      });
    }
  }

  if (candidates.length === 0) return null;

  const badMods = ['karaoke', 'cover', 'remix', 'instrumental', 'ringtone', 'tribute', '8-bit', 'slowed', 'sped up', 'parody', 'tapi bukan'];
  let best = null;
  let bestScore = -1e9;
  for (const c of candidates) {
    const tLow = c.trackName.toLowerCase();
    const aLow = c.artistName.toLowerCase();
    const combined = `${tLow} ${aLow}`;
    const tWords = tLow.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
    let score = 0;
    let artistHits = 0;
    let trackHits = 0;
    for (const tok of qTokens) {
      if (aLow.includes(tok)) {
        score += 30;
        artistHits++;
      } else if (tLow.includes(tok)) {
        score += 20;
        trackHits++;
      }
    }
    if (tLow === qLower) score += 45;
    if (artistHits > 0 && trackHits > 0) score += 35;
    const extraTrackWords = Math.max(0, tWords.length - trackHits);
    score -= extraTrackWords * 6;
    for (const mod of badMods) {
      if (combined.includes(mod) && !qLower.includes(mod)) score -= 65;
    }
    if (c.durationSec >= 90 && c.durationSec <= 480) score += 10;
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

async function searchYouTubeSongCandidates(queries, rawQuery, meta) {
  const seen = new Set();
  const collected = [];
  const qLower = String(rawQuery || '').toLowerCase();
  const expectedTitle = meta ? meta.trackName.toLowerCase() : qLower;
  const expectedArtist = meta ? meta.artistName.toLowerCase() : '';
  const expectedDur = meta && meta.durationSec > 45 ? meta.durationSec : 0;

  for (const q of queries) {
    if (!q) continue;
    try {
      const res = await http.post(
        'https://www.youtube.com/youtubei/v1/search?prettyPrint=false',
        {
          query: q,
          context: {
            client: {
              clientName: 'WEB',
              clientVersion: '2.20241126.01.00',
              hl: 'id',
              gl: 'ID'
            }
          }
        },
        { headers: { 'Content-Type': 'application/json' }, timeout: 8000 }
      );
      const list = collectYouTubeVideoRenderers(res.data);
      for (const item of list) {
        if (!item.videoId || seen.has(item.videoId)) continue;
        seen.add(item.videoId);
        collected.push(item);
      }
      if (collected.length >= 12) break;
    } catch (_) {}
  }

  const badMods = ['cover', 'karaoke', 'instrumental', 'slowed', 'reverb', 'nightcore', 'sped up', '8d', 'reaction', 'parody', 'live', 'remix', 'shorts', 'tik tok', 'tiktok'];
  const qWords = qLower.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length >= 2);
  const titleWords = expectedTitle.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length >= 2);
  const artistWords = expectedArtist.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length >= 2);

  return collected
    .filter(item => {
      if (item.durationSec > 0 && item.durationSec < 45) return false;
      if (item.durationSec > 720 && !/(full album|mix|hour|playlist|nonstop)/i.test(qLower)) return false;
      return true;
    })
    .map(item => {
      const tLow = item.title.toLowerCase();
      const cLow = item.channel.toLowerCase();
      const fullLow = `${tLow} ${cLow}`;
      let score = 0;

      if (cLow.endsWith('- topic')) score += 45;
      if (cLow.includes('vevo') || cLow.includes('official')) score += 25;
      if (tLow.includes('official audio') || tLow.includes('provided to youtube')) score += 25;
      else if (tLow.includes('audio') || tLow.includes('lyric')) score += 12;

      for (const w of titleWords) {
        if (tLow.includes(w)) score += 14;
      }
      for (const w of qWords) {
        if (fullLow.includes(w)) score += 10;
      }
      for (const w of artistWords) {
        if (fullLow.includes(w)) score += 18;
      }
      if (expectedDur > 0 && item.durationSec > 0) {
        const diff = Math.abs(item.durationSec - expectedDur);
        if (diff <= 15) score += 25;
        else if (diff <= 35) score += 12;
        else if (diff > 90) score -= 25;
      }
      for (const mod of badMods) {
        if (fullLow.includes(mod) && !qLower.includes(mod)) score -= 65;
      }
      return { ...item, score };
    })
    .sort((a, b) => b.score - a.score);
}

let cachedNotubeSubdomain = { val: '61', expiresAt: 0 };
async function getNotubeBaseUrl() {
  if (cachedNotubeSubdomain.expiresAt > Date.now()) {
    return `https://s${cachedNotubeSubdomain.val}.notube.net`;
  }
  try {
    const page = await http.get('https://notube.net/en/youtube-app-208', {
      headers: { 'User-Agent': BROWSER_UA },
      timeout: 7000
    });
    const html = String(page.data || '');
    const m = html.match(/s\s*=\s*["']?(\d{1,3})["']?[^;]{0,80}notube\.net/i) || html.match(/var\s+s\s*=\s*(\d{1,3})\b/);
    if (m && m[1]) {
      cachedNotubeSubdomain = { val: m[1], expiresAt: Date.now() + 60 * 60 * 1000 };
    }
  } catch (_) {}
  return `https://s${cachedNotubeSubdomain.val}.notube.net`;
}

async function fetchYouTubeAudioViaNotube(videoId) {
  if (!videoId) return null;
  const ytUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const bases = ['https://s61.notube.net', 'https://s60.notube.net'];

  const tryBase = async (base) => {
    try {
      const wRes = await http.post(
        `${base}/recover_weight.php`,
        new URLSearchParams({ url: ytUrl, format: 'mp3', lang: 'en', subscribed: 'false' }).toString(),
        {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Origin: 'https://notube.net',
            Referer: 'https://notube.net/'
          },
          timeout: 5000
        }
      );
      const token = wRes.data && wRes.data.token;
      if (!token) return null;

      const fRes = await http.post(
        `${base}/recover_file.php`,
        new URLSearchParams({
          url: ytUrl,
          format: 'mp3',
          name_mp4: wRes.data.name_mp4 || 'audio.mp4',
          lang: 'en',
          token,
          subscribed: 'false',
          playlist: 'false',
          adblock: 'false'
        }).toString(),
        {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Origin: 'https://notube.net',
            Referer: 'https://notube.net/'
          },
          timeout: 8000
        }
      );
      if (!fRes.data || (fRes.data.retour !== 'OK' && String(fRes.data).indexOf('OK') === -1)) return null;

      const dlPage = await http.get(`https://notube.net/en/download?token=${encodeURIComponent(token)}`, {
        headers: { 'User-Agent': BROWSER_UA },
        timeout: 5000
      });
      const m = String(dlPage.data || '').match(/https:\/\/s\d+\.notube\.net\/download\.php\?[^"'\s<>]+/);
      if (!m || !m[0]) return null;

      const audioRes = await axios.get(m[0], {
        responseType: 'arraybuffer',
        maxContentLength: 35 * 1024 * 1024,
        maxBodyLength: 35 * 1024 * 1024,
        headers: { 'User-Agent': BROWSER_UA, Referer: 'https://notube.net/' },
        timeout: 9500
      });
      const buf = Buffer.from(audioRes.data);
      const ct = String(audioRes.headers?.['content-type'] || '').toLowerCase();
      if (buf.length > 16384 && !ct.includes('text/html')) {
        return { buffer: buf, contentType: 'audio/mpeg', url: m[0] };
      }
    } catch (_) {}
    return null;
  };

  const racePromises = bases.map((b) => tryBase(b));
  return await firstValidPromise(racePromises, 10500);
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

  const qWords = qLower.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length >= 2);
  const titleWords = expectedTitle.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length >= 2);
  const artistWords = expectedArtist.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length >= 2);

  let score = sourceBonus || 0;
  if (cLow.endsWith('- topic')) score += 45;
  if (cLow.includes('vevo') || cLow.includes('official')) score += 25;
  if (tLow.includes('official audio') || tLow.includes('provided to youtube')) score += 25;
  else if (tLow.includes('audio') || tLow.includes('lyric') || tLow.includes('lirik')) score += 10;

  let matchedTitleTokens = 0;
  for (const w of titleWords) {
    if (tLow.includes(w)) {
      score += 18;
      matchedTitleTokens++;
    }
  }
  if (titleWords.length > 0 && matchedTitleTokens === 0) score -= 90;

  for (const w of qWords) {
    if (fullLow.includes(w)) score += 10;
  }
  for (const w of artistWords) {
    if (fullLow.includes(w)) score += 22;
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
    'remix', 'koplo', 'dangdut', 'jandhut', 'acoustic', 'mash up', 'mashup', 'live', 'parody',
    'reaction', 'tik tok', 'tiktok', '8d', 'bachata', 'violin', 'piano', 'guitar', 'lofi',
    'lo-fi', 'demo', 'ai cover', '1 hour', 'loop', 'shorts', 'edit', 'christmas', 'special',
    'teaser', 'snippet'
  ];
  for (const mod of badMods) {
    if (fullLow.includes(mod) && !qLower.includes(mod)) score -= 110;
  }
  return score;
}

let cachedAudiusHost = { url: '', expiresAt: 0 };
async function getAudiusHost() {
  if (cachedAudiusHost.url && cachedAudiusHost.expiresAt > Date.now()) {
    return cachedAudiusHost.url;
  }
  try {
    const res = await http.get('https://api.audius.co', { timeout: 5000 });
    const picked = res.data?.data?.[0];
    if (picked) {
      cachedAudiusHost = { url: picked, expiresAt: Date.now() + 60 * 60 * 1000 };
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
    for (const q of queries.slice(0, 2)) {
      if (!q) continue;
      const sr = await http.get(`${host}/v1/tracks/search?query=${encodeURIComponent(q)}`, { timeout: 6000 }).catch(() => null);
      for (const t of (sr?.data?.data || [])) {
        if (!t || !t.id || seen.has(t.id)) continue;
        seen.add(t.id);
        const dur = Number(t.duration || 0);
        const uploader = t.user?.name || '';
        const sc = scoreSongCandidate(t.title, uploader, dur, 0, rawQuery, meta);
        items.push({ track: t, score: sc });
      }
    }
    items.sort((a, b) => b.score - a.score);
    for (const best of items.slice(0, 2)) {
      if (best.score < 20) break;
      const streamUrl = `${host}/v1/tracks/${best.track.id}/stream`;
      const res = await axios.get(streamUrl, {
        responseType: 'arraybuffer',
        maxRedirects: 8,
        maxContentLength: 47 * 1024 * 1024,
        timeout: 22000
      }).catch(() => null);
      if (res && res.data && res.data.byteLength > 16384) {
        return {
          buffer: Buffer.from(res.data),
          contentType: String(res.headers?.['content-type'] || 'audio/mpeg').toLowerCase(),
          title: meta ? meta.trackName : best.track.title,
          artist: meta ? meta.artistName : (best.track.user?.name || 'Original Artist'),
          duration: Number(best.track.duration || (meta ? meta.durationSec : 0) || 0),
          thumbnailUrl: meta?.artworkUrl || best.track.artwork?.['480x480'] || ''
        };
      }
    }
  } catch (_) {}
  return null;
}

let cachedScClientId = { id: '', expiresAt: 0 };
async function getSoundCloudClientId() {
  if (cachedScClientId.id && cachedScClientId.expiresAt > Date.now()) {
    return cachedScClientId.id;
  }
  try {
    const home = await http.get('https://soundcloud.com/', { timeout: 6000, headers: { 'User-Agent': BROWSER_UA } });
    const scripts = [...String(home.data || '').matchAll(/https:\/\/a-v2\.sndcdn\.com\/assets\/[^"']+\.js/g)].map(m => m[0]);
    for (const sUrl of scripts.slice(-5)) {
      const js = await http.get(sUrl, { timeout: 6000 }).catch(() => null);
      const m = String(js?.data || '').match(/client_id:"([a-zA-Z0-9_-]{24,40})"/);
      if (m && m[1]) {
        cachedScClientId = { id: m[1], expiresAt: Date.now() + 6 * 60 * 60 * 1000 };
        return m[1];
      }
    }
  } catch (_) {}
  return '';
}

async function fetchSoundCloudBestSong(queries, rawQuery, meta) {
  try {
    const cid = await getSoundCloudClientId();
    if (!cid) return null;
    const seen = new Set();
    const items = [];
    for (const q of queries.slice(0, 2)) {
      if (!q) continue;
      const sr = await http.get('https://api-v2.soundcloud.com/search/tracks', {
        params: { q, client_id: cid, limit: 12 },
        timeout: 6000
      }).catch(() => null);
      for (const t of (sr?.data?.collection || [])) {
        if (!t || !t.id || seen.has(t.id)) continue;
        if (t.policy !== 'ALLOW') continue;
        seen.add(t.id);
        const dur = Math.round(Number(t.duration || 0) / 1000);
        if (dur < 45) continue;
        const sc = scoreSongCandidate(t.title, t.user?.username || '', dur, t.user?.verified ? 15 : 0, rawQuery, meta);
        items.push({ track: t, dur, score: sc });
      }
    }
    items.sort((a, b) => b.score - a.score);
    for (const best of items.slice(0, 2)) {
      if (best.score < 20) break;
      const transcodings = best.track.media?.transcodings || [];
      const prog = transcodings.find(x => x.format?.protocol === 'progressive' && String(x.format?.mime_type).includes('mpeg'));
      const aacHls = transcodings.find(x => x.preset === 'aac_96k' || (x.format?.protocol === 'hls' && String(x.format?.mime_type).includes('mp4')));
      const chosen = prog || aacHls;
      if (!chosen) continue;

      const resolved = await http.get(chosen.url, {
        params: { client_id: cid, track_authorization: best.track.track_authorization },
        timeout: 6000
      }).catch(() => null);
      const streamUrl = resolved?.data?.url;
      if (!streamUrl) continue;

      if (chosen.format?.protocol === 'progressive') {
        const res = await axios.get(streamUrl, {
          responseType: 'arraybuffer',
          maxContentLength: 47 * 1024 * 1024,
          timeout: 22000
        }).catch(() => null);
        if (res && res.data && res.data.byteLength > 16384) {
          return {
            buffer: Buffer.from(res.data),
            contentType: 'audio/mpeg',
            title: meta ? meta.trackName : best.track.title,
            artist: meta ? meta.artistName : (best.track.user?.username || 'Original Artist'),
            duration: best.dur || (meta ? meta.durationSec : 0) || 0,
            thumbnailUrl: meta?.artworkUrl || best.track.artwork_url || ''
          };
        }
      } else {
        const m3u8Res = await http.get(streamUrl, { timeout: 6000 }).catch(() => null);
        const m3u8Text = String(m3u8Res?.data || '');
        const segUrls = [];
        const initMatch = m3u8Text.match(/#EXT-X-MAP:URI="([^"]+)"/);
        if (initMatch && initMatch[1]) segUrls.push(initMatch[1]);
        for (const line of m3u8Text.split(/\r?\n/)) {
          const l = line.trim();
          if (l.startsWith('http')) segUrls.push(l);
        }
        if (segUrls.length === 0) continue;
        const chunks = [];
        let ok = true;
        for (let i = 0; i < segUrls.length; i += 12) {
          const batch = segUrls.slice(i, i + 12);
          const bufs = await Promise.all(
            batch.map(u => axios.get(u, { responseType: 'arraybuffer', timeout: 8000 }).then(r => Buffer.from(r.data)))
          ).catch(() => null);
          if (!bufs) { ok = false; break; }
          chunks.push(...bufs);
        }
        if (ok && chunks.length > 0) {
          const fullBuf = Buffer.concat(chunks);
          if (fullBuf.length > 16384) {
            return {
              buffer: fullBuf,
              contentType: 'audio/mp4',
              title: meta ? meta.trackName : best.track.title,
              artist: meta ? meta.artistName : (best.track.user?.username || 'Original Artist'),
              duration: best.dur || (meta ? meta.durationSec : 0) || 0,
              thumbnailUrl: meta?.artworkUrl || best.track.artwork_url || ''
            };
          }
        }
      }
    }
  } catch (_) {}
  return null;
}

function firstValidPromise(promises, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    let remaining = promises.length;
    if (remaining === 0) return resolve(null);
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);
    for (const p of promises) {
      Promise.resolve(p)
        .then((val) => {
          if (!settled && val && val.buffer && val.buffer.length > 16384) {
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

async function downloadSongByTitle(rawQuery) {
  const query = String(rawQuery || '').trim();
  if (!query) return { success: false };

  const task = (async () => {
    const meta = await resolveOfficialSongMetadata(query).catch(() => null);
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
    const audiusPromise = fetchAudiusBestSong(altQueries, query, meta).catch(() => null);
    const scPromise = fetchSoundCloudBestSong(altQueries, query, meta).catch(() => null);

    const ytDirectPromise = (async () => {
      const ranked = await ytRankedPromise;
      const good = ranked
        .map(c => ({ ...c, score: scoreSongCandidate(c.title, c.channel, c.durationSec, c.channel.toLowerCase().endsWith('- topic') ? 20 : 0, query, meta) }))
        .filter(c => c.score >= 20)
        .sort((a, b) => b.score - a.score);
      const cand = good[0];
      if (!cand) return null;
      const ytAudio = await fetchYouTubeDirect(cand.videoId, true).catch(() => null);
      if (!ytAudio || !ytAudio.url) return null;
      const dl = await downloadUrlWithMeta(ytAudio.url, ytAudio.headers || {}, 35 * 1024 * 1024).catch(() => null);
      if (!dl || !dl.buffer || dl.buffer.length <= 16384) return null;
      return {
        buffer: dl.buffer,
        contentType: dl.contentType || 'audio/mp4',
        url: ytAudio.url,
        title: meta ? meta.trackName : cand.title,
        artist: (meta ? meta.artistName : cand.channel.replace(/\s*-\s*Topic$/i, '').trim()) || 'Original Artist',
        duration: cand.durationSec || (meta ? meta.durationSec : 0) || 0,
        thumbnailUrl: meta ? meta.artworkUrl : ''
      };
    })();

    const fastWin = await firstValidPromise([ytDirectPromise, scPromise, audiusPromise], 7500);
    if (fastWin) {
      return { success: true, type: 'audio', requiresBufferUpload: true, ...fastWin };
    }

    const ytRanked = await ytRankedPromise;
    const orderedYt = ytRanked
      .map(c => ({ ...c, score: scoreSongCandidate(c.title, c.channel, c.durationSec, c.channel.toLowerCase().endsWith('- topic') ? 20 : 0, query, meta) }))
      .sort((a, b) => b.score - a.score);

    const cand = orderedYt.find((c) => !(c.durationSec > 0 && c.durationSec < 45));
    if (cand) {
      const notubeRes = await fetchYouTubeAudioViaNotube(cand.videoId).catch(() => null);
      if (notubeRes && notubeRes.buffer) {
        return {
          success: true,
          type: 'audio',
          buffer: notubeRes.buffer,
          contentType: notubeRes.contentType || 'audio/mpeg',
          url: notubeRes.url,
          title: meta ? meta.trackName : cand.title,
          artist: (meta ? meta.artistName : cand.channel.replace(/\s*-\s*Topic$/i, '').trim()) || 'Original Artist',
          duration: cand.durationSec || (meta ? meta.durationSec : 0) || 0,
          thumbnailUrl: meta ? meta.artworkUrl : '',
          requiresBufferUpload: true
        };
      }
    }

    return { success: false };
  })();

  return await Promise.race([
    task,
    new Promise((resolve) => setTimeout(() => resolve({ success: false, timedOut: true }), 18000))
  ]);
}

module.exports = {
  downloadMedia,
  downloadSongByTitle,
  downloadUrlAsBuffer,
  downloadUrlWithMeta
};
