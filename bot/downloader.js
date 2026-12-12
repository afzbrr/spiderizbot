const axios = require('axios');

const http = axios.create({
  timeout: 20000,
  headers: {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36',
    Accept: 'application/json'
  }
});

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
  return null;
}

async function downloadViaCobalt(url, isAudio = false) {
  const endpoints = [
    process.env.COBALT_API_URL,
    'https://api.cobalt.tools/'
  ].filter(Boolean);

  for (const endpoint of endpoints) {
    try {
      const headers = {
        Accept: 'application/json',
        'Content-Type': 'application/json'
      };
      if (process.env.DOWNLOADER_API_KEY) {
        headers.Authorization = `Api-Key ${process.env.DOWNLOADER_API_KEY}`;
      }
      const res = await http.post(
        endpoint,
        {
          url,
          downloadMode: isAudio ? 'audio' : 'auto',
          videoQuality: '720',
          tiktokFullAudio: true
        },
        { headers }
      );
      const d = res.data;
      if (!d) continue;
      if ((d.status === 'tunnel' || d.status === 'redirect') && d.url) {
        return {
          success: true,
          type: isAudio ? 'audio' : 'video',
          url: d.url,
          title: d.filename || 'Media Download'
        };
      }
      if (d.status === 'picker' && Array.isArray(d.picker) && d.picker.length > 0) {
        const photos = d.picker.filter(p => p.type === 'photo').map(p => p.url);
        if (photos.length > 0) {
          return { success: true, type: 'photos', urls: photos.slice(0, 10), title: 'Media Picker' };
        }
        if (d.picker[0] && d.picker[0].url) {
          return { success: true, type: 'video', url: d.picker[0].url, title: 'Media Download' };
        }
      }
    } catch (_) {}
  }
  return null;
}

async function downloadViaCustomApi(platform, url) {
  const apiKey = process.env.DOWNLOADER_API_KEY;
  if (!apiKey) return null;

  // Support standard Siputzx / Ryzen / custom RapidAPI style endpoints if key is configured
  const candidates = [
    `https://api.ryzendesu.vip/api/downloader/${platform}?url=${encodeURIComponent(url)}`,
    `https://api.siputzx.my.id/api/d/${platform}?url=${encodeURIComponent(url)}`
  ];

  for (const endpoint of candidates) {
    try {
      const res = await http.get(endpoint, {
        headers: { Authorization: `Bearer ${apiKey}`, 'x-api-key': apiKey }
      });
      const d = res.data?.data || res.data?.result || res.data;
      if (!d) continue;
      const mediaUrl = d.url || d.video || d.hd || d.sd || d.download || (Array.isArray(d) ? d[0]?.url : null);
      if (mediaUrl) {
        const isImg = /\.(jpg|jpeg|png|webp)(\?|$)/i.test(mediaUrl);
        return {
          success: true,
          type: platform === 'spotify' ? 'audio' : (isImg ? 'photo' : 'video'),
          url: mediaUrl,
          title: d.title || `${platform.toUpperCase()} Download`
        };
      }
    } catch (_) {}
  }
  return null;
}

async function downloadMedia(platform, url) {
  if (!url || !/^https?:\/\//i.test(url)) {
    return { success: false };
  }

  if (platform === 'tiktok') {
    const tt = await downloadTikTok(url);
    if (tt) return tt;
  }

  const isAudio = platform === 'spotify' || platform === 'am';
  const custom = await downloadViaCustomApi(platform, url);
  if (custom) return custom;

  const cobalt = await downloadViaCobalt(url, isAudio);
  if (cobalt) return cobalt;

  // Fallback public no-key endpoints for common platforms
  const fallbackEndpoints = {
    instagram: `https://api.ryzendesu.vip/api/downloader/igdl?url=${encodeURIComponent(url)}`,
    facebook: `https://api.ryzendesu.vip/api/downloader/fbdl?url=${encodeURIComponent(url)}`,
    youtube: `https://api.ryzendesu.vip/api/downloader/ytmp4?url=${encodeURIComponent(url)}`,
    spotify: `https://api.ryzendesu.vip/api/downloader/spotify?url=${encodeURIComponent(url)}`,
    x: `https://api.ryzendesu.vip/api/downloader/twitter?url=${encodeURIComponent(url)}`,
    threads: `https://api.ryzendesu.vip/api/downloader/threads?url=${encodeURIComponent(url)}`,
    pinterest: `https://api.ryzendesu.vip/api/downloader/pinterest?url=${encodeURIComponent(url)}`,
    capcut: `https://api.ryzendesu.vip/api/downloader/capcut?url=${encodeURIComponent(url)}`
  };

  if (fallbackEndpoints[platform]) {
    try {
      const res = await http.get(fallbackEndpoints[platform]);
      const d = res.data?.data || res.data?.result || res.data;
      const item = Array.isArray(d) ? d[0] : d;
      const mediaUrl = item?.url || item?.video || item?.hd || item?.link || item?.image;
      if (mediaUrl) {
        const isImg = /\.(jpg|jpeg|png|webp)(\?|$)/i.test(mediaUrl);
        return {
          success: true,
          type: isAudio ? 'audio' : (isImg ? 'photo' : 'video'),
          url: mediaUrl,
          title: item?.title || `${platform.toUpperCase()} Download`
        };
      }
    } catch (_) {}
  }

  return { success: false };
}

module.exports = {
  downloadMedia
};
