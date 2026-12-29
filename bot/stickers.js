const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { execFile } = require('child_process');
const axios = require('axios');
const sharp = require('sharp');
const opentype = require('opentype.js');

const STICKER_SIZE = 512;
const STATIC_MAX_BYTES = 500 * 1024;
const STATIC_HARD_LIMIT_BYTES = 512 * 1024;
const VIDEO_MAX_BYTES = 250 * 1024;
const STICKER_RETRY_DELAYS_MS = [1000, 2000, 3000];
const STICKER_UPLOAD_TIMEOUT_MS = 15000;
const PROCESSING_TEXT = 'oke siap otw proses abangku, tunggu ya';

const STICKER_COMMANDS = new Set([
  'brat',
  'bratvid',
  'qc',
  'stikerteksip',
  'fototeksip',
  'emojimix',
  'stiker',
  'toimage',
  'attp',
  'ttp'
]);

const QC_THEMES = {
  dark: { bg: '#181326', name: '#C084FC', text: '#FFFFFF', avatarBg: '#4C1D95' },
  hitam: { bg: '#111111', name: '#D4D4D8', text: '#FFFFFF', avatarBg: '#3F3F46' },
  pink: { bg: '#BE185D', name: '#FBCFE8', text: '#FFFFFF', avatarBg: '#9D174D' },
  ungu: { bg: '#6D28D9', name: '#DDD6FE', text: '#FFFFFF', avatarBg: '#5B21B6' },
  biru: { bg: '#1D4ED8', name: '#BFDBFE', text: '#FFFFFF', avatarBg: '#1E40AF' },
  merah: { bg: '#B91C1C', name: '#FECACA', text: '#FFFFFF', avatarBg: '#991B1B' },
  orange: { bg: '#C2410C', name: '#FED7AA', text: '#FFFFFF', avatarBg: '#9A3412' },
  kuning: { bg: '#CA8A04', name: '#FEF08A', text: '#FFFFFF', avatarBg: '#A16207' }
};

const ATTP_COLORS = [
  '#FFFFFF', // putih
  '#22FF44', // hijau terang
  '#FF2A2A', // merah
  '#2997FF', // biru
  '#FFE600', // kuning
  '#FF4DA6', // pink
  '#B44CFF'  // ungu
];

const FONTS_DIR = path.join(__dirname, 'assets', 'fonts');
let _regularFont = null;
let _boldFont = null;

function getRegularFont() {
  if (_regularFont) return _regularFont;
  const p = path.join(FONTS_DIR, 'NotoSans-Regular.ttf');
  if (fs.existsSync(p)) {
    const buf = fs.readFileSync(p);
    _regularFont = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  }
  return _regularFont;
}

function getBoldFont() {
  if (_boldFont) return _boldFont;
  const p = path.join(FONTS_DIR, 'NotoSans-Bold.ttf');
  if (fs.existsSync(p)) {
    const buf = fs.readFileSync(p);
    _boldFont = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  }
  return _boldFont || getRegularFont();
}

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

function makeTempDir(prefix = 'sp_stk_') {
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
        const msg = String(stderr || err.message || 'ffmpeg error').slice(-400);
        return reject(new Error(msg));
      }
      resolve();
    });
  });
}

