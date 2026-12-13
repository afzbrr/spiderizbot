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
        const imgs = data.images.slice(0, 10);
        if (imgs.length === 1) {
          return {
            success: true,
            type: 'photo',
            url: imgs[0],
            title: data.title || 'TikTok Photo'
          };
        }
        return {
          success: true,
          type: 'photos',
          urls: imgs,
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
      const items = tweet.media.all
        .map(item => {
          if ((item.type === 'video' || item.type === 'gif') && item.url) {
            return { type: 'video', url: item.url };
          }
          if (item.type === 'photo' && item.url) {
            return { type: 'photo', url: item.url };
          }
          return null;
        })
        .filter(Boolean);
      const hasVideo = items.some(i => i.type === 'video');
      const hasPhoto = items.some(i => i.type === 'photo');
      const title = (tweet.text || 'X Media').slice(0, 120);
      if (hasVideo && hasPhoto) {
        return { success: true, type: 'mixed', items: items.slice(0, 10), title };
      }
      if (hasVideo) {
        if (items.length === 1) return { success: true, type: 'video', url: items[0].url, title };
        return { success: true, type: 'mixed', items: items.slice(0, 10), title };
      }
      if (items.length > 1) {
        return { success: true, type: 'photos', urls: items.map(i => i.url).slice(0, 10), title };
      }
      if (items.length === 1) {
        return { success: true, type: 'photo', url: items[0].url, title };
      }
    }
  } catch (_) {}

  try {
    const res = await http.get(`https://api.vxtwitter.com/${user}/status/${idOnly}`);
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
      if (vid) {
        return { success: true, type: 'video', url: vid.url, title };
      }
      if (imgs.length > 1) return { success: true, type: 'photos', urls: imgs.slice(0, 10), title };
      if (imgs.length === 1) return { success: true, type: 'photo', url: imgs[0], title };
    }
  } catch (_) {}
  return null;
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
      timeout: 10000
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
      const res = await http.get(endpoint, { headers, timeout: 12000 });
      const pd = res.data?.resource_response?.data;
      if (pd && pd.id) return pd;
    } catch (err) {
      if (attempt === 0 && err.response?.status === 403) continue;
    }
  }
  return null;
}

