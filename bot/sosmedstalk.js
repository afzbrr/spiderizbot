const axios = require('axios');

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const TWITTERBOT_UA = 'Twitterbot/1.0';

const SOSMEDSTALK_COMMANDS = new Set([
  'sosmedstalk', 'stalk',
  'igstalk', 'stalkig',
  'ttstalk', 'stalktt', 'tiktokstalk',
  'xstalk', 'stalkx', 'twstalk',
  'ghstalk', 'githubstalk',
  'threadsstalk', 'ytstalk'
]);

function formatCountId(num) {
  const n = Number(num);
  if (!Number.isFinite(n) || n < 0) return '-';
  return Math.round(n).toLocaleString('id-ID');
}

function parseCompactNum(raw) {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const s = String(raw).replace(/,/g, '').trim().toUpperCase();
  if (s.endsWith('B')) return Math.round(parseFloat(s) * 1e9);
  if (s.endsWith('M')) return Math.round(parseFloat(s) * 1e6);
  if (s.endsWith('K')) return Math.round(parseFloat(s) * 1e3);
  const cleaned = s.replace(/[^0-9]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) && cleaned.length ? n : undefined;
}

function decodeHtml(s) {
  return String(s || '')
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#0*64;/g, '@')
    .replace(/&#x2022;/gi, '•')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#039;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

function sanitizeError(err, token) {
  let msg = String(err?.message || 'error tidak diketahui');
  if (token) msg = msg.split(token).join('[hidden]');
  msg = msg.replace(/https?:\/\/api\.telegram\.org\S*/gi, '[telegram]');
  return msg.slice(0, 120);
}

function normalizePlatform(raw) {
  const p = String(raw || '').toLowerCase().trim();
  if (['ig', 'instagram', 'insta'].includes(p)) return 'instagram';
  if (['tt', 'tiktok'].includes(p)) return 'tiktok';
  if (['x', 'twitter', 'tw'].includes(p)) return 'x';
  if (['gh', 'github'].includes(p)) return 'github';
  if (['threads', 'thread'].includes(p)) return 'threads';
  if (['yt', 'youtube'].includes(p)) return 'youtube';
  return '';
}

function cleanUsername(raw) {
  return String(raw || '')
    .trim()
    .replace(/^https?:\/\/(?:www\.|m\.|mobile\.)?[^/]+\//i, '')
    .replace(/^@+/, '')
    .split(/[/?#]/)[0]
    .replace(/^@+/, '')
    .trim();
}

function detectPlatformFromUrl(raw) {
  const s = String(raw || '').toLowerCase();
  if (/instagram\.com\//i.test(s)) return 'instagram';
  if (/tiktok\.com\//i.test(s)) return 'tiktok';
  if (/(?:x|twitter)\.com\//i.test(s)) return 'x';
  if (/github\.com\//i.test(s)) return 'github';
  if (/threads\.net\//i.test(s)) return 'threads';
  if (/youtube\.com\//i.test(s)) return 'youtube';
  return '';
}

// ---------- INSTAGRAM ----------
async function fetchIgWebApi(username) {
  const res = await axios.get(
    `https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`,
    {
      headers: {
        'User-Agent': BROWSER_UA,
        'x-ig-app-id': '936619743392459',
        Accept: 'application/json',
        Referer: `https://www.instagram.com/${username}/`
      },
      timeout: 6000
    }
  );
  const u = res.data?.data?.user;
  if (!u || !u.username) return null;
  return {
    username: u.username,
    fullName: u.full_name || '',
    id: u.id || '',
    biography: u.biography || '',
    externalUrl: u.external_url || '',
    followers: u.edge_followed_by?.count,
    following: u.edge_follow?.count,
    posts: u.edge_owner_to_timeline_media?.count,
    isVerified: Boolean(u.is_verified),
    isPrivate: Boolean(u.is_private),
    isBusiness: Boolean(u.is_business_account || u.is_professional_account),
    category: u.category_name || '',
    profilePic: u.profile_pic_url_hd || u.profile_pic_url || ''
  };
}

async function fetchIgEmbed(username, ua = TWITTERBOT_UA) {
  const res = await axios.get(`https://www.instagram.com/${encodeURIComponent(username)}/embed/`, {
    headers: { 'User-Agent': ua },
    timeout: 6500
  });
  const html = String(res.data || '');
  const m = html.match(/contextJSON":("(?:[^"\\]|\\.)*")/);
  if (!m || !m[1]) return null;
  const parsed = JSON.parse(JSON.parse(m[1]));
  const c = parsed?.context;
  if (!c || !c.username) return null;
  return {
    username: c.username,
    fullName: c.full_name || '',
    id: c.owner_id || '',
    biography: '',
    externalUrl: '',
    followers: c.followers_count,
    following: undefined,
    posts: c.posts_count,
    isVerified: Boolean(c.is_verified || c.verified),
    isPrivate: Boolean(c.is_private),
    hasStory: Boolean(c.has_public_story),
    pronouns: Array.isArray(c.pronouns) && c.pronouns.length ? c.pronouns.join('/') : '',
    profilePic: c.profile_pic_url || ''
  };
}

async function fetchIgMeta(username) {
  const res = await axios.get(`https://www.instagram.com/${encodeURIComponent(username)}/`, {
    headers: { 'User-Agent': TWITTERBOT_UA, 'Accept-Language': 'en-US,en;q=0.9' },
    timeout: 6500
  });
  const html = String(res.data || '');
  const descM =
    html.match(/property="og:description"\s+content="([^"]+)"/i) ||
    html.match(/name="description"\s+content="([^"]+)"/i);
  const titleM = html.match(/property="og:title"\s+content="([^"]+)"/i);
  const imgM = html.match(/property="og:image"\s+content="([^"]+)"/i);
  const title = titleM ? decodeHtml(titleM[1]) : '';
  const desc = descM ? decodeHtml(descM[1]) : '';
  if (!desc || /Login\s*•\s*Instagram|Welcome back to Instagram|Sign in to check out/i.test(`${title} ${desc}`)) {
    return null;
  }
  const folM = desc.match(/([\d.,]+[KMB]?)\s+Followers/i);
  const fingM = desc.match(/([\d.,]+[KMB]?)\s+Following/i);
  const postM = desc.match(/([\d.,]+[KMB]?)\s+Posts/i);
  const nameM = title.match(/^(.+?)\s*\(@/);
  return {
    username,
    fullName: nameM ? nameM[1].trim() : '',
    followers: folM ? parseCompactNum(folM[1]) : undefined,
    following: fingM ? parseCompactNum(fingM[1]) : undefined,
    posts: postM ? parseCompactNum(postM[1]) : undefined,
    profilePic: imgM ? decodeHtml(imgM[1]) : ''
  };
}

// ---------- THREADS (also serves as Meta fallback bridge for IG!) ----------
async function fetchThreadsProfile(username) {
  const res = await axios.get(`https://www.threads.net/@${encodeURIComponent(username)}`, {
    headers: { 'User-Agent': TWITTERBOT_UA, 'Accept-Language': 'en-US,en;q=0.9' },
    timeout: 6500
  });
  const html = String(res.data || '');
  const titleM = html.match(/property="og:title"\s+content="([^"]+)"/i);
  const descM = html.match(/property="og:description"\s+content="([^"]+)"/i);
  const imgM = html.match(/property="og:image"\s+content="([^"]+)"/i);
  const title = titleM ? decodeHtml(titleM[1]) : '';
  const desc = descM ? decodeHtml(descM[1]) : '';
  if (!title || /Threads\s*•\s*Log in|Log in with your Instagram/i.test(`${title} ${desc}`)) {
    return null;
  }
  const nameM = title.match(/^(.+?)\s*\(@/);
  const folM = desc.match(/([\d.,]+[KMB]?)\s+Followers/i);
  const thM = desc.match(/([\d.,]+[KMB]?)\s+Threads/i);
  let bio = desc
    .replace(/^[\d.,KMB\s]+Followers\s*•\s*/i, '')
    .replace(/^[\d.,KMB\s]+Threads\s*•?\s*/i, '')
    .replace(/\.?\s*See the latest conversations with @[\w.]+.*$/i, '')
    .trim();
  if (/^See the latest conversations/i.test(bio)) bio = '';

  return {
    platform: 'Threads',
    username,
    fullName: nameM ? nameM[1].trim() : username,
    biography: bio,
    followers: folM ? parseCompactNum(folM[1]) : undefined,
    postsLabel: 'Threads',
    posts: thM ? parseCompactNum(thM[1]) : undefined,
    profilePic: imgM ? decodeHtml(imgM[1]) : '',
    url: `https://www.threads.net/@${username}`
  };
}

async function fetchInstagramProfile(username) {
  const [webR, embTwR, metaR, thrR] = await Promise.allSettled([
    fetchIgWebApi(username),
    fetchIgEmbed(username, TWITTERBOT_UA),
    fetchIgMeta(username),
    fetchThreadsProfile(username)
  ]);

  const web = webR.status === 'fulfilled' ? webR.value : null;
  const emb = embTwR.status === 'fulfilled' ? embTwR.value : null;
  const meta = metaR.status === 'fulfilled' ? metaR.value : null;
  const thr = thrR.status === 'fulfilled' ? thrR.value : null;

  if (!web && !emb && !meta && !thr) {
    return { ok: false, restricted: true, platform: 'Instagram', username };
  }

  const fromThreadsOnly = !web && !emb && !meta && Boolean(thr);

  return {
    ok: true,
    profile: {
      platform: fromThreadsOnly ? 'Instagram (via Threads)' : 'Instagram',
      username: web?.username || emb?.username || thr?.username || username,
      fullName: web?.fullName || emb?.fullName || meta?.fullName || thr?.fullName || '-',
      id: web?.id || emb?.id || '',
      biography: web?.biography || thr?.biography || '',
      externalUrl: web?.externalUrl || '',
      followers: web?.followers ?? emb?.followers ?? meta?.followers ?? thr?.followers,
      following: web?.following ?? meta?.following,
      posts: web?.posts ?? emb?.posts ?? meta?.posts ?? thr?.posts,
      postsLabel: fromThreadsOnly ? 'Threads' : 'Postingan',
      isVerified: Boolean(web?.isVerified || emb?.isVerified),
      isPrivate: Boolean(web?.isPrivate || emb?.isPrivate),
      isBusiness: Boolean(web?.isBusiness),
      hasStory: Boolean(emb?.hasStory),
      category: web?.category || '',
      pronouns: emb?.pronouns || '',
      profilePic: web?.profilePic || emb?.profilePic || meta?.profilePic || thr?.profilePic || '',
      url: `https://www.instagram.com/${username}/`,
      note: fromThreadsOnly
        ? 'Info diambil lewat profil Threads yang terhubung dengan akun Instagram ini (IG membatasi akses tanpa login).'
        : ''
    }
  };
}

// ---------- TIKTOK ----------
async function fetchTikTokProfile(username) {
  try {
    const res = await axios.get(`https://www.tiktok.com/@${encodeURIComponent(username)}`, {
      headers: {
        'User-Agent': IPHONE_UA,
        'Accept-Language': 'en-US,en;q=0.9',
        Accept: 'text/html'
      },
      timeout: 7000
    });
    const html = String(res.data || '');
    const m = html.match(/id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/);
    if (m && m[1]) {
      const json = JSON.parse(m[1]);
      const detail = json?.__DEFAULT_SCOPE__?.['webapp.user-detail'];
      const info = detail?.userInfo;
      if (info && info.user && info.user.uniqueId) {
        const u = info.user;
        const s = info.stats || {};
        return {
          ok: true,
          profile: {
            platform: 'TikTok',
            username: u.uniqueId,
            fullName: u.nickname || u.uniqueId,
            id: u.id || '',
            biography: u.signature || '',
            followers: s.followerCount,
            following: s.followingCount,
            likes: s.heartCount ?? s.heart,
            posts: s.videoCount,
            postsLabel: 'Video',
            isVerified: Boolean(u.verified),
            isPrivate: Boolean(u.privateAccount),
            profilePic: u.avatarLarger || u.avatarMedium || u.avatarThumb || '',
            url: `https://www.tiktok.com/@${u.uniqueId}`
          }
        };
      }
    }
  } catch (_) {}

  // Fallback: TikTok oEmbed
  try {
    const oe = await axios.get(
      `https://www.tiktok.com/oembed?url=${encodeURIComponent(`https://www.tiktok.com/@${username}`)}`,
      { headers: { 'User-Agent': BROWSER_UA }, timeout: 6000 }
    );
    if (oe.data && oe.data.author_name) {
      return {
        ok: true,
        profile: {
          platform: 'TikTok',
          username,
          fullName: oe.data.author_name,
          biography: '',
          url: `https://www.tiktok.com/@${username}`
        }
      };
    }
  } catch (_) {}

  return { ok: false, notFound: true, platform: 'TikTok', username };
}

// ---------- X / TWITTER ----------
async function fetchXProfile(username) {
  try {
    const res = await axios.get(`https://api.vxtwitter.com/${encodeURIComponent(username)}`, {
      headers: { 'User-Agent': 'SpiderizBot/1.0' },
      timeout: 6500
    });
    const u = res.data;
    if (u && (u.screen_name || u.name)) {
      const pic = String(u.profile_image_url || '').replace('_normal.', '_400x400.');
      return {
        ok: true,
        profile: {
          platform: 'X (Twitter)',
          username: u.screen_name || username,
          fullName: u.name || username,
          id: u.id || '',
          biography: u.description || '',
          location: u.location || '',
          followers: u.followers_count,
          following: u.following_count,
          posts: u.tweet_count,
          postsLabel: 'Postingan',
          isPrivate: Boolean(u.protected),
          isVerified: Boolean(u.verified),
          profilePic: pic,
          url: `https://x.com/${u.screen_name || username}`
        }
      };
    }
  } catch (_) {}

  // Fallback: syndication
  try {
    const res = await axios.get(
      `https://syndication.twitter.com/srv/timeline-profile/screen-name/${encodeURIComponent(username)}`,
      { headers: { 'User-Agent': BROWSER_UA }, timeout: 6500 }
    );
    const m = String(res.data || '').match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (m && m[1]) {
      const j = JSON.parse(m[1]);
      const u = j?.props?.pageProps?.timeline?.entries?.[0]?.content?.tweet?.user;
      if (u && u.screen_name) {
        return {
          ok: true,
          profile: {
            platform: 'X (Twitter)',
            username: u.screen_name,
            fullName: u.name || u.screen_name,
            biography: u.description || '',
            location: u.location || '',
            followers: u.followers_count,
            following: u.friends_count,
            posts: u.statuses_count,
            postsLabel: 'Postingan',
            isPrivate: Boolean(u.protected),
            isVerified: Boolean(u.verified || u.is_blue_verified),
            profilePic: String(u.profile_image_url_https || '').replace('_normal.', '_400x400.'),
            url: `https://x.com/${u.screen_name}`
          }
        };
      }
    }
  } catch (_) {}

  return { ok: false, notFound: true, platform: 'X (Twitter)', username };
}

// ---------- GITHUB ----------
async function fetchGitHubProfile(username) {
  try {
    const res = await axios.get(`https://api.github.com/users/${encodeURIComponent(username)}`, {
      headers: { 'User-Agent': 'SpiderizBot/1.0', Accept: 'application/vnd.github+json' },
      timeout: 6500
    });
    const u = res.data;
    if (u && u.login) {
      return {
        ok: true,
        profile: {
          platform: 'GitHub',
          username: u.login,
          fullName: u.name || u.login,
          id: String(u.id || ''),
          biography: u.bio || '',
          location: u.location || '',
          externalUrl: u.blog || '',
          followers: u.followers,
          following: u.following,
          posts: u.public_repos,
          postsLabel: 'Repositori',
          profilePic: u.avatar_url || '',
          url: u.html_url || `https://github.com/${u.login}`
        }
      };
    }
  } catch (_) {}
  return { ok: false, notFound: true, platform: 'GitHub', username };
}

// ---------- YOUTUBE ----------
async function fetchYouTubeProfile(username) {
  const handle = username.replace(/^@+/, '');
  try {
    const res = await axios.get(`https://www.youtube.com/@${encodeURIComponent(handle)}`, {
      headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'en-US,en;q=0.9' },
      timeout: 7000
    });
    const html = String(res.data || '');
    const m = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
    if (!m || !m[1]) return { ok: false, notFound: true, platform: 'YouTube', username: handle };
    const j = JSON.parse(m[1]);
    const meta = j?.metadata?.channelMetadataRenderer;
    if (!meta || !meta.title) return { ok: false, notFound: true, platform: 'YouTube', username: handle };

    const rows =
      j?.header?.pageHeaderRenderer?.content?.pageHeaderViewModel?.metadata?.contentMetadataViewModel?.metadataRows || [];
    let subsText = '';
    let videosText = '';
    for (const r of rows) {
      for (const p of r.metadataParts || []) {
        const a11y = String(p.accessibilityLabel || '');
        if (/subscriber/i.test(a11y)) {
          const sm = a11y.match(/([\d.,]+(?:\s*(?:thousand|million|billion|[KMB]))?)\s*subscriber/i);
          if (sm) subsText = sm[1].trim();
          const vm = a11y.match(/([\d.,]+(?:\s*(?:thousand|million|billion|[KMB]))?)\s*video/i);
          if (vm) videosText = vm[1].trim();
        }
      }
    }
    const avatar = meta?.avatar?.thumbnails?.slice(-1)?.[0]?.url || '';
    return {
      ok: true,
      profile: {
        platform: 'YouTube',
        username: handle,
        fullName: meta.title,
        biography: meta.description || '',
        followersLabel: 'Subscriber',
        followersRaw: subsText || '-',
        postsLabel: 'Video',
        postsRaw: videosText || '-',
        profilePic: avatar,
        url: meta.vanityChannelUrl || `https://www.youtube.com/@${handle}`
      }
    };
  } catch (_) {
    return { ok: false, notFound: true, platform: 'YouTube', username: handle };
  }
}

function buildStalkCaption(p) {
  const badges = [];
  if (p.isVerified) badges.push('☑️ Verified');
  if (p.isPrivate) badges.push('🔒 Privat');
  if (p.isBusiness) badges.push('💼 Bisnis');
  if (p.hasStory) badges.push('🟢 Ada Story');

  const lines = [
    `╭━━〔 🔍 ${p.platform.toUpperCase()} STALK 〕━━`,
    `│ 👤 Nama      : ${p.fullName || '-'}`,
    `│ ✦ Username   : @${p.username}`,
    ...(p.id ? [`│ ◈ User ID    : ${p.id}`] : []),
    ...(p.pronouns ? [`│ 💬 Pronouns  : ${p.pronouns}`] : []),
    ...(p.category ? [`│ 🏷 Kategori  : ${p.category}`] : []),
    ...(p.location ? [`│ 📍 Lokasi    : ${p.location}`] : []),
    ...(p.followersRaw !== undefined
      ? [`│ 👥 ${(p.followersLabel || 'Followers').padEnd(9)} : ${p.followersRaw}`]
      : p.followers !== undefined
        ? [`│ 👥 ${(p.followersLabel || 'Followers').padEnd(9)} : ${formatCountId(p.followers)}`]
        : []),
    ...(p.following !== undefined ? [`│ ➕ Mengikuti : ${formatCountId(p.following)}`] : []),
    ...(p.likes !== undefined ? [`│ ❤️ Likes     : ${formatCountId(p.likes)}`] : []),
    ...(p.postsRaw !== undefined
      ? [`│ 📸 ${(p.postsLabel || 'Postingan').padEnd(9)} : ${p.postsRaw}`]
      : p.posts !== undefined
        ? [`│ 📸 ${(p.postsLabel || 'Postingan').padEnd(9)} : ${formatCountId(p.posts)}`]
        : []),
    ...(badges.length ? [`│ 🛡 Status    : ${badges.join(' • ')}`] : []),
    `╰━━━━━━━━━━━━━━━━━━`
  ];
  if (p.biography) lines.push(`\n📝 Bio:\n${p.biography.slice(0, 320)}`);
  if (p.externalUrl) lines.push(`\n🔗 Link: ${p.externalUrl}`);
  if (p.note) lines.push(`\nℹ️ ${p.note}`);
  if (p.url) lines.push(`\n🌐 ${p.url}`);
  return lines.join('\n').slice(0, 1024);
}

async function handleSosmedStalkCommand(ctx, rawCmd, argsText, hooks = {}) {
  const cmd = String(rawCmd || '').toLowerCase();
  const input = String(argsText || '').trim();

  // Determine platform + username
  let platform = '';
  let targetRaw = '';

  if (cmd === 'igstalk' || cmd === 'stalkig') {
    platform = 'instagram';
    targetRaw = input;
  } else if (cmd === 'ttstalk' || cmd === 'stalktt' || cmd === 'tiktokstalk') {
    platform = 'tiktok';
    targetRaw = input;
  } else if (cmd === 'xstalk' || cmd === 'stalkx' || cmd === 'twstalk') {
    platform = 'x';
    targetRaw = input;
  } else if (cmd === 'ghstalk' || cmd === 'githubstalk') {
    platform = 'github';
    targetRaw = input;
  } else if (cmd === 'threadsstalk') {
    platform = 'threads';
    targetRaw = input;
  } else if (cmd === 'ytstalk') {
    platform = 'youtube';
    targetRaw = input;
  } else {
    const parts = input.split(/\s+/).filter(Boolean);
    if (parts.length >= 2 && normalizePlatform(parts[0])) {
      platform = normalizePlatform(parts[0]);
      targetRaw = parts.slice(1).join(' ');
    } else if (parts.length === 1 && detectPlatformFromUrl(parts[0])) {
      platform = detectPlatformFromUrl(parts[0]);
      targetRaw = parts[0];
    } else {
      return ctx.reply(
        `Format pakai .sosmedstalk abangku:\n` +
        `• .sosmedstalk ig @jokowi\n` +
        `• .sosmedstalk tiktok @tiktok\n` +
        `• .sosmedstalk x @elonmusk\n` +
        `• .sosmedstalk threads @zuck\n` +
        `• .sosmedstalk youtube @MrBeast\n` +
        `• .sosmedstalk github torvalds`
      );
    }
  }

  const username = cleanUsername(targetRaw);
  if (!username || !/^[a-zA-Z0-9._-]{1,60}$/.test(username)) {
    return ctx.reply(`Username ${platform} tidak valid abangku! Contoh: .sosmedstalk ${platform === 'instagram' ? 'ig' : platform} @username`);
  }

  const token = (ctx?.telegram?.token || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  let limitCharged = false;
  const refund = () => {
    if (limitCharged && typeof hooks.refundLimit === 'function') {
      limitCharged = false;
      try { hooks.refundLimit(); } catch (_) {}
    }
  };

  try {
    if (typeof hooks.checkAndUseLimit === 'function') {
      const lim = hooks.checkAndUseLimit();
      if (lim && !lim.ok) {
        return ctx.reply(lim.message || 'Maaf limit kamu sudah habis abangku.');
      }
      limitCharged = true;
    }

    await ctx.reply('oke siap otw proses abangku, tunggu ya');
    ctx.sendChatAction('upload_photo').catch(() => {});

    let result;
    if (platform === 'instagram') result = await fetchInstagramProfile(username);
    else if (platform === 'tiktok') result = await fetchTikTokProfile(username);
    else if (platform === 'x') result = await fetchXProfile(username);
    else if (platform === 'github') result = await fetchGitHubProfile(username);
    else if (platform === 'youtube') result = await fetchYouTubeProfile(username);
    else if (platform === 'threads') {
      const t = await fetchThreadsProfile(username);
      result = t ? { ok: true, profile: t } : { ok: false, notFound: true, platform: 'Threads', username };
    }

    if (!result || !result.ok) {
      refund();
      if (platform === 'instagram') {
        return ctx.reply(
          `Maaf abangku, Instagram membatasi akses publik untuk @${username} (biasanya akun privat / belum ada di Threads / butuh login IG).\n` +
          `Link profilnya tetap bisa kamu buka langsung di:\nhttps://www.instagram.com/${username}/`
        );
      }
      return ctx.reply(`Akun ${result?.platform || platform} @${username} tidak ditemukan atau sedang dibatasi abangku.`);
    }

    const p = result.profile;
    const caption = buildStalkCaption(p);

    if (p.profilePic) {
      try {
        const referer =
          platform === 'instagram' ? 'https://www.instagram.com/'
            : platform === 'tiktok' ? 'https://www.tiktok.com/'
              : platform === 'x' ? 'https://x.com/'
                : undefined;
        const picRes = await axios.get(p.profilePic, {
          responseType: 'arraybuffer',
          headers: { 'User-Agent': BROWSER_UA, ...(referer ? { Referer: referer } : {}) },
          timeout: 8000,
          maxContentLength: 5 * 1024 * 1024
        });
        const picBuf = Buffer.from(picRes.data);
        if (picBuf.length > 512) {
          await ctx.replyWithPhoto({ source: picBuf, filename: `${p.username}.jpg` }, { caption });
          return true;
        }
      } catch (_) {}
      try {
        await ctx.replyWithPhoto(p.profilePic, { caption });
        return true;
      } catch (_) {}
    }

    await ctx.reply(caption);
    return true;
  } catch (err) {
    refund();
    const safeMsg = sanitizeError(err, token);
    console.error(`[SOSMEDSTALK:${platform}] ERROR:`, safeMsg);
    await ctx.reply(`Waduh gagal stalk ${platform} @${username} abangku (${safeMsg}), coba lagi ya.`);
    return true;
  }
}

module.exports = {
  SOSMEDSTALK_COMMANDS,
  handleSosmedStalkCommand,
  fetchInstagramProfile,
  fetchTikTokProfile,
  fetchXProfile,
  fetchGitHubProfile,
  fetchThreadsProfile,
  fetchYouTubeProfile
};