function sanitizeText(raw, maxLen = 220) {
  return String(raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

function measureTextWidth(font, text, fontSize, letterSpacing = 0) {
  if (!font || !text) return 0;
  const glyphs = font.stringToGlyphs(text);
  const scale = fontSize / font.unitsPerEm;
  let width = 0;
  for (let i = 0; i < glyphs.length; i++) {
    if (i > 0) {
      width += font.getKerningValue(glyphs[i - 1], glyphs[i]) * scale;
    }
    width += (glyphs[i].advanceWidth || 0) * scale;
    if (i < glyphs.length - 1) width += letterSpacing;
  }
  return width;
}

function breakLongWord(font, word, maxWidth, fontSize, letterSpacing = 0) {
  if (measureTextWidth(font, word, fontSize, letterSpacing) <= maxWidth) {
    return [word];
  }
  const parts = [];
  let cur = '';
  for (const ch of Array.from(word)) {
    const next = cur + ch;
    if (cur && measureTextWidth(font, next, fontSize, letterSpacing) > maxWidth) {
      parts.push(cur);
      cur = ch;
    } else {
      cur = next;
    }
  }
  if (cur) parts.push(cur);
  return parts;
}

function wrapText(font, text, maxWidth, fontSize, letterSpacing = 0) {
  const paragraphs = String(text || '').split('\n');
  const lines = [];
  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      lines.push('');
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = '';
    for (const w of words) {
      const pieces = breakLongWord(font, w, maxWidth, fontSize, letterSpacing);
      for (const piece of pieces) {
        const candidate = current ? `${current} ${piece}` : piece;
        if (current && measureTextWidth(font, candidate, fontSize, letterSpacing) > maxWidth) {
          lines.push(current);
          current = piece;
        } else {
          current = candidate;
        }
      }
    }
    if (current) lines.push(current);
  }
  return lines.length > 0 ? lines : [''];
}

function buildTextPathSvg(font, text, x, baselineY, fontSize, options = {}) {
  if (!font || !text) return '';
  const {
    fill = '#000000',
    stroke = '',
    strokeWidth = 0,
    letterSpacing = 0,
    opacity = 1
  } = options;

  const glyphs = font.stringToGlyphs(text);
  const scale = fontSize / font.unitsPerEm;
  const combined = new opentype.Path();
  let cursorX = x;

  for (let i = 0; i < glyphs.length; i++) {
    const g = glyphs[i];
    if (i > 0) {
      cursorX += font.getKerningValue(glyphs[i - 1], g) * scale;
    }
    try {
      const gp = g.getPath(cursorX, baselineY, fontSize);
      if (gp && Array.isArray(gp.commands) && gp.commands.length > 0) {
        combined.extend(gp);
      }
    } catch (_) {}
    cursorX += (g.advanceWidth || 0) * scale + letterSpacing;
  }

  const d = combined.toPathData(2);
  if (!d) return '';
  const opAttr = opacity < 1 ? ` opacity="${Math.max(0, Math.min(1, opacity)).toFixed(2)}"` : '';
  if (stroke && strokeWidth > 0) {
    return `<g${opAttr}><path d="${d}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linejoin="round" stroke-linecap="round"/><path d="${d}" fill="${fill}"/></g>`;
  }
  return `<path d="${d}" fill="${fill}"${opAttr}/>`;
}

function fitTextLayout(font, text, maxWidth, maxHeight, options = {}) {
  const {
    minSize = 18,
    maxSize = 110,
    lineHeightRatio = 1.22,
    letterSpacing = 0
  } = options;

  for (let size = maxSize; size >= minSize; size -= 2) {
    const lines = wrapText(font, text, maxWidth, size, letterSpacing);
    const lineHeight = size * lineHeightRatio;
    const totalHeight = lines.length * lineHeight;
    if (totalHeight <= maxHeight) {
      return { fontSize: size, lines, lineHeight, totalHeight };
    }
  }
  const lines = wrapText(font, text, maxWidth, minSize, letterSpacing);
  const lineHeight = minSize * lineHeightRatio;
  return { fontSize: minSize, lines, lineHeight, totalHeight: lines.length * lineHeight };
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function encodeStaticWebp512(inputBuffer, options = {}) {
  const { transparent = true, exactSquare = true, maxBytes = STATIC_MAX_BYTES } = options;
  const qualities = [88, 76, 64, 52, 40, 30];
  let last = null;

  for (const quality of qualities) {
    let pipe = sharp(inputBuffer);
    if (exactSquare) {
      pipe = pipe.resize(STICKER_SIZE, STICKER_SIZE, {
        fit: 'contain',
        background: transparent ? { r: 0, g: 0, b: 0, alpha: 0 } : { r: 255, g: 255, b: 255, alpha: 1 }
      });
    } else {
      pipe = pipe.resize(STICKER_SIZE, STICKER_SIZE, {
        fit: 'inside',
        withoutEnlargement: false
      });
    }
    const buf = await pipe.webp({ quality, effort: 4 }).toBuffer();
    last = buf;
    if (buf.length <= maxBytes) return buf;
  }
  return last;
}

// ---------- 1. .brat ----------
function buildBratSvg(text, wordOpacities = null) {
  const font = getRegularFont();
  if (!font) throw new Error('Font NotoSans tidak ditemukan.');
  const padX = 22;
  const padY = 26;
  const scaleX = 0.74;
  const scaleY = 1.15;
  const logicalMaxW = (STICKER_SIZE - padX * 2) / scaleX;
  const logicalMaxH = (STICKER_SIZE - padY * 2) / scaleY;

  const layout = fitTextLayout(font, text, logicalMaxW, logicalMaxH, {
    minSize: 22,
    maxSize: 148,
    lineHeightRatio: 1.10,
    letterSpacing: -1.0
  });

  const paths = [];
  let wordCounter = 0;
  for (let i = 0; i < layout.lines.length; i++) {
    const line = layout.lines[i];
    if (!line) continue;
    const baselineY = (padY / scaleY) + (i + 0.85) * layout.lineHeight;
    if (!wordOpacities) {
      paths.push(
        buildTextPathSvg(font, line, padX / scaleX, baselineY, layout.fontSize, {
          fill: '#000000',
          letterSpacing: -1.0
        })
      );
    } else {
      const words = line.split(' ');
      let cursorX = padX / scaleX;
      const spaceW = measureTextWidth(font, ' ', layout.fontSize, -1.0);
      for (let wIdx = 0; wIdx < words.length; wIdx++) {
        const w = words[wIdx];
        const op = wordOpacities[wordCounter] !== undefined ? wordOpacities[wordCounter] : 0;
        if (op > 0.01) {
          paths.push(
            buildTextPathSvg(font, w, cursorX, baselineY, layout.fontSize, {
              fill: '#000000',
              letterSpacing: -1.0,
              opacity: op
            })
          );
        }
        cursorX += measureTextWidth(font, w, layout.fontSize, -1.0) + spaceW;
        wordCounter++;
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${STICKER_SIZE}" height="${STICKER_SIZE}" viewBox="0 0 ${STICKER_SIZE} ${STICKER_SIZE}">
    <rect width="${STICKER_SIZE}" height="${STICKER_SIZE}" fill="#FFFFFF"/>
    <g transform="scale(${scaleX}, ${scaleY})">${paths.join('')}</g>
  </svg>`;
}

async function encodeCrispWebp(pngBuf, fallbackOpts) {
  const lossless = await sharp(pngBuf)
    .webp({ lossless: true, effort: 5 })
    .toBuffer();
  if (lossless.length < STATIC_HARD_LIMIT_BYTES) return lossless;
  return encodeStaticWebp512(pngBuf, fallbackOpts);
}

async function createBratSticker(rawText) {
  const text = sanitizeText(rawText, 180);
  if (!text) throw new Error('Teks kosong.');
  const svg = buildBratSvg(text, null);
  const png = await sharp(Buffer.from(svg))
    .blur(0.70)
    .png()
    .toBuffer();
  return encodeCrispWebp(png, { transparent: false, exactSquare: true });
}

// ---------- 2. .bratvid ----------
async function createBratVidSticker(rawText) {
  const text = sanitizeText(rawText, 160);
  if (!text) throw new Error('Teks kosong.');

  // Count wrapped words so opacity indices match buildBratSvg line-splitting
  const font = getRegularFont();
  const scaleX = 0.74;
  const scaleY = 1.15;
  const padX = 22;
  const padY = 26;
  const layout = fitTextLayout(font, text, (STICKER_SIZE - padX * 2) / scaleX, (STICKER_SIZE - padY * 2) / scaleY, {
    minSize: 22,
    maxSize: 148,
    lineHeightRatio: 1.10,
    letterSpacing: -1.0
  });
  const totalWords = layout.lines.reduce((acc, l) => acc + (l ? l.split(' ').length : 0), 0);
  if (totalWords === 0) throw new Error('Teks kosong.');

  const dir = makeTempDir('sp_bratvid_');
  try {
    const fps = 12;
    const totalFrames = 34; // ~2.83s (strictly under Telegram 3.0s video sticker cap)
    // Reserve last ~8 frames (~0.66s) holding the complete phrase before looping
    const revealSpanFrames = Math.max(6, Math.min(24, totalWords * 6));
    const perWordFrames = revealSpanFrames / totalWords;

    const frameSvgs = [];
    for (let f = 0; f < totalFrames; f++) {
      const opacities = [];
      for (let w = 0; w < totalWords; w++) {
        const startF = w * perWordFrames;
        const fadeLen = Math.max(2, Math.min(4, perWordFrames * 0.75));
        if (f < startF) {
          opacities.push(0);
        } else if (f >= startF + fadeLen) {
          opacities.push(1);
        } else {
          const t = (f - startF) / fadeLen;
          // Smooth fade from light faded (0.15) to crisp solid black (1.0)
          opacities.push(0.15 + 0.85 * t);
        }
      }
      frameSvgs.push(buildBratSvg(text, opacities));
    }

    for (let f = 0; f < frameSvgs.length; f++) {
      const outPath = path.join(dir, `frame_${String(f).padStart(3, '0')}.png`);
      await sharp(Buffer.from(frameSvgs[f]))
        .blur(0.65)
        .png({ compressionLevel: 6 })
        .toFile(outPath);
    }

    const webmPath = path.join(dir, 'bratvid.webm');
    const crfs = [26, 32, 38, 44];
    let buf = null;
    for (const crf of crfs) {
      await runFfmpeg([
        '-y',
        '-framerate', String(fps),
        '-i', path.join(dir, 'frame_%03d.png'),
        '-c:v', 'libvpx-vp9',
        '-pix_fmt', 'yuv420p',
        '-b:v', '0',
        '-crf', String(crf),
        '-deadline', 'good',
        '-cpu-used', '4',
        '-an',
        '-t', '2.9',
        webmPath
      ]);
      buf = fs.readFileSync(webmPath);
      if (buf.length <= VIDEO_MAX_BYTES) return buf;
    }
    return buf;
  } finally {
    cleanupDir(dir);
  }
}

// ---------- 3. .qc ----------
async function fetchAvatarCirclePng(ctx, fromUser, size, fallbackBg) {
  let avatarBuf = null;
  if (ctx && ctx.telegram && fromUser && fromUser.id) {
    try {
      const photos = await ctx.telegram.getUserProfilePhotos(Number(fromUser.id), 0, 1);
      if (photos && photos.total_count > 0 && photos.photos && photos.photos[0] && photos.photos[0].length > 0) {
        const picked = photos.photos[0][photos.photos[0].length - 1];
        const link = await ctx.telegram.getFileLink(picked.file_id);
        const res = await axios.get(link.href, { responseType: 'arraybuffer', timeout: 10000 });
        avatarBuf = Buffer.from(res.data);
      }
    } catch (_) {
      avatarBuf = null;
    }
  }

  const circleMask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#FFFFFF"/></svg>`
  );

  if (avatarBuf) {
    try {
      return await sharp(avatarBuf)
        .resize(size, size, { fit: 'cover' })
        .composite([{ input: circleMask, blend: 'dest-in' }])
        .png()
        .toBuffer();
    } catch (_) {}
  }

  const displayName = [fromUser && fromUser.first_name, fromUser && fromUser.last_name]
    .filter(Boolean)
    .join(' ') || (fromUser && fromUser.username) || 'U';
  const words = displayName.trim().split(/\s+/);
  const initials = (words.length >= 2
    ? words[0][0] + words[1][0]
    : Array.from(words[0] || 'U').slice(0, 2).join('')
  ).toUpperCase();

  const boldFont = getBoldFont();
  const fsSize = Math.round(size * 0.42);
  const tw = measureTextWidth(boldFont, initials, fsSize);
  const textPath = buildTextPathSvg(boldFont, initials, (size - tw) / 2, size * 0.65, fsSize, {
    fill: '#FFFFFF'
  });

  const fallbackSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
    <circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="${fallbackBg}"/>
    ${textPath}
  </svg>`;
  return sharp(Buffer.from(fallbackSvg)).png().toBuffer();
}

async function createQcSticker(ctx, fromUser, colorKey, rawText) {
  const text = sanitizeText(rawText, 240);
  if (!text) throw new Error('Teks kosong.');

  const theme = QC_THEMES[colorKey] || QC_THEMES.dark;
  const regFont = getRegularFont();
  const boldFont = getBoldFont();
  if (!regFont || !boldFont) throw new Error('Font NotoSans tidak ditemukan.');

  const senderName = (
    [fromUser && fromUser.first_name, fromUser && fromUser.last_name].filter(Boolean).join(' ') ||
    (fromUser && fromUser.username) ||
    'Pengguna'
  ).trim().slice(0, 32);

  const avatarSize = 80;
  const marginX = 12;
  const gap = 10;
  const rightSafe = 24;
  const topSafe = 16;
  const bottomSafe = 54;
  const bubbleX = marginX + avatarSize + gap;
  const bubbleMaxW = STICKER_SIZE - bubbleX - rightSafe;
  const padX = 22;
  const padTop = 15;
  const padBot = 17;
  const nameSize = 26;
  const innerMaxW = bubbleMaxW - padX * 2;
  const maxTextH = STICKER_SIZE - topSafe - bottomSafe - padTop - padBot - Math.ceil(nameSize * 1.18) - 6;

  const textLayout = fitTextLayout(regFont, text, innerMaxW, Math.max(120, maxTextH), {
    minSize: 18,
    maxSize: 34,
    lineHeightRatio: 1.22
  });

  // Measure actual bubble width tightly to text/name
  const nameW = measureTextWidth(boldFont, senderName, nameSize);
  let widestLine = nameW;
  for (const line of textLayout.lines) {
    widestLine = Math.max(widestLine, measureTextWidth(regFont, line, textLayout.fontSize));
  }
  const bubbleW = Math.min(bubbleMaxW, Math.max(180, Math.ceil(widestLine + padX * 2)));
  const bubbleH = Math.min(
    STICKER_SIZE - topSafe - bottomSafe,
    Math.ceil(padTop + nameSize * 1.18 + 6 + textLayout.totalHeight + padBot)
  );
  // Reserve clean bottom-right transparent space so Telegram's floating timestamp never covers the quote card
  const contentH = Math.max(avatarSize, bubbleH);
  const canvasH = Math.min(STICKER_SIZE, contentH + topSafe + bottomSafe);
  const bubbleY = topSafe + Math.max(0, Math.round((contentH - bubbleH) / 2));
  const avatarY = bubbleY + bubbleH - avatarSize;

  // Seamless Telegram-style bottom-left tail fused into the rounded bubble corner
  const bBottom = bubbleY + bubbleH;
  const tailPath =
    `M ${bubbleX + 26} ${bBottom} ` +
    `L ${bubbleX - 11} ${bBottom} ` +
    `Q ${bubbleX} ${bBottom - 8} ${bubbleX} ${bBottom - 24} ` +
    `L ${bubbleX + 26} ${bBottom - 24} Z`;

  const nameSvg = buildTextPathSvg(
    boldFont,
    senderName,
    bubbleX + padX,
    bubbleY + padTop + nameSize * 0.88,
    nameSize,
    { fill: theme.name }
  );

  const bodySvgs = [];
  const bodyStartY = bubbleY + padTop + nameSize * 1.18 + 6;
  for (let i = 0; i < textLayout.lines.length; i++) {
    const line = textLayout.lines[i];
    if (!line) continue;
    bodySvgs.push(
      buildTextPathSvg(
        regFont,
        line,
        bubbleX + padX,
        bodyStartY + (i + 0.84) * textLayout.lineHeight,
        textLayout.fontSize,
        { fill: theme.text }
      )
    );
  }

  const cardSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${STICKER_SIZE}" height="${canvasH}" viewBox="0 0 ${STICKER_SIZE} ${canvasH}">
    <path d="${tailPath}" fill="${theme.bg}"/>
    <rect x="${bubbleX}" y="${bubbleY}" width="${bubbleW}" height="${bubbleH}" rx="22" ry="22" fill="${theme.bg}"/>
    ${nameSvg}
    ${bodySvgs.join('')}
  </svg>`;

  const avatarPng = await fetchAvatarCirclePng(ctx, fromUser, avatarSize, theme.avatarBg);
  const composed = await sharp(Buffer.from(cardSvg))
    .composite([{ input: avatarPng, left: marginX, top: avatarY }])
    .png()
    .toBuffer();

  return encodeCrispWebp(composed, { transparent: true, exactSquare: false });
}

// ---------- 4. .stikerteksip (iPhone WhatsApp Dark Mode) ----------
const EMOJI_ASSETS_DIR = path.join(__dirname, 'assets', 'emoji');
const IP_REACTION_EMOJI_FILES = [
  '1f44d.png',     // 👍
  '2764-fe0f.png', // ❤️
  '1f602.png',     // 😂
  '1f62e.png',     // 😮
  '1f622.png',     // 😢
  '1f64f.png'      // 🙏
];
const _ipEmojiCache = new Map();

async function getResizedEmojiPng(filename, size) {
  const key = `${filename}_${size}`;
  if (_ipEmojiCache.has(key)) return _ipEmojiCache.get(key);
  const fullPath = path.join(EMOJI_ASSETS_DIR, filename);
  if (!fs.existsSync(fullPath)) return null;
  let pipe = sharp(fullPath)
    .resize(size, size, { fit: 'contain', kernel: 'lanczos3', background: { r: 0, g: 0, b: 0, alpha: 0 } });
  if (size > 64) {
    pipe = pipe.sharpen({ sigma: 0.45, m1: 0.4, m2: 0.8 });
  }
  const buf = await pipe.png().toBuffer();
  _ipEmojiCache.set(key, buf);
  return buf;
}

function getCurrentWibTimeDot() {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).formatToParts(new Date());
    const hh = (parts.find((p) => p.type === 'hour') || { value: '12' }).value;
    const mm = (parts.find((p) => p.type === 'minute') || { value: '43' }).value;
    return `${hh}.${mm}`;
  } catch (_) {
    return '12.43';
  }
}

function buildIpMenuIconSvg(type, cx, cy, color = '#F2F2F7', scale = 1) {
  const s = scale.toFixed(3);
  const t = `translate(${cx.toFixed(2)}, ${cy.toFixed(2)}) scale(${s})`;
  const sw = '1.9';
  switch (type) {
    case 'star':
      return `<g transform="${t}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">
        <polygon points="0,-9.5 2.7,-3.2 9.5,-2.5 4.4,2 5.9,8.7 0,5.2 -5.9,8.7 -4.4,2 -9.5,-2.5 -2.7,-3.2"/>
      </g>`;
    case 'reply':
      return `<g transform="${t}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">
        <path d="M -2 -8 L -10 -1 L -2 6"/>
        <path d="M -9 -1 L 1 -1 C 6.5 -1 10 2.2 10 7.5 C 7.6 4.4 4.5 3.1 -0.5 3.1 L -2 3.1"/>
      </g>`;
    case 'forward':
      return `<g transform="${t}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">
        <path d="M 2 -8 L 10 -1 L 2 6"/>
        <path d="M 9 -1 L -1 -1 C -6.5 -1 -10 2.2 -10 7.5 C -7.6 4.4 -4.5 3.1 0.5 3.1 L 2 3.1"/>
      </g>`;
    case 'copy':
      return `<g transform="${t}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">
        <rect x="-8" y="-9" width="11" height="13.5" rx="2.2"/>
        <path d="M -3 -4.5 L 5 -4.5 C 6.2 -4.5 7.2 -3.5 7.2 -2.3 L 7.2 7 C 7.2 8.2 6.2 9.2 5 9.2 L -1.5 9.2 C -2.7 9.2 -3.7 8.2 -3.7 7 L -3.7 -2.3"/>
      </g>`;
    case 'report':
      return `<g transform="${t}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">
        <path d="M 0 -9.2 L 9.8 8 L -9.8 8 Z"/>
        <line x1="0" y1="-3.4" x2="0" y2="2.3"/>
        <circle cx="0" cy="5.3" r="0.95" fill="${color}" stroke="none"/>
      </g>`;
    case 'trash':
      return `<g transform="${t}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">
        <line x1="-8.5" y1="-6" x2="8.5" y2="-6"/>
        <path d="M -3.5 -6 L -3.5 -8.2 C -3.5 -8.9 -2.9 -9.5 -2.2 -9.5 L 2.2 -9.5 C 2.9 -9.5 3.5 -8.9 3.5 -8.2 L 3.5 -6"/>
        <path d="M -6.3 -6 L -5.5 7 C -5.4 8.2 -4.4 9.1 -3.2 9.1 L 3.2 9.1 C 4.4 9.1 5.4 8.2 5.5 7 L 6.3 -6"/>
        <line x1="-2.2" y1="-2.5" x2="-1.9" y2="5.4"/>
        <line x1="2.2" y1="-2.5" x2="1.9" y2="5.4"/>
      </g>`;
    default:
      return '';
  }
}

// Bounded cache so running .toimage on a .stikerteksip sticker re-renders true vector HD (1200x2560)
const _stikerTeksIpMetaCache = new Map();
const MAX_IP_META_CACHE = 120;

function rememberStikerTeksIpMeta(fileUniqueId, text, timeText) {
  if (!fileUniqueId || !text) return;
  if (_stikerTeksIpMetaCache.size >= MAX_IP_META_CACHE) {
    const firstKey = _stikerTeksIpMetaCache.keys().next().value;
    if (firstKey) _stikerTeksIpMetaCache.delete(firstKey);
  }
  _stikerTeksIpMetaCache.set(String(fileUniqueId), { text, timeText });
}

async function renderStikerTeksIpFlatPng(rawText, fixedTimeText = null, renderScale = 2) {
  const text = sanitizeText(rawText, 180);
  if (!text) throw new Error('Teks kosong.');
  const regFont = getRegularFont();
  const boldFont = getBoldFont();
  if (!regFont || !boldFont) throw new Error('Font NotoSans tidak ditemukan.');

  // Logical design space stays 480x1024; SVG rasterizes natively at renderScale (e.g. 960x2048 or 1200x2560)
  const W = 480;
  const H = 1024;
  const safeScale = Math.max(1, Math.min(3, Number(renderScale) || 2));
  const outW = Math.round(W * safeScale);
  const outH = Math.round(H * safeScale);
  const timeText = fixedTimeText || getCurrentWibTimeDot();

  // 1. Blurred dark WhatsApp wallpaper background (full-bleed straight edges, no white corner artifacts)
  // Blur at base 480x1024 and smoothly scale up (fast & banding-free), while vector overlay renders natively at outW x outH.
  const bgSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    <rect width="${W}" height="${H}" fill="#141316"/>
    <!-- Subtle blurred top header bar & avatar -->
    <rect x="0" y="0" width="${W}" height="108" fill="#1D1C20" opacity="0.92"/>
    <circle cx="116" cy="74" r="30" fill="#3D392E" opacity="0.58"/>
    <rect x="160" y="60" width="130" height="22" rx="11" fill="#2B2A2F" opacity="0.55"/>
    <!-- Subtle blurred outgoing dark-green WhatsApp bubbles on right -->
    <rect x="266" y="138" width="194" height="108" rx="28" fill="#1F4A36" opacity="0.72"/>
    <rect x="224" y="348" width="236" height="44" rx="22" fill="#24523C" opacity="0.70"/>
    <rect x="186" y="746" width="274" height="62" rx="26" fill="#1C4633" opacity="0.68"/>
    <rect x="311" y="832" width="149" height="48" rx="24" fill="#244E3A" opacity="0.64"/>
    <!-- Subtle blurred incoming dark-grey bubbles & warm muted tints -->
    <rect x="26" y="256" width="220" height="60" rx="24" fill="#252429" opacity="0.64"/>
    <rect x="24" y="640" width="270" height="84" rx="24" fill="#27252B" opacity="0.52"/>
    <ellipse cx="90" cy="870" rx="135" ry="46" fill="#242328" opacity="0.56"/>
    <ellipse cx="366" cy="515" rx="110" ry="70" fill="#2A262D" opacity="0.46"/>
    <ellipse cx="316" cy="185" rx="75" ry="45" fill="#46412E" opacity="0.34"/>
    <!-- Subtle blurred bottom input bar -->
    <rect x="18" y="948" width="444" height="48" rx="24" fill="#222126" opacity="0.78"/>
  </svg>`;

  const blurredBg = await sharp(Buffer.from(bgSvg))
    .blur(26)
    .resize(outW, outH, { fit: 'fill', kernel: 'lanczos3' })
    .png()
    .toBuffer();

  // 2. Dark iOS Status Bar: Jam (left) + Garis Jaringan (Signal) + Wi-Fi + Baterai (right)
  const statusTimePath = buildTextPathSvg(boldFont, timeText, 30, 42, 24.5, { fill: '#FFFFFF' });
  const statusBarSvg = `
    ${statusTimePath}
    <!-- Cellular signal bars (garis jaringan) -->
    <g fill="#FFFFFF">
      <rect x="336" y="35" width="4.6" height="9" rx="1.6"/>
      <rect x="343.6" y="31" width="4.6" height="13" rx="1.6"/>
      <rect x="351.2" y="26.5" width="4.6" height="17.5" rx="1.6"/>
      <rect x="358.8" y="22" width="4.6" height="22" rx="1.6"/>
    </g>
    <!-- Wi-Fi icon -->
    <g fill="none" stroke="#FFFFFF" stroke-width="2.8" stroke-linecap="round">
      <path d="M 375 29 Q 388 18 401 29"/>
      <path d="M 379.5 34.2 Q 388 26.8 396.5 34.2"/>
      <path d="M 384 39.2 Q 388 35.6 392 39.2"/>
    </g>
    <circle cx="388" cy="43.2" r="2.3" fill="#FFFFFF"/>
    <!-- Battery icon -->
    <rect x="414" y="24" width="38" height="20" rx="5" fill="none" stroke="#FFFFFF" stroke-opacity="0.82" stroke-width="2.1"/>
    <rect x="417.6" y="27.6" width="24.5" height="12.8" rx="2.6" fill="#FFFFFF"/>
    <path d="M 454.8 30.2 L 454.8 37.8" stroke="#FFFFFF" stroke-opacity="0.82" stroke-width="2.8" stroke-linecap="round"/>
  `;

  // 3. Emoji reaction pill (6 emojis ONLY, NO + button, matching the new screenshot)
  const pillX = 16;
  const pillY = 434;
  const pillW = 318;
  const pillH = 56;
  const emojiSize = 36;
  const emojiStep = 48;
  const totalEmojiSpan = (IP_REACTION_EMOJI_FILES.length - 1) * emojiStep + emojiSize;
  const emojiStartX = Math.round(pillX + (pillW - totalEmojiSpan) / 2);
  const emojiY = Math.round(pillY + (pillH - emojiSize) / 2);

  const pillSvg = `
    <rect x="${pillX}" y="${pillY + 4}" width="${pillW}" height="${pillH}" rx="28" fill="#000000" opacity="0.34"/>
    <rect x="${pillX}" y="${pillY}" width="${pillW}" height="${pillH}" rx="28" fill="#242426" fill-opacity="0.96" stroke="#FFFFFF" stroke-opacity="0.09" stroke-width="1"/>
  `;

  // 4. Incoming dark WhatsApp bubble (clean rounded rect, NO tail, white text + grey timestamp bottom-right)
  const bubbleX = 16;
  const bubbleY = pillY + pillH + 12;
  const bubbleMaxW = 398;
  const bPadX = 16;
  const bPadY = 12;
  const timeFontSize = 13.5;
  const timeW = measureTextWidth(regFont, timeText, timeFontSize);

  const singleLineW = measureTextWidth(regFont, text, 19.5);
  const fitsSingleLineWithTime =
    !text.includes('\n') &&
    (bPadX + singleLineW + 18 + timeW + bPadX <= bubbleMaxW);

  let msgLayout;
  let bubbleW;
  let bubbleH;
  let timeX;
  let timeBaselineY;

  if (fitsSingleLineWithTime) {
    const fontSize = 19.5;
    msgLayout = { fontSize, lines: [text], lineHeight: 25, totalHeight: 25 };
    bubbleW = Math.min(bubbleMaxW, Math.max(150, Math.ceil(bPadX + singleLineW + 20 + timeW + bPadX)));
    bubbleH = 49;
    timeX = bubbleX + bubbleW - bPadX - timeW;
    timeBaselineY = bubbleY + bubbleH - 12;
  } else {
    msgLayout = fitTextLayout(regFont, text, bubbleMaxW - bPadX * 2, 130, {
      minSize: 15,
      maxSize: 19,
      lineHeightRatio: 1.28
    });
    let widest = 0;
    for (const line of msgLayout.lines) {
      widest = Math.max(widest, measureTextWidth(regFont, line, msgLayout.fontSize));
    }
    const lastLine = msgLayout.lines[msgLayout.lines.length - 1] || '';
    const lastLineW = measureTextWidth(regFont, lastLine, msgLayout.fontSize);
    const sameRowTime = lastLineW + 18 + timeW <= (bubbleMaxW - bPadX * 2);

    if (sameRowTime) {
      bubbleW = Math.min(bubbleMaxW, Math.max(180, Math.ceil(bPadX + Math.max(widest, lastLineW + 22 + timeW) + bPadX)));
      bubbleH = Math.ceil(bPadY * 2 + msgLayout.totalHeight);
      timeX = bubbleX + bubbleW - bPadX - timeW;
      timeBaselineY = bubbleY + bubbleH - 10;
    } else {
      bubbleW = Math.min(bubbleMaxW, Math.max(180, Math.ceil(bPadX + widest + bPadX)));
      bubbleH = Math.ceil(bPadY * 2 + msgLayout.totalHeight + 17);
      timeX = bubbleX + bubbleW - bPadX - timeW;
      timeBaselineY = bubbleY + bubbleH - 9;
    }
  }

  const bubbleTextPaths = [];
  for (let i = 0; i < msgLayout.lines.length; i++) {
    const line = msgLayout.lines[i];
    if (!line) continue;
    bubbleTextPaths.push(
      buildTextPathSvg(
        regFont,
        line,
        bubbleX + bPadX,
        bubbleY + bPadY + (i + 0.80) * msgLayout.lineHeight,
        msgLayout.fontSize,
        { fill: '#F5F5F7' }
      )
    );
  }
  const bubbleTimePath = buildTextPathSvg(regFont, timeText, timeX, timeBaselineY, timeFontSize, {
    fill: '#9A9AA0'
  });

  const bubbleSvg = `
    <rect x="${bubbleX}" y="${bubbleY + 3}" width="${bubbleW}" height="${bubbleH}" rx="12" fill="#000000" opacity="0.28"/>
    <rect x="${bubbleX}" y="${bubbleY}" width="${bubbleW}" height="${bubbleH}" rx="12" fill="#242426" fill-opacity="0.98" stroke="#FFFFFF" stroke-opacity="0.08" stroke-width="1"/>
    ${bubbleTextPaths.join('')}
    ${bubbleTimePath}
  `;

  // 5. Dark iOS Context Menu (labels LEFT, icons RIGHT, hairline dividers between EVERY row)
  const menuX = 16;
  const menuY = bubbleY + bubbleH + 12;
  const menuW = 292;
  const menuItems = [
    { icon: 'star', label: 'Beri Bintang', color: '#F2F2F7' },
    { icon: 'reply', label: 'Balas', color: '#F2F2F7' },
    { icon: 'forward', label: 'Teruskan', color: '#F2F2F7' },
    { icon: 'copy', label: 'Salin', color: '#F2F2F7' },
    { icon: 'report', label: 'Laporkan', color: '#F2F2F7' },
    { icon: 'trash', label: 'Hapus', color: '#FF453A' }
  ];

  const maxMenuH = H - 90 - menuY;
  const rowH = Math.max(36, Math.min(46, Math.floor(maxMenuH / menuItems.length)));
  const menuH = rowH * menuItems.length;
  const menuFontSize = Math.min(18.5, rowH * 0.41);
  const iconScale = Math.min(0.95, rowH / 46);

  const menuInnerSvgsFixed = [];
  for (let i = 0; i < menuItems.length; i++) {
    const item = menuItems[i];
    const rowTop = menuY + i * rowH;
    const cy = rowTop + rowH / 2;

    menuInnerSvgsFixed.push(
      buildTextPathSvg(regFont, item.label, menuX + 20, cy + menuFontSize * 0.34, menuFontSize, {
        fill: item.color === '#FF453A' ? '#FF4F45' : '#FFFFFF'
      })
    );
    menuInnerSvgsFixed.push(
      buildIpMenuIconSvg(item.icon, menuX + menuW - 30, cy, item.color === '#FF453A' ? '#FF4F45' : '#FFFFFF', iconScale)
    );

    if (i < menuItems.length - 1) {
      const divY = rowTop + rowH;
      menuInnerSvgsFixed.push(
        `<line x1="${menuX}" y1="${divY}" x2="${menuX + menuW}" y2="${divY}" stroke="#FFFFFF" stroke-opacity="0.14" stroke-width="1.2"/>`
      );
    }
  }

  const menuSvg = `
    <rect x="${menuX}" y="${menuY + 6}" width="${menuW}" height="${menuH}" rx="18" fill="#000000" opacity="0.40"/>
    <rect x="${menuX}" y="${menuY}" width="${menuW}" height="${menuH}" rx="18" fill="#242426" fill-opacity="0.98" stroke="#FFFFFF" stroke-opacity="0.12" stroke-width="1.2"/>
    ${menuInnerSvgsFixed.join('')}
  `;

  // Full-bleed straight edges (no rounded mask, no white border, no bottom white home bar)
  const overlaySvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${outW}" height="${outH}" viewBox="0 0 ${W} ${H}">
    ${statusBarSvg}
    ${pillSvg}
    ${bubbleSvg}
    ${menuSvg}
  </svg>`;

  const scaledEmojiSize = Math.round(emojiSize * safeScale);
  const composites = [{ input: Buffer.from(overlaySvg), top: 0, left: 0 }];
  for (let i = 0; i < IP_REACTION_EMOJI_FILES.length; i++) {
    const emojiBuf = await getResizedEmojiPng(IP_REACTION_EMOJI_FILES[i], scaledEmojiSize);
    if (emojiBuf) {
      composites.push({
        input: emojiBuf,
        left: Math.round((emojiStartX + i * emojiStep) * safeScale),
        top: Math.round(emojiY * safeScale)
      });
    }
  }

  const flatCardPng = await sharp(blurredBg)
    .composite(composites)
    .flatten({ background: '#141316' })
    .png({ compressionLevel: 6 })
    .toBuffer();

  return { png: flatCardPng, timeText };
}

async function createStikerTeksIpSticker(rawText, fixedTimeText = null) {
  // Supersample from crisp native 960x2048 vector render down to Telegram's 240x512 tall sticker limit
  const { png } = await renderStikerTeksIpFlatPng(rawText, fixedTimeText, 2);
  const resized = await sharp(png)
    .resize(240, 512, { fit: 'fill', kernel: 'lanczos3' })
    .sharpen({ sigma: 0.45, m1: 0.5, m2: 1.0 })
    .toBuffer();

  const losslessBuf = await sharp(resized)
    .webp({ lossless: true, effort: 6 })
    .toBuffer();
  if (losslessBuf.length < STATIC_HARD_LIMIT_BYTES) return losslessBuf;

  const qualities = [98, 92, 85, 76, 65];
  let outBuf = null;
  for (const q of qualities) {
    outBuf = await sharp(resized)
      .webp({ quality: q, alphaQuality: 100, smartSubsample: false, effort: 6 })
      .toBuffer();
    if (outBuf.length < STATIC_HARD_LIMIT_BYTES) return outBuf;
  }
  return outBuf;
}

async function createStikerTeksIpPhotoHD(rawText, fixedTimeText = null) {
  // True native vector HD retina render (1200x2560, zero upscaling blur)
  const { png } = await renderStikerTeksIpFlatPng(rawText, fixedTimeText, 2.5);
  return png;
}

// ---------- 5. .emojimix ----------
function emojiToCodepoints(emoji, stripFe0f = true) {
  const cps = [];
  for (const ch of Array.from(String(emoji || '').trim())) {
    const cp = ch.codePointAt(0);
    if (!cp) continue;
    if (stripFe0f && cp === 0xfe0f) continue;
    cps.push(`u${cp.toString(16)}`);
  }
  return cps.join('-');
}

function parseEmojiMixPair(raw) {
  const cleaned = String(raw || '').trim();
  const plusIdx = cleaned.indexOf('+');
  if (plusIdx === -1) return null;
  const left = cleaned.slice(0, plusIdx).trim();
  const right = cleaned.slice(plusIdx + 1).trim();
  if (!left || !right) return null;
  return [left, right];
}

async function createEmojiMixSticker(rawInput) {
  const pair = parseEmojiMixPair(rawInput);
  if (!pair) {
    const err = new Error('INVALID_PAIR');
    err.code = 'INVALID_PAIR';
    throw err;
  }
  const [e1, e2] = pair;
  const urls = [
    `https://emojik.vercel.app/s/${encodeURIComponent(`${e1}_${e2}`)}?size=512`,
    `https://emojik.vercel.app/s/${encodeURIComponent(`${e2}_${e1}`)}?size=512`
  ];

  const gstaticDates = ['20240530', '20231113', '20230301', '20220823', '20211115', '20201001'];
  const c1 = emojiToCodepoints(e1, true);
  const c2 = emojiToCodepoints(e2, true);
  if (c1 && c2) {
    for (const d of gstaticDates) {
      urls.push(`https://www.gstatic.com/android/keyboard/emojikitchen/${d}/${c1}/${c1}_${c2}.png`);
      urls.push(`https://www.gstatic.com/android/keyboard/emojikitchen/${d}/${c2}/${c2}_${c1}.png`);
    }
  }

  for (const url of urls) {
    try {
      const res = await axios.get(url, {
        responseType: 'arraybuffer',
        timeout: 8000,
        validateStatus: (s) => s >= 200 && s < 300
      });
      const ct = String((res.headers && res.headers['content-type']) || '').toLowerCase();
      if (ct.includes('image') && res.data && res.data.byteLength > 200) {
        return encodeStaticWebp512(Buffer.from(res.data), { transparent: true, exactSquare: true });
      }
    } catch (_) {}
  }

  const err = new Error('EMOJI_MIX_NOT_FOUND');
  err.code = 'EMOJI_MIX_NOT_FOUND';
  throw err;
}

// ---------- 6. .stiker ----------
async function createPhotoSticker(ctx, fileId) {
  const link = await ctx.telegram.getFileLink(fileId);
  const res = await axios.get(link.href, { responseType: 'arraybuffer', timeout: 15000 });
  const rawBuf = Buffer.from(res.data);
  // fit: 'inside' ensures longest side = 512px and image is NEVER stretched/squished
  return encodeStaticWebp512(rawBuf, { transparent: true, exactSquare: false });
}

// ---------- 7. .toimage ----------
function httpsGetJsonOrBuffer(urlStr, options = {}) {
  const { timeoutMs = 15000, asBuffer = false } = options;
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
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
        hostname: u.hostname,
        port: u.port || 443,
        path: `${u.pathname}${u.search}`,
        method: 'GET',
        agent: freshAgent,
        headers: { Connection: 'close' }
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          if (res.statusCode < 200 || res.statusCode >= 300) {
            const err = new Error(`HTTP ${res.statusCode}`);
            err.httpStatus = res.statusCode;
            return finish(err);
          }
          if (asBuffer) return finish(null, buf);
          try {
            return finish(null, JSON.parse(buf.toString('utf8')));
          } catch (_) {
            return finish(new Error('Respon getFile Telegram tidak valid'));
          }
        });
        res.on('error', (err) => finish(err));
      }
    );

    timer = setTimeout(() => {
      const toErr = new Error(`download timeout setelah ${timeoutMs}ms`);
      toErr.code = 'ETIMEDOUT';
      try { req.destroy(toErr); } catch (_) {}
      finish(toErr);
    }, timeoutMs);

    req.on('error', (err) => finish(err));
    req.end();
  });
}