async function downloadPinterest(url) {
  let resolvedUrl = url;
  let pinId = (resolvedUrl.match(/\/pin\/(\d+)/) || [])[1] || '';
  let cachedHtml = '';

  // Resolve short links like pin.it/xxx to canonical /pin/<id>/
  if (!pinId) {
    try {
      const res = await http.get(url, {
        headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html,application/xhtml+xml' },
        timeout: 12000
      });
      cachedHtml = String(res.data || '');
      resolvedUrl = res.request?.res?.responseUrl || url;
      const canon = cachedHtml.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i)?.[1] || extractMetaTag(cachedHtml, 'og:url');
      pinId = (resolvedUrl.match(/\/pin\/(\d+)/) || [])[1] || ((canon || '').match(/\/pin\/(\d+)/) || [])[1] || '';
    } catch (_) {}
  }

  // Strategy 1: Authoritative Pinterest PinResource JSON API
  if (pinId) {
    const pin = await fetchPinterestPinJson(pinId);
    if (pin) {
      const title = pin.title || pin.grid_title || pin.seo_title || 'Pinterest Media';

      // Direct pin video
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

      // Story / Idea Pin multi-page videos or photos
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
          if (items.every(i => i.type === 'video')) {
            return items.length === 1
              ? { success: true, type: 'video', url: items[0].url, isHls: items[0].isHls, title, requiresBufferUpload: true }
              : { success: true, type: 'mixed', items: items.slice(0, 10), title, requiresBufferUpload: true };
          }
          return { success: true, type: 'mixed', items: items.slice(0, 10), title, requiresBufferUpload: true };
        }
        const photos = items.filter(i => i.type === 'photo').map(i => i.url);
        if (photos.length === 1) return { success: true, type: 'photo', url: photos[0], title };
        if (photos.length > 1) return { success: true, type: 'photos', urls: photos.slice(0, 10), title };
      }

      // Carousel photos
      if (Array.isArray(pin.carousel_data?.carousel_slots) && pin.carousel_data.carousel_slots.length > 0) {
        const urls = pin.carousel_data.carousel_slots
          .map(s => s.images?.orig?.url || s.images?.['736x']?.url || s.images?.['564x']?.url)
          .filter(Boolean);
        if (urls.length === 1) return { success: true, type: 'photo', url: urls[0], title };
        if (urls.length > 1) return { success: true, type: 'photos', urls: urls.slice(0, 10), title };
      }

      // NEVER return poster photo if pin explicitly declares itself a video
      if (pin.is_video || pin.is_playable) {
        const embedSrc = pin.embed?.src;
        if (embedSrc && /\.mp4/i.test(embedSrc)) {
          return { success: true, type: 'video', url: embedSrc, title };
        }
        return null;
      }

      const origImg = pin.images?.orig?.url || pin.images?.['736x']?.url || pin.images?.['564x']?.url;
      if (origImg) {
        return { success: true, type: 'photo', url: origImg, title };
      }
    }
  }

  // Strategy 2: Fallback HTML inspection (check videos BEFORE photos, strip <style> blocks)
  for (const ua of [BROWSER_UA, 'TelegramBot (like TwitterBot)']) {
    try {
      const html = (ua === BROWSER_UA && cachedHtml)
        ? cachedHtml
        : String((await http.get(resolvedUrl, { headers: { 'User-Agent': ua, 'Accept-Language': 'en-US,en;q=0.9' } })).data || '');
      const unesc = html.replace(/\\u002F/gi, '/').replace(/\\\//g, '/');

      const ogVid = extractMetaTag(html, 'og:video:secure_url') || extractMetaTag(html, 'og:video');
      if (ogVid && /^https?:\/\//i.test(ogVid)) {
        return { success: true, type: 'video', url: ogVid, title: extractMetaTag(html, 'og:title') || 'Pinterest Video', requiresBufferUpload: true };
      }

      const directMp4 = unesc.match(/https:\/\/v\.pinimg\.com\/videos\/[^\s"'<>\\]+\.mp4/i);
      if (directMp4 && directMp4[0]) {
        return { success: true, type: 'video', url: directMp4[0], title: extractMetaTag(html, 'og:title') || 'Pinterest Video', requiresBufferUpload: true };
      }

      const directHls = unesc.match(/https:\/\/v\.pinimg\.com\/videos\/[^\s"'<>\\]+\.m3u8/i);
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
        continue;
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
    } catch (_) {}
  }
  return null;
}

async function downloadFacebook(url) {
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

  let resolvedForMbasic = url;
  let lastHtml = '';
  let knownVideoLink = videoRegex.test(url);

  for (const hdrs of headerVariants) {
    try {
      const res = await http.get(url, { headers: hdrs, timeout: 15000 });
      const html = String(res.data || '');
      lastHtml = html;
      const finalUrl = res.request?.res?.responseUrl || url;
      resolvedForMbasic = finalUrl;

      const isPhotoLink = (photoRegex.test(url) || photoRegex.test(finalUrl)) && !videoRegex.test(finalUrl);
      const isVideoLink = videoRegex.test(url) || videoRegex.test(finalUrl);
      if (isVideoLink) knownVideoLink = true;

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
        knownVideoLink = true;
        continue;
      }

      // Only treat as photo when it's genuinely a photo/text post (never a video thumbnail!)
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
    } catch (_) {}
  }

  // Strategy 3: mbasic.facebook.com redirect link for video URLs
  try {
    const mbasicUrl = resolvedForMbasic
      .replace(/^https?:\/\/(?:www|m|web)\.facebook\.com/i, 'https://mbasic.facebook.com')
      .replace(/^https?:\/\/fb\.watch/i, 'https://mbasic.facebook.com');
    const mbRes = await http.get(mbasicUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
        Accept: 'text/html,application/xhtml+xml'
      },
      timeout: 12000
    });
    const mbHtml = String(mbRes.data || '');
    const redir = mbHtml.match(/\/video_redirect\/\?src=([^"'&]+)/i);
    if (redir && redir[1]) {
      const vidUrl = decodeURIComponent(decodeHtmlAttr(redir[1]));
      if (/^https?:\/\//i.test(vidUrl)) {
        return { success: true, type: 'video', url: vidUrl, title: 'Facebook Video', requiresBufferUpload: true };
      }
    }
  } catch (_) {}

  if (knownVideoLink || /"is_video":true/i.test(lastHtml)) {
    return null;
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

  const isReelLink = /instagram\.com\/(?:reel|reels|tv)\//i.test(resolvedUrl);
  const scMatch = resolvedUrl.match(/instagram\.com\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i);
  const shortcode = scMatch ? scMatch[1] : null;

  // Strategy 1: Embed page HTML (supports single photo, video/reel, and carousel slides)
  if (shortcode) {
    try {
      const res = await http.get(`https://www.instagram.com/p/${shortcode}/embed/captioned/`, {
        headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'en-US,en;q=0.9' }
      });
      const html = String(res.data || '');

      // Check embedded gql_data / contextJSON for carousel children first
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
      if (!isReelLink && !/"is_video":true/.test(html)) {
        const ogImg = extractMetaTag(html, 'og:image');
        if (ogImg && !ogImg.includes('rsrc.php')) {
          return { success: true, type: 'photo', url: ogImg, title: 'Instagram Photo', requiresBufferUpload: true };
        }
      }
    } catch (_) {}
  }

  return null;
}

async function downloadThreads(url) {
  for (const ua of [CRAWLER_UA, BROWSER_UA]) {
    try {
      const res = await http.get(url, {
        headers: {
          'User-Agent': ua,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
        }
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
      const [oembedRes, pageRes] = await Promise.allSettled([
        http.get(`https://open.spotify.com/oembed?url=${encodeURIComponent(url)}`, { timeout: 8000 }),
        http.get(url, { headers: { 'User-Agent': CRAWLER_UA }, timeout: 8000 })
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
  } else {
    try {
      const trackId = url.match(/[?&]i=(\d+)/)?.[1] || url.match(/\/(\d+)(?:\?|$)/)?.[1];
      if (trackId) {
        const itunes = await http.get(`https://itunes.apple.com/lookup?id=${trackId}`, { timeout: 8000 });
        const item = itunes.data?.results?.[0];
        if (item && item.trackName) {
          trackTitle = `${item.trackName} - ${item.artistName || ''}`.trim();
          searchQuery = trackTitle;
        }
      }
    } catch (_) {}
    if (!searchQuery) {
      try {
        const page = await http.get(url, { headers: { 'User-Agent': CRAWLER_UA }, timeout: 8000 });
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
  for (const vid of videoIds.slice(0, 3)) {
    const ytAudio = await fetchYouTubeDirect(vid, true);
    if (ytAudio) {
      return { ...ytAudio, title: trackTitle };
    }
  }
  // Fallback: iTunes audio preview if YouTube search hits rate/login check
  try {
    const itunes = await http.get(`https://itunes.apple.com/search?term=${encodeURIComponent(searchQuery)}&media=music&limit=1`, { timeout: 8000 });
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
        const fname = String(d.filename || d.url || '').toLowerCase();
        const isImg = /\.(?:jpg|jpeg|png|webp)(?:\?|$)/i.test(fname);
        return {
          success: true,
          type: (platform === 'spotify' || platform === 'am') ? 'audio' : (isImg ? 'photo' : 'video'),
          url: d.url,
          title: d.filename || `${platform.toUpperCase()} Download`
        };
      }
    } catch (_) {}
  }
  return null;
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
        timeout: 15000,
        headers: { ...baseHeaders, Range: `bytes=0-${chunkSize - 1}` },
        validateStatus: s => s === 200 || s === 206
      });
      const contentType = String(first.headers?.['content-type'] || '').toLowerCase();
      if (contentType.includes('text/html')) {
        throw new Error('Source returned HTML instead of media');
      }
      const firstBuf = Buffer.from(first.data);
      if (first.status === 200) {
        return { buffer: firstBuf, contentType };
      }
      const rangeHeader = String(first.headers?.['content-range'] || '');
      const total = Number(rangeHeader.split('/')[1] || 0);
      if (total > maxBytes) {
        throw new Error('Media exceeds Telegram size limit');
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
                timeout: 15000,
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
      if (err.message === 'Media exceeds Telegram size limit' || err.message === 'Source returned HTML instead of media') {
        throw err;
      }
    }
  }

  const res = await axios.get(mediaUrl, {
    responseType: 'arraybuffer',
    timeout: 45000,
    maxContentLength: maxBytes,
    maxBodyLength: maxBytes,
    headers: baseHeaders
  });
  const contentType = String(res.headers?.['content-type'] || '').toLowerCase();
  const buffer = Buffer.from(res.data);
  if (contentType.includes('text/html')) {
    throw new Error('Source returned HTML instead of media');
  }
  return { buffer, contentType };
}

async function downloadUrlAsBuffer(mediaUrl, extraHeaders = {}, maxBytes = 47 * 1024 * 1024) {
  const { buffer } = await downloadUrlWithMeta(mediaUrl, extraHeaders, maxBytes);
  return buffer;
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
  downloadUrlAsBuffer,
  downloadUrlWithMeta
};
