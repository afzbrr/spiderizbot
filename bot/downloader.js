const axios = require('axios');

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const CRAWLER_UA = 'WhatsApp/2.23.20.0 A';
const YT_VR_UA = 'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip';

const http = axios.create({
  timeout: 20000,
  maxRedirects: 8,
  headers: {
    'User-Agent': BROWSER_UA
  }
});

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
    }
  ];

  for (const cfg of clients) {
    try {
      const res = await http.post(
        'https://www.youtube.com/youtubei/v1/player?prettyPrint=false',
        { videoId, context: { client: cfg.client } },
        { headers: { 'Content-Type': 'application/json', 'User-Agent': cfg.ua } }
      );
      const data = res.data || {};
      if (data.playabilityStatus?.status && data.playabilityStatus.status !== 'OK') continue;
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
            title,
            requiresBufferUpload: true,
            headers: { 'User-Agent': cfg.ua }
          };
        }
      }

      const combined = (sd.formats || [])
        .filter(f => f.url)
        .sort((a, b) => (b.height || 0) - (a.height || 0));
      if (combined.length > 0) {
        return {
          success: true,
          type: 'video',
          url: combined[0].url,
          title,
          requiresBufferUpload: true,
          headers: { 'User-Agent': cfg.ua }
        };
      }
    } catch (_) {}
  }
  return null;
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