async function downloadTelegramFileBuffer(ctx, fileId, timeoutMs = 15000) {
  const token = resolveBotToken(ctx);
  let lastErr = null;
  const maxAttempts = 3;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      let fileUrl = '';
      if (token) {
        const info = await httpsGetJsonOrBuffer(
          `https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`,
          { timeoutMs, asBuffer: false }
        );
        if (!info || !info.ok || !info.result || !info.result.file_path) {
          throw new Error(sanitizeErrorMessage((info && info.description) || 'File Telegram tidak ditemukan', token));
        }
        fileUrl = `https://api.telegram.org/file/bot${token}/${info.result.file_path}`;
        return await httpsGetJsonOrBuffer(fileUrl, { timeoutMs, asBuffer: true });
      }
      const link = await ctx.telegram.getFileLink(fileId);
      const res = await axios.get(link.href, { responseType: 'arraybuffer', timeout: timeoutMs });
      return Buffer.from(res.data);
    } catch (err) {
      lastErr = err;
      const safeMsg = sanitizeErrorMessage(err, token);
      if (isTransientNetworkError(err) && attempt < maxAttempts) {
        const delayMs = STICKER_RETRY_DELAYS_MS[attempt - 1] || 1000;
        console.warn(`[TOIMAGE] download file gagal (${safeMsg}) attempt ${attempt}/${maxAttempts}, retry dalam ${delayMs}ms...`);
        await sleep(delayMs);
        continue;
      }
      throw new Error(safeMsg);
    }
  }
  throw new Error(sanitizeErrorMessage(lastErr, token));
}

async function convertStickerToPhotoPng(ctx, sticker) {
  if (!sticker || !sticker.file_id) {
    throw new Error('Stiker tidak ditemukan.');
  }
  const thumbFileId = sticker.thumbnail && sticker.thumbnail.file_id
    ? sticker.thumbnail.file_id
    : (sticker.thumb && sticker.thumb.file_id ? sticker.thumb.file_id : null);

  if (sticker.is_animated) {
    if (thumbFileId) {
      const thumbBuf = await downloadTelegramFileBuffer(ctx, thumbFileId, 15000);
      return sharp(thumbBuf).png({ compressionLevel: 6 }).toBuffer();
    }
    const err = new Error('TGS_UNSUPPORTED');
    err.code = 'TGS_UNSUPPORTED';
    throw err;
  }

  const buf = await downloadTelegramFileBuffer(ctx, sticker.file_id, 15000);
  const isVideoSticker = Boolean(
    sticker.is_video ||
    String(sticker.mime_type || '').toLowerCase().includes('webm') ||
    String(sticker.mime_type || '').toLowerCase().startsWith('video/')
  );

  if (isVideoSticker) {
    const dir = makeTempDir('sp_toimg_');
    try {
      const inPath = path.join(dir, 'in.webm');
      const outPath = path.join(dir, 'frame0.png');
      fs.writeFileSync(inPath, buf);
      let extracted = false;
      try {
        await runFfmpeg(['-y', '-c:v', 'libvpx-vp9', '-i', inPath, '-frames:v', '1', outPath]);
        extracted = fs.existsSync(outPath) && fs.statSync(outPath).size > 0;
      } catch (_) {}
      if (!extracted) {
        try {
          await runFfmpeg(['-y', '-i', inPath, '-frames:v', '1', outPath]);
          extracted = fs.existsSync(outPath) && fs.statSync(outPath).size > 0;
        } catch (_) {}
      }
      if (extracted) {
        return sharp(fs.readFileSync(outPath)).png({ compressionLevel: 6 }).toBuffer();
      }
      if (thumbFileId) {
        const thumbBuf = await downloadTelegramFileBuffer(ctx, thumbFileId, 15000);
        return sharp(thumbBuf).png({ compressionLevel: 6 }).toBuffer();
      }
      throw new Error('Gagal mengekstrak frame dari stiker video.');
    } finally {
      cleanupDir(dir);
    }
  }

  const uniqueId = sticker.file_unique_id ? String(sticker.file_unique_id) : '';
  if (uniqueId && _stikerTeksIpMetaCache.has(uniqueId)) {
    const cached = _stikerTeksIpMetaCache.get(uniqueId);
    console.log(`[TOIMAGE] Re-rendering .stikerteksip ultra-HD 1200x2560 for ${uniqueId}`);
    return createStikerTeksIpPhotoHD(cached.text, cached.timeText);
  }

  const meta = await sharp(buf).metadata().catch(() => ({}));
  const w = Number(meta.width || 0);
  const h = Number(meta.height || 0);
  const maxSide = Math.max(w, h);

  // Upscale small stickers (e.g. 240x512 tall sticker on cold start) smoothly to crisp 2K HD so Telegram doesn't blur them fullscreen
  if (w > 0 && h > 0 && maxSide <= 600) {
    const isTall = h > w * 1.4;
    const targetMax = isTall ? 2048 : 1280;
    const scale = targetMax / maxSide;
    const outW = Math.max(1, Math.round(w * scale));
    const outH = Math.max(1, Math.round(h * scale));
    console.log(`[TOIMAGE] Upscaling ${w}x${h} -> ${outW}x${outH} HD`);
    return sharp(buf)
      .resize(outW, outH, { kernel: 'lanczos3' })
      .sharpen(isTall ? { sigma: 0.85, m1: 0.9, m2: 2.0 } : { sigma: 0.7, m1: 0.7, m2: 1.5 })
      .png({ compressionLevel: 6 })
      .toBuffer();
  }

  return sharp(buf)
    .resize(4096, 4096, { fit: 'inside', withoutEnlargement: true })
    .png({ compressionLevel: 6 })
    .toBuffer();
}