async function downloadTikTok(url) {
  try {
    const res = await http.post(
      'https://www.tikwm.com/api/',
      new URLSearchParams({ url, hd: '1' }).toString(),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
    );
    const data = res.data && res.data.data;
    if (data) {
      if (Array.isArray(data.images) && data.images.length > 0) {
        return {
          success: true,
          type: 'photos',
          urls: data.images.slice(0, 10),
          title: data.title || 'TikTok Slide'
        };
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
  } catch (_) {}

  // Fallback direct page scrape
  try {
    const res = await http.get(url, { headers: { 'User-Agent': BROWSER_UA } });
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
  } catch (_) {}
  return null;
}

async function downloadTwitterX(url) {
  const m = String(url).match(/(?:twitter\.com|x\.com|fxtwitter\.com|vxtwitter\.com)\/([^/?#]+)\/status\/(\d+)/i);
  const idOnly = m ? m[2] : (String(url).match(/status\/(\d+)/i)?.[1] || '');
  const user = m ? m[1] : 'i';
  if (!idOnly) return null;

  try {
    const res = await http.get(`https://api.fxtwitter.com/${user}/status/${idOnly}`);
    const tweet = res.data && res.data.tweet;
    if (tweet && tweet.media && Array.isArray(tweet.media.all) && tweet.media.all.length > 0) {
      const videos = tweet.media.all.filter(item => item.type === 'video' || item.type === 'gif');
      if (videos.length > 0 && videos[0].url) {
        return {
          success: true,
          type: 'video',
          url: videos[0].url,
          title: (tweet.text || 'X Video').slice(0, 120)
        };
      }
      const photos = tweet.media.all.filter(item => item.type === 'photo' && item.url).map(item => item.url);
      if (photos.length > 1) {
        return { success: true, type: 'photos', urls: photos.slice(0, 10), title: (tweet.text || 'X Photos').slice(0, 120) };
      }
      if (photos.length === 1) {
        return { success: true, type: 'photo', url: photos[0], title: (tweet.text || 'X Photo').slice(0, 120) };
      }
    }
  } catch (_) {}

  try {
    const res = await http.get(`https://api.vxtwitter.com/${user}/status/${idOnly}`);
    const media = res.data && res.data.media_extended;
    if (Array.isArray(media) && media.length > 0) {
      const vid = media.find(x => (x.type === 'video' || x.type === 'gif') && x.url);
      if (vid) {
        return { success: true, type: 'video', url: vid.url, title: (res.data.text || 'X Video').slice(0, 120) };
      }
      const imgs = media.filter(x => x.type === 'image' && x.url).map(x => x.url);
      if (imgs.length > 1) return { success: true, type: 'photos', urls: imgs.slice(0, 10), title: 'X Photos' };
      if (imgs.length === 1) return { success: true, type: 'photo', url: imgs[0], title: 'X Photo' };
    }
  } catch (_) {}
  return null;
}

async function downloadPinterest(url) {
  try {
    const res = await http.get(url, { headers: { 'User-Agent': CRAWLER_UA } });
    const html = String(res.data || '');
    const vidMatch = html.match(/https:\/\/v\d*\.pinimg\.com\/videos\/[^\s"'\\<>]+\.mp4/);
    if (vidMatch && vidMatch[0]) {
      return { success: true, type: 'video', url: vidMatch[0], title: 'Pinterest Video' };
    }
    const origImg = html.match(/https:\/\/i\.pinimg\.com\/originals\/[^\s"'\\<>]+\.(?:jpg|jpeg|png|webp)/i);
    if (origImg && origImg[0]) {
      return { success: true, type: 'photo', url: origImg[0], title: 'Pinterest Image' };
    }
    const ogImg = extractMetaTag(html, 'og:image');
    if (ogImg) {
      return { success: true, type: 'photo', url: ogImg.replace(/\/(?:236x|474x|564x|736x)\//, '/originals/'), title: 'Pinterest Image' };
    }
  } catch (_) {}
  return null;
}

async function downloadFacebook(url) {
  for (const ua of [BROWSER_UA, CRAWLER_UA]) {
    try {
      const res = await http.get(url, {
        headers: {
          'User-Agent': ua,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9'
        }
      });
      const html = String(res.data || '');
      const hd = html.match(/"browser_native_hd_url":"([^"]+)"/) || html.match(/"playable_url_quality_hd":"([^"]+)"/);
      const sd = html.match(/"browser_native_sd_url":"([^"]+)"/) || html.match(/"playable_url":"([^"]+)"/);
      const vidUrl = unescapeJsonUrl((hd && hd[1]) || (sd && sd[1]) || extractMetaTag(html, 'og:video:secure_url') || extractMetaTag(html, 'og:video'));
      if (vidUrl && /^https?:\/\//i.test(vidUrl)) {
        return {
          success: true,
          type: 'video',
          url: vidUrl,
          title: extractMetaTag(html, 'og:title') || 'Facebook Video',
          requiresBufferUpload: true
        };
      }
      const ogImg = extractMetaTag(html, 'og:image');
      if (ogImg && !ogImg.includes('rsrc.php')) {
        return { success: true, type: 'photo', url: ogImg, title: extractMetaTag(html, 'og:title') || 'Facebook Photo' };
      }
    } catch (_) {}
  }
  return null;
}

async function downloadInstagram(url) {
  // Resolve /share/ links first
  let resolvedUrl = url;
  if (/instagram\.com\/share\//i.test(url)) {
    try {
      const headRes = await http.get(url, { headers: { 'User-Agent': CRAWLER_UA } });
      if (headRes.request?.res?.responseUrl) {
        resolvedUrl = headRes.request.res.responseUrl;
      }
    } catch (_) {}
  }

  const scMatch = resolvedUrl.match(/instagram\.com\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i);
  const shortcode = scMatch ? scMatch[1] : null;

  // Strategy 1: Embed page HTML
  if (shortcode) {
    try {
      const res = await http.get(`https://www.instagram.com/p/${shortcode}/embed/captioned/`, {
        headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'en-US,en;q=0.9' }
      });
      const html = String(res.data || '');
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
    } catch (_) {}
  }

  // Strategy 2: Crawler OG tags on post URL
  for (const ua of [CRAWLER_UA, 'TelegramBot (like TwitterBot)']) {
    try {
      const res = await http.get(resolvedUrl, { headers: { 'User-Agent': ua } });
      const html = String(res.data || '');
      const ogVid = extractMetaTag(html, 'og:video:secure_url') || extractMetaTag(html, 'og:video');
      if (ogVid) {
        return { success: true, type: 'video', url: ogVid, title: 'Instagram Video', requiresBufferUpload: true };
      }
      const ogImg = extractMetaTag(html, 'og:image');
      if (ogImg && !ogImg.includes('rsrc.php')) {
        return { success: true, type: 'photo', url: ogImg, title: 'Instagram Photo', requiresBufferUpload: true };
      }
    } catch (_) {}
  }

  return null;
}

async function downloadThreads(url) {
  for (const ua of [CRAWLER_UA, BROWSER_UA]) {
    try {
      const res = await http.get(url, { headers: { 'User-Agent': ua } });
      const html = String(res.data || '');
      const vidMatch = html.match(/"video_versions":\[\{"type":\d+,"url":"([^"]+)"/) || html.match(/"url":"(https:[^"]+\.mp4[^"]*)"/);
      const ogVid = extractMetaTag(html, 'og:video:secure_url') || extractMetaTag(html, 'og:video');
      const vidUrl = unescapeJsonUrl((vidMatch && vidMatch[1]) || ogVid);
      if (vidUrl) {
        return { success: true, type: 'video', url: vidUrl, title: 'Threads Video', requiresBufferUpload: true };
      }
      const ogImg = extractMetaTag(html, 'og:image');
      if (ogImg && !ogImg.includes('rsrc.php')) {
        return { success: true, type: 'photo', url: ogImg, title: 'Threads Photo', requiresBufferUpload: true };
      }
    } catch (_) {}
  }
  return null;
}

async function downloadCapCut(url) {
  try {
    const res = await http.get(url, { headers: { 'User-Agent': BROWSER_UA } });
    const html = String(res.data || '');
    const vidMatch =
      html.match(/"videoUrl":"([^"]+)"/) ||
      html.match(/"video_url":"([^"]+)"/) ||
      html.match(/"playUrl":"([^"]+)"/) ||
      html.match(/"play_url":"([^"]+)"/);
    const ogVid = extractMetaTag(html, 'og:video') || extractMetaTag(html, 'og:video:secure_url');
    const vidUrl = unescapeJsonUrl((vidMatch && vidMatch[1]) || ogVid);
    if (vidUrl && /^https?:\/\//i.test(vidUrl)) {
      return { success: true, type: 'video', url: vidUrl, title: extractMetaTag(html, 'og:title') || 'CapCut Template', requiresBufferUpload: true };
    }
  } catch (_) {}
  return null;
}

async function downloadSpotifyOrAppleMusic(platform, url) {
  let searchQuery = '';
  let trackTitle = platform === 'spotify' ? 'Spotify Audio' : 'Apple Music Audio';

  if (platform === 'spotify') {
    try {
      const oembed = await http.get(`https://open.spotify.com/oembed?url=${encodeURIComponent(url)}`);
      if (oembed.data && oembed.data.title) {
        trackTitle = oembed.data.title;
        searchQuery = oembed.data.title;
      }
    } catch (_) {}
    try {
      const page = await http.get(url, { headers: { 'User-Agent': CRAWLER_UA } });
      const html = String(page.data || '');
      const rawTitle = (html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || '').replace(/\|\s*Spotify.*$/i, '').trim();
      const cleaned = decodeHtmlAttr(rawTitle).replace(/- Song, Lyrics, and Music Video by /i, ' - ').replace(/ - song and lyrics by /i, ' - ');
      if (cleaned) {
        trackTitle = cleaned;
        searchQuery = cleaned;
      }
    } catch (_) {}
  } else {
    try {
      const trackId = url.match(/[?&]i=(\d+)/)?.[1] || url.match(/\/(\d+)(?:\?|$)/)?.[1];
      if (trackId) {
        const itunes = await http.get(`https://itunes.apple.com/lookup?id=${trackId}`);
        const item = itunes.data?.results?.[0];
        if (item && item.trackName) {
          trackTitle = `${item.trackName} - ${item.artistName || ''}`.trim();
          searchQuery = trackTitle;
        }
      }
    } catch (_) {}
    if (!searchQuery) {
      try {
        const page = await http.get(url, { headers: { 'User-Agent': CRAWLER_UA } });
        const html = String(page.data || '');
        const rawTitle = (html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || '').replace(/on Apple Music.*$/i, '').trim();
        if (rawTitle) {
          trackTitle = decodeHtmlAttr(rawTitle);
          searchQuery = trackTitle;
        }
      } catch (_) {}
    }
  }

  if (!searchQuery) return null;
  const videoIds = await searchYouTubeVideoIds(`${searchQuery} official audio`);
  for (const vid of videoIds) {
    const ytAudio = await fetchYouTubeDirect(vid, true);
    if (ytAudio) {
      return { ...ytAudio, title: trackTitle };
    }
  }
  // Fallback: iTunes audio preview if YouTube search hits rate/login check
  try {
    const itunes = await http.get(`https://itunes.apple.com/search?term=${encodeURIComponent(searchQuery)}&media=music&limit=1`);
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
  } catch (_) {}
  return null;
}

async function downloadViaCustomApi(platform, url) {
  const apiKey = process.env.DOWNLOADER_API_KEY;
  const cobaltUrl = process.env.COBALT_API_URL;
  if (cobaltUrl) {
    try {
      const headers = { Accept: 'application/json', 'Content-Type': 'application/json' };
      if (apiKey) headers.Authorization = `Api-Key ${apiKey}`;
      const res = await http.post(cobaltUrl, {
        url,
        downloadMode: (platform === 'spotify' || platform === 'am') ? 'audio' : 'auto',
        videoQuality: '720'
      }, { headers });
      const d = res.data;
      if (d && (d.status === 'tunnel' || d.status === 'redirect') && d.url) {
        return {
          success: true,
          type: (platform === 'spotify' || platform === 'am') ? 'audio' : 'video',
          url: d.url,
          title: d.filename || `${platform.toUpperCase()} Download`
        };
      }
    } catch (_) {}
  }
  return null;
}

async function downloadUrlAsBuffer(mediaUrl, extraHeaders = {}, maxBytes = 47 * 1024 * 1024) {
  const res = await axios.get(mediaUrl, {
    responseType: 'arraybuffer',
    timeout: 45000,
    maxContentLength: maxBytes,
    maxBodyLength: maxBytes,
    headers: {
      'User-Agent': BROWSER_UA,
      ...extraHeaders
    }
  });
  return Buffer.from(res.data);
}

async function downloadMedia(platform, rawUrl) {
  const url = normalizeUrl(rawUrl);
  if (!url) return { success: false };

  const custom = await downloadViaCustomApi(platform, url);
  if (custom) return custom;

  if (platform === 'tiktok') {
    const res = await downloadTikTok(url);
    if (res) return res;
  }

  if (platform === 'youtube') {
    const vid = extractYouTubeId(url);
    const res = await fetchYouTubeDirect(vid, false);
    if (res) return res;
  }

  if (platform === 'spotify' || platform === 'am') {
    const res = await downloadSpotifyOrAppleMusic(platform, url);
    if (res) return res;
  }

  if (platform === 'x') {
    const res = await downloadTwitterX(url);
    if (res) return res;
  }

  if (platform === 'pinterest') {
    const res = await downloadPinterest(url);
    if (res) return res;
  }

  if (platform === 'facebook') {
    const res = await downloadFacebook(url);
    if (res) return res;
  }

  if (platform === 'instagram') {
    const res = await downloadInstagram(url);
    if (res) return res;
  }

  if (platform === 'threads') {
    const res = await downloadThreads(url);
    if (res) return res;
  }

  if (platform === 'capcut') {
    const res = await downloadCapCut(url);
    if (res) return res;
  }

  return { success: false };
}

module.exports = {
  downloadMedia,
  downloadUrlAsBuffer
};