// ---------- 8. .ttp ----------
function buildCenteredTextSvg(text, colorHex, useBold = true) {
  const font = useBold ? getBoldFont() : getRegularFont();
  if (!font) throw new Error('Font NotoSans tidak ditemukan.');
  const pad = 24;
  const maxW = STICKER_SIZE - pad * 2;
  const maxH = STICKER_SIZE - pad * 2;

  // Match reference .ttp / .attp look: keep short phrases on one sleek horizontal line when possible
  let layout = null;
  if (!text.includes('\n') && text.length <= 24) {
    const topSize = useBold ? 66 : 74;
    for (let size = topSize; size >= 32; size -= 2) {
      if (measureTextWidth(font, text, size) <= maxW) {
        const lineHeight = size * 1.2;
        layout = { fontSize: size, lines: [text], lineHeight, totalHeight: lineHeight };
        break;
      }
    }
  }
  if (!layout) {
    layout = fitTextLayout(font, text, maxW, maxH, {
      minSize: 22,
      maxSize: useBold ? 64 : 70,
      lineHeightRatio: 1.2
    });
  }

  const startY = (STICKER_SIZE - layout.totalHeight) / 2;
  const paths = [];
  for (let i = 0; i < layout.lines.length; i++) {
    const line = layout.lines[i];
    if (!line) continue;
    const w = measureTextWidth(font, line, layout.fontSize);
    const x = (STICKER_SIZE - w) / 2;
    const baselineY = startY + (i + 0.84) * layout.lineHeight;
    paths.push(
      buildTextPathSvg(font, line, x, baselineY, layout.fontSize, {
        fill: colorHex
      })
    );
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${STICKER_SIZE}" height="${STICKER_SIZE}" viewBox="0 0 ${STICKER_SIZE} ${STICKER_SIZE}">
    ${paths.join('')}
  </svg>`;
}

function buildCenteredBoldTextSvg(text, colorHex) {
  return buildCenteredTextSvg(text, colorHex, true);
}

async function createTtpSticker(rawText) {
  const text = sanitizeText(rawText, 160);
  if (!text) throw new Error('Teks kosong.');
  // Sleek clean regular sans-serif matching reference contoh .ttp
  const svg = buildCenteredTextSvg(text, '#FFFFFF', false);
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  return encodeCrispWebp(png, { transparent: true, exactSquare: true });
}

// ---------- 9. .attp ----------
async function createAttpSticker(rawText) {
  const text = sanitizeText(rawText, 160);
  if (!text) throw new Error('Teks kosong.');

  const dir = makeTempDir('sp_attp_');
  try {
    // 14 frames at 5 fps = 2.8s (loops all 7 colors twice seamlessly, transparent alpha WebM!)
    const totalFrames = ATTP_COLORS.length * 2;
    const fps = 5;
    for (let i = 0; i < totalFrames; i++) {
      const color = ATTP_COLORS[i % ATTP_COLORS.length];
      const svg = buildCenteredBoldTextSvg(text, color);
      const outPath = path.join(dir, `frame_${String(i).padStart(3, '0')}.png`);
      await sharp(Buffer.from(svg)).png({ compressionLevel: 6 }).toFile(outPath);
    }

    const webmPath = path.join(dir, 'attp.webm');
    const crfs = [32, 38, 44];
    let buf = null;
    for (const crf of crfs) {
      await runFfmpeg([
        '-y',
        '-framerate', String(fps),
        '-i', path.join(dir, 'frame_%03d.png'),
        '-c:v', 'libvpx-vp9',
        '-pix_fmt', 'yuva420p',
        '-auto-alt-ref', '0',
        '-b:v', '0',
        '-crf', String(crf),
        '-deadline', 'good',
        '-cpu-used', '4',
        '-an',
        '-t', '2.8',
        webmPath
      ]);
      buf = fs.readFileSync(webmPath);
      if (buf.length <= VIDEO_MAX_BYTES) return buf;
    }
    return buf;
  } finally {
    cleanupDir(dir);
  }
}

// ---------- Secure error sanitization & direct HTTPS sendSticker ----------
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

  const secretTokens = [token, process.env.BOT_TOKEN || ''].filter((t) => t && t.length >= 6);
  for (const t of secretTokens) {
    msg = msg.split(t).join('[REDACTED]');
  }

  msg = msg
    .replace(/https?:\/\/api\.telegram\.org\/bot[^/\s?#]+(?:\/[^\s?#]*)?/gi, '[telegram-api]')
    .replace(/https?:\/\/api\.telegram\.org[^\s]*/gi, '[telegram-api]')
    .replace(/\bbot\d+:[A-Za-z0-9_-]+\b/gi, 'bot[REDACTED]')
    .replace(/\b\d{6,14}:[A-Za-z0-9_-]{20,}\b/g, '[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim();

  if (!msg) return 'koneksi terputus';
  return msg.slice(0, 120);
}

function isTransientNetworkError(err) {
  if (!err) return false;
  const code = String(err.code || (err.cause && err.cause.code) || '').toUpperCase();
  const msg = String(err.message || err.description || '').toLowerCase();
  if (['ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'EAI_AGAIN', 'ENOTFOUND', 'ECONNREFUSED', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT'].includes(code)) {
    return true;
  }
  return /socket hang up|econnreset|etimedout|epipe|eai_again|fetch failed|network|timeout|premature close|aborted/i.test(msg);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function ensureStickerPayload(buffer, filename, options = {}) {
  const isWebm = String(filename || '').toLowerCase().endsWith('.webm');
  const uploadName = isWebm ? 'sticker.webm' : 'sticker.webp';
  const mimeType = isWebm ? 'video/webm' : 'image/webp';
  let payloadBuf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);

  if (!payloadBuf.length) {
    throw new Error('Buffer stiker kosong.');
  }

  if (isWebm) {
    console.log(`[STICKER] Ready ${uploadName} | format=webm | ${(payloadBuf.length / 1024).toFixed(2)} KB (${payloadBuf.length} bytes)`);
    return { buffer: payloadBuf, filename: uploadName, mimeType, format: 'webm', width: STICKER_SIZE, height: STICKER_SIZE };
  }

  const { exactSquare = true, transparent = true } = options;
  let meta = {};
  try {
    meta = await sharp(payloadBuf).metadata();
  } catch (_) {
    meta = {};
  }

  const isWebp = meta.format === 'webp';
  const hasValidSize = exactSquare
    ? (meta.width === STICKER_SIZE && meta.height === STICKER_SIZE)
    : (Math.max(meta.width || 0, meta.height || 0) === STICKER_SIZE);
  const underLimit = payloadBuf.length < STATIC_HARD_LIMIT_BYTES;

  if (!isWebp || !hasValidSize || !underLimit) {
    const qualities = [82, 70, 58, 46, 34, 24, 16];
    let reencoded = null;
    for (const q of qualities) {
      let pipe = sharp(payloadBuf);
      if (exactSquare) {
        pipe = pipe.resize(STICKER_SIZE, STICKER_SIZE, {
          fit: 'contain',
          background: transparent ? { r: 0, g: 0, b: 0, alpha: 0 } : { r: 255, g: 255, b: 255, alpha: 1 }
        });
      } else {
        pipe = pipe.resize(STICKER_SIZE, STICKER_SIZE, {
          fit: 'inside',
          withoutEnlargement: false
        });
      }
      const candidate = await pipe.webp({ quality: q, effort: 4 }).toBuffer();
      reencoded = candidate;
      if (candidate.length < STATIC_HARD_LIMIT_BYTES) break;
    }
    payloadBuf = reencoded;
    meta = await sharp(payloadBuf).metadata();
  }

  console.log(
    `[STICKER] Ready ${uploadName} | format=${meta.format || 'unknown'} | ${meta.width || 0}x${meta.height || 0} | ${(payloadBuf.length / 1024).toFixed(2)} KB (${payloadBuf.length} bytes)`
  );

  if (payloadBuf.length >= STATIC_HARD_LIMIT_BYTES) {
    throw new Error(`Ukuran stiker melebihi batas 512 KB (${(payloadBuf.length / 1024).toFixed(1)} KB)`);
  }

  return {
    buffer: payloadBuf,
    filename: uploadName,
    mimeType,
    format: meta.format || 'webp',
    width: meta.width || STICKER_SIZE,
    height: meta.height || STICKER_SIZE
  };
}

function uploadMediaDirectHttps(token, endpoint, fieldName, chatId, payloadBuf, filename, mimeType, replyParamsJson, timeoutMs = STICKER_UPLOAD_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const boundary = `----SpiderizMedia${crypto.randomBytes(10).toString('hex')}`;
    const parts = [
      `--${boundary}\r\nContent-Disposition: form-data; name="chat_id"\r\n\r\n${String(chatId)}\r\n`
    ];
    if (replyParamsJson) {
      parts.push(`--${boundary}\r\nContent-Disposition: form-data; name="reply_parameters"\r\n\r\n${replyParamsJson}\r\n`);
    }
    parts.push(
      `--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\nContent-Type: ${mimeType}\r\n\r\n`
    );

    const headBuf = Buffer.from(parts.join(''), 'utf8');
    const tailBuf = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
    const bodyBuf = Buffer.concat([headBuf, payloadBuf, tailBuf]);

    // Fresh HTTPS agent per attempt so a dropped/hung socket is never reused
    const freshAgent = new https.Agent({ keepAlive: false, maxSockets: 1 });
    let settled = false;
    let timer = null;

    const cleanupAgent = () => {
      try { freshAgent.destroy(); } catch (_) {}
    };

    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      cleanupAgent();
      if (err) reject(err);
      else resolve(val);
    };

    const req = https.request(
      {
        hostname: 'api.telegram.org',
        port: 443,
        path: `/bot${token}/${endpoint}`,
        method: 'POST',
        agent: freshAgent,
        headers: {
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'Content-Length': String(bodyBuf.length),
          Connection: 'close'
        }
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let parsed = null;
          try { parsed = JSON.parse(raw); } catch (_) {}
          if (res.statusCode >= 200 && res.statusCode < 300 && parsed && parsed.ok) {
            return finish(null, parsed.result);
          }
          const desc = (parsed && parsed.description) || `HTTP ${res.statusCode}`;
          const apiErr = new Error(sanitizeErrorMessage(desc, token));
          apiErr.httpStatus = res.statusCode;
          apiErr.description = sanitizeErrorMessage(desc, token);
          apiErr.retryAfter = Number(parsed && parsed.parameters && parsed.parameters.retry_after) || 0;
          finish(apiErr);
        });
        res.on('error', (resErr) => finish(resErr));
      }
    );

    timer = setTimeout(() => {
      const toErr = new Error(`${endpoint} timeout setelah ${timeoutMs}ms`);
      toErr.code = 'ETIMEDOUT';
      try { req.destroy(toErr); } catch (_) {}
      finish(toErr);
    }, timeoutMs);

    req.on('error', (err) => finish(err));
    req.end(bodyBuf);
  });
}

function uploadStickerDirectHttps(token, chatId, payloadBuf, filename, mimeType, replyParamsJson, timeoutMs = STICKER_UPLOAD_TIMEOUT_MS) {
  return uploadMediaDirectHttps(token, 'sendSticker', 'sticker', chatId, payloadBuf, filename, mimeType, replyParamsJson, timeoutMs);
}

async function sendMediaWithRetry(ctx, endpoint, fieldName, payloadBuf, filename, mimeType, fallbackFn) {
  const token = resolveBotToken(ctx);
  const chatId = ctx && ctx.chat ? ctx.chat.id : null;

  if (!token || !chatId) {
    return fallbackFn();
  }

  const isGroup = ctx.chat && (ctx.chat.type === 'group' || ctx.chat.type === 'supergroup');
  const replyMsgId = isGroup && ctx.message && ctx.message.message_id ? ctx.message.message_id : null;
  let replyParamsJson = replyMsgId
    ? JSON.stringify({ message_id: replyMsgId, allow_sending_without_reply: true })
    : '';

  const maxAttempts = 1 + STICKER_RETRY_DELAYS_MS.length; // 1 awal + 3 retry = 4 percobaan
  let lastErr = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      let result;
      try {
        result = await uploadMediaDirectHttps(
          token,
          endpoint,
          fieldName,
          chatId,
          payloadBuf,
          filename,
          mimeType,
          replyParamsJson,
          STICKER_UPLOAD_TIMEOUT_MS
        );
      } catch (firstErr) {
        const msg = sanitizeErrorMessage(firstErr, token);
        if (replyParamsJson && firstErr.httpStatus === 400 && /reply|message.*not found/i.test(msg)) {
          replyParamsJson = '';
          result = await uploadMediaDirectHttps(
            token,
            endpoint,
            fieldName,
            chatId,
            payloadBuf,
            filename,
            mimeType,
            '',
            STICKER_UPLOAD_TIMEOUT_MS
          );
        } else if (firstErr.httpStatus === 429 && attempt < maxAttempts) {
          const waitMs = Math.min(Math.max(1, firstErr.retryAfter || 2) * 1000, 6000);
          console.warn(`[STICKER] ${endpoint} 429 rate limit, menunggu ${waitMs}ms sebelum retry ${attempt}/${STICKER_RETRY_DELAYS_MS.length}`);
          await sleep(waitMs);
          lastErr = firstErr;
          continue;
        } else {
          throw firstErr;
        }
      }
      console.log(`[STICKER] ${endpoint} ${filename} ok on attempt ${attempt}/${maxAttempts} (${(payloadBuf.length / 1024).toFixed(2)} KB)`);
      return result;
    } catch (err) {
      lastErr = err;
      const safeErrMsg = sanitizeErrorMessage(err, token);
      if (isTransientNetworkError(err) && attempt < maxAttempts) {
        const delayMs = STICKER_RETRY_DELAYS_MS[attempt - 1];
        console.warn(`[STICKER] ${endpoint} gagal (${safeErrMsg}) attempt ${attempt}/${maxAttempts}, retry dalam ${delayMs}ms dengan koneksi baru...`);
        await sleep(delayMs);
        continue;
      }
      throw new Error(safeErrMsg);
    }
  }

  throw new Error(sanitizeErrorMessage(lastErr, token));
}

// ---------- Unified command dispatcher ----------
async function sendStickerFile(ctx, buffer, filename, options = {}) {
  const prepared = await ensureStickerPayload(buffer, filename, options);
  return sendMediaWithRetry(
    ctx,
    'sendSticker',
    'sticker',
    prepared.buffer,
    prepared.filename,
    prepared.mimeType,
    () => ctx.replyWithSticker({ source: prepared.buffer, filename: prepared.filename, contentType: prepared.mimeType })
  );
}

async function sendPhotoFile(ctx, buffer, filename = 'toimage.png') {
  const payloadBuf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  if (!payloadBuf.length) throw new Error('Buffer foto kosong.');
  const meta = await sharp(payloadBuf).metadata().catch(() => ({}));
  console.log(
    `[TOIMAGE] Ready ${filename} | format=${meta.format || 'png'} | ${meta.width || 0}x${meta.height || 0} | ${(payloadBuf.length / 1024).toFixed(2)} KB (${payloadBuf.length} bytes)`
  );
  return sendMediaWithRetry(
    ctx,
    'sendPhoto',
    'photo',
    payloadBuf,
    filename,
    'image/png',
    () => ctx.replyWithPhoto({ source: payloadBuf, filename, contentType: 'image/png' })
  );
}

async function sendProcessingReply(ctx) {
  try {
    await ctx.reply(PROCESSING_TEXT);
  } catch (err) {
    if (isTransientNetworkError(err)) {
      await sleep(600);
      await ctx.reply(PROCESSING_TEXT).catch(() => {});
    }
  }
}

function getRepliedText(msg) {
  const r = msg && msg.reply_to_message;
  if (!r) return '';
  return String(r.text || r.caption || '').trim();
}

function pickPhotoFileId(msg) {
  if (msg && Array.isArray(msg.photo) && msg.photo.length > 0) {
    return msg.photo[msg.photo.length - 1].file_id;
  }
  if (msg && msg.document && String(msg.document.mime_type || '').toLowerCase().startsWith('image/')) {
    return msg.document.file_id;
  }
  const r = msg && msg.reply_to_message;
  if (r && Array.isArray(r.photo) && r.photo.length > 0) {
    return r.photo[r.photo.length - 1].file_id;
  }
  if (r && r.document && String(r.document.mime_type || '').toLowerCase().startsWith('image/')) {
    return r.document.file_id;
  }
  return null;
}

async function handleStickerCommand(ctx, cmd, argsText) {
  const name = String(cmd || '').toLowerCase();
  const input = String(argsText || '').trim();
  const msg = ctx && ctx.message ? ctx.message : {};

  try {
    if (name === 'brat') {
      if (!input) {
        await ctx.reply('Kirim teksnya abangku, contoh: .brat faiz ganteng');
        return true;
      }
      await ctx.reply(PROCESSING_TEXT);
      const buf = await createBratSticker(input);
      await sendStickerFile(ctx, buf, 'sticker.webp', { exactSquare: true, transparent: false });
      return true;
    }

    if (name === 'bratvid') {
      if (!input) {
        await ctx.reply('Kirim teksnya abangku, contoh: .bratvid faiz ganteng banget');
        return true;
      }
      await ctx.reply(PROCESSING_TEXT);
      const buf = await createBratVidSticker(input);
      await sendStickerFile(ctx, buf, 'sticker.webm');
      return true;
    }

    if (name === 'qc') {
      const tokens = input ? input.split(/\s+/) : [];
      const maybeColor = tokens[0] ? tokens[0].toLowerCase() : '';
      const hasExplicitColor = Boolean(maybeColor && Object.prototype.hasOwnProperty.call(QC_THEMES, maybeColor));
      const colorKey = hasExplicitColor ? maybeColor : 'dark';
      let quoteText = hasExplicitColor ? tokens.slice(1).join(' ').trim() : input;
      let targetUser = ctx.from;

      if (!quoteText && msg.reply_to_message) {
        quoteText = getRepliedText(msg);
        if (msg.reply_to_message.from) targetUser = msg.reply_to_message.from;
      }
      if (!quoteText) {
        await ctx.reply('Kirim teks atau reply chat abangku, contoh: .qc dark faiz ganteng');
        return true;
      }
      await ctx.reply(PROCESSING_TEXT);
      const buf = await createQcSticker(ctx, targetUser, colorKey, quoteText);
      await sendStickerFile(ctx, buf, 'sticker.webp', { exactSquare: false, transparent: true });
      return true;
    }

    if (name === 'stikerteksip') {
      const text = input || getRepliedText(msg);
      if (!text) {
        await ctx.reply('Kirim teks atau reply chat abangku, contoh: .stikerteksip faiz ganteng');
        return true;
      }
      await sendProcessingReply(ctx);
      const timeText = getCurrentWibTimeDot();
      const buf = await createStikerTeksIpSticker(text, timeText);
      const sent = await sendStickerFile(ctx, buf, 'sticker.webp', { exactSquare: false, transparent: false });
      const sentUniqueId = sent && sent.sticker && sent.sticker.file_unique_id;
      if (sentUniqueId) rememberStikerTeksIpMeta(sentUniqueId, text, timeText);
      return true;
    }

    if (name === 'fototeksip') {
      const text = input || getRepliedText(msg);
      if (!text) {
        await ctx.reply('Kirim teks atau reply chat abangku, contoh: .fototeksip faiz ganteng');
        return true;
      }
      await sendProcessingReply(ctx);
      const timeText = getCurrentWibTimeDot();
      let pngBuf;
      try {
        pngBuf = await createStikerTeksIpPhotoHD(text, timeText);
      } catch (hdErr) {
        console.warn('[FOTOTEKSIP] HD 2.5x render failed, fallback ke 2x:', sanitizeErrorMessage(hdErr, resolveBotToken(ctx)));
        const { png } = await renderStikerTeksIpFlatPng(text, timeText, 2);
        pngBuf = png;
      }
      await sendPhotoFile(ctx, pngBuf, 'fototeksip.png');
      return true;
    }

    if (name === 'emojimix') {
      if (!parseEmojiMixPair(input)) {
        await ctx.reply('Kirim 2 emoji dipisah +, contoh: .emojimix 😁+😭');
        return true;
      }
      await ctx.reply(PROCESSING_TEXT);
      try {
        const buf = await createEmojiMixSticker(input);
        await sendStickerFile(ctx, buf, 'sticker.webp', { exactSquare: true, transparent: true });
      } catch (err) {
        if (err && err.code === 'EMOJI_MIX_NOT_FOUND') {
          await ctx.reply('Kombinasi emoji itu ga ada abangku, coba emoji lain ya');
          return true;
        }
        throw err;
      }
      return true;
    }

    if (name === 'stiker') {
      const fileId = pickPhotoFileId(msg);
      if (!fileId) {
        await ctx.reply('Kirim foto dengan caption .stiker atau reply foto lalu ketik .stiker abangku');
        return true;
      }
      await ctx.reply(PROCESSING_TEXT);
      const buf = await createPhotoSticker(ctx, fileId);
      await sendStickerFile(ctx, buf, 'sticker.webp', { exactSquare: false, transparent: true });
      return true;
    }

    if (name === 'toimage') {
      const r = msg.reply_to_message;
      const docAsSticker = r && r.document && /webp|webm/i.test(String(r.document.mime_type || '')) ? r.document : null;
      const sticker = (r && r.sticker) || docAsSticker || msg.sticker || null;
      if (!sticker) {
        await ctx.reply('Reply stiker lalu ketik .toimage abangku');
        return true;
      }
      await sendProcessingReply(ctx);
      try {
        const png = await convertStickerToPhotoPng(ctx, sticker);
        await sendPhotoFile(ctx, png, 'toimage.png');
      } catch (err) {
        if (err && err.code === 'TGS_UNSUPPORTED') {
          await ctx.reply('Stiker animasi .tgs tidak bisa diubah ke foto langsung abangku, coba stiker biasa atau stiker gerak video.');
          return true;
        }
        throw err;
      }
      return true;
    }

    if (name === 'attp') {
      if (!input) {
        await ctx.reply('Kirim teksnya abangku, contoh: .attp faiz ganteng');
        return true;
      }
      await ctx.reply(PROCESSING_TEXT);
      const buf = await createAttpSticker(input);
      await sendStickerFile(ctx, buf, 'sticker.webm');
      return true;
    }

    if (name === 'ttp') {
      if (!input) {
        await ctx.reply('Kirim teksnya abangku, contoh: .ttp faiz ganteng');
        return true;
      }
      await ctx.reply(PROCESSING_TEXT);
      const buf = await createTtpSticker(input);
      await sendStickerFile(ctx, buf, 'sticker.webp', { exactSquare: true, transparent: true });
      return true;
    }

    return false;
  } catch (err) {
    const safeMsg = sanitizeErrorMessage(err, resolveBotToken(ctx));
    console.error(`[STICKER:${name}] error:`, safeMsg);
    try {
      await ctx.reply(`Waduh gagal proses .${name} abangku, coba lagi ya (${safeMsg})`);
    } catch (_) {}
    return true;
  }
}

module.exports = {
  STICKER_COMMANDS,
  PROCESSING_TEXT,
  QC_THEMES,
  ATTP_COLORS,
  STICKER_RETRY_DELAYS_MS,
  sanitizeErrorMessage,
  isTransientNetworkError,
  ensureStickerPayload,
  uploadMediaDirectHttps,
  uploadStickerDirectHttps,
  sendStickerFile,
  sendPhotoFile,
  downloadTelegramFileBuffer,
  handleStickerCommand,
  createBratSticker,
  createBratVidSticker,
  createQcSticker,
  createStikerTeksIpSticker,
  createEmojiMixSticker,
  createPhotoSticker,
  convertStickerToPhotoPng,
  createTtpSticker,
  createAttpSticker
};
