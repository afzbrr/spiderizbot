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
  const padX = 28;
  const padY = 30;
  const scaleX = 0.80;
  const scaleY = 1.07;
  const logicalMaxW = (STICKER_SIZE - padX * 2) / scaleX;
  const logicalMaxH = (STICKER_SIZE - padY * 2) / scaleY;

  const layout = fitTextLayout(font, text, logicalMaxW, logicalMaxH, {
    minSize: 22,
    maxSize: 136,
    lineHeightRatio: 1.06,
    letterSpacing: -0.8
  });

  const paths = [];
  let wordCounter = 0;
  for (let i = 0; i < layout.lines.length; i++) {
    const line = layout.lines[i];
    if (!line) continue;
    const baselineY = (padY / scaleY) + (i + 0.86) * layout.lineHeight;
    if (!wordOpacities) {
      paths.push(
        buildTextPathSvg(font, line, padX / scaleX, baselineY, layout.fontSize, {
          fill: '#000000',
          letterSpacing: -0.8
        })
      );
    } else {
      const words = line.split(' ');
      let cursorX = padX / scaleX;
      const spaceW = measureTextWidth(font, ' ', layout.fontSize, -0.8);
      for (let wIdx = 0; wIdx < words.length; wIdx++) {
        const w = words[wIdx];
        const op = wordOpacities[wordCounter] !== undefined ? wordOpacities[wordCounter] : 0;
        if (op > 0.01) {
          paths.push(
            buildTextPathSvg(font, w, cursorX, baselineY, layout.fontSize, {
              fill: '#000000',
              letterSpacing: -0.8,
              opacity: op
            })
          );
        }
        cursorX += measureTextWidth(font, w, layout.fontSize, -0.8) + spaceW;
        wordCounter++;
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${STICKER_SIZE}" height="${STICKER_SIZE}" viewBox="0 0 ${STICKER_SIZE} ${STICKER_SIZE}">
    <rect width="${STICKER_SIZE}" height="${STICKER_SIZE}" fill="#FFFFFF"/>
    <g transform="scale(${scaleX}, ${scaleY})">${paths.join('')}</g>
  </svg>`;
}

async function createBratSticker(rawText) {
  const text = sanitizeText(rawText, 180);
  if (!text) throw new Error('Teks kosong.');
  const svg = buildBratSvg(text, null);
  const png = await sharp(Buffer.from(svg))
    .png()
    .blur(1.25)
    .toBuffer();
  return encodeStaticWebp512(png, { transparent: false, exactSquare: true });
}

// ---------- 2. .bratvid ----------
async function createBratVidSticker(rawText) {
  const text = sanitizeText(rawText, 160);
  if (!text) throw new Error('Teks kosong.');

  // Count wrapped words so opacity indices match buildBratSvg line-splitting
  const font = getRegularFont();
  const scaleX = 0.80;
  const scaleY = 1.07;
  const padX = 28;
  const padY = 30;
  const layout = fitTextLayout(font, text, (STICKER_SIZE - padX * 2) / scaleX, (STICKER_SIZE - padY * 2) / scaleY, {
    minSize: 22,
    maxSize: 136,
    lineHeightRatio: 1.06,
    letterSpacing: -0.8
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
          // Smooth fade from light faded (0.18) to solid black (1.0)
          opacities.push(0.18 + 0.82 * t);
        }
      }
      frameSvgs.push(buildBratSvg(text, opacities));
    }

    for (let f = 0; f < frameSvgs.length; f++) {
      const outPath = path.join(dir, `frame_${String(f).padStart(3, '0')}.png`);
      await sharp(Buffer.from(frameSvgs[f]))
        .blur(1.2)
        .png({ compressionLevel: 6 })
        .toFile(outPath);
    }

    const webmPath = path.join(dir, 'bratvid.webm');
    const crfs = [34, 40, 46];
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

  const avatarSize = 88;
  const marginX = 14;
  const gap = 12;
  const bubbleX = marginX + avatarSize + gap;
  const bubbleMaxW = STICKER_SIZE - bubbleX - marginX;
  const padX = 28;
  const padTop = 22;
  const padBot = 26;
  const nameSize = 30;
  const innerMaxW = bubbleMaxW - padX * 2;
  const maxTextH = 340;

  const textLayout = fitTextLayout(regFont, text, innerMaxW, maxTextH, {
    minSize: 20,
    maxSize: 44,
    lineHeightRatio: 1.24
  });

  // Measure actual bubble width tightly to text/name
  const nameW = measureTextWidth(boldFont, senderName, nameSize);
  let widestLine = nameW;
  for (const line of textLayout.lines) {
    widestLine = Math.max(widestLine, measureTextWidth(regFont, line, textLayout.fontSize));
  }
  const bubbleW = Math.min(bubbleMaxW, Math.max(220, Math.ceil(widestLine + padX * 2)));
  const bubbleH = Math.min(
    STICKER_SIZE - 36,
    Math.ceil(padTop + nameSize * 1.18 + 10 + textLayout.totalHeight + padBot)
  );
  const bubbleY = Math.round((STICKER_SIZE - bubbleH) / 2);
  const avatarY = bubbleY + bubbleH - avatarSize;

  // Seamless Telegram-style bottom-left tail fused into the rounded bubble corner
  const bBottom = bubbleY + bubbleH;
  const tailPath =
    `M ${bubbleX + 34} ${bBottom} ` +
    `L ${bubbleX - 14} ${bBottom} ` +
    `Q ${bubbleX} ${bBottom - 10} ${bubbleX} ${bBottom - 30} ` +
    `L ${bubbleX + 34} ${bBottom - 30} Z`;

  const nameSvg = buildTextPathSvg(
    boldFont,
    senderName,
    bubbleX + padX,
    bubbleY + padTop + nameSize * 0.88,
    nameSize,
    { fill: theme.name }
  );

  const bodySvgs = [];
  const bodyStartY = bubbleY + padTop + nameSize * 1.18 + 10;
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

  const cardSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${STICKER_SIZE}" height="${STICKER_SIZE}" viewBox="0 0 ${STICKER_SIZE} ${STICKER_SIZE}">
    <path d="${tailPath}" fill="${theme.bg}"/>
    <rect x="${bubbleX}" y="${bubbleY}" width="${bubbleW}" height="${bubbleH}" rx="28" ry="28" fill="${theme.bg}"/>
    ${nameSvg}
    ${bodySvgs.join('')}
  </svg>`;

  const avatarPng = await fetchAvatarCirclePng(ctx, fromUser, avatarSize, theme.avatarBg);
  const composed = await sharp(Buffer.from(cardSvg))
    .composite([{ input: avatarPng, left: marginX, top: avatarY }])
    .png()
    .toBuffer();

  return encodeStaticWebp512(composed, { transparent: true, exactSquare: true });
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
  const buf = await sharp(fullPath)
    .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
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
  const sw = '1.8';
  switch (type) {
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
    case 'note':
      return `<g transform="${t}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">
        <rect x="-9" y="-8" width="15" height="14" rx="2.2"/>
        <line x1="-5.5" y1="-3.5" x2="2.5" y2="-3.5"/>
        <line x1="-5.5" y1="0.2" x2="0.5" y2="0.2"/>
        <line x1="-5.5" y1="3.8" x2="-1" y2="3.8"/>
        <circle cx="5.8" cy="5.2" r="4.5" fill="#262629" stroke="none"/>
        <circle cx="5.8" cy="5.2" r="4" stroke="${color}" stroke-width="1.5"/>
        <line x1="5.8" y1="3.2" x2="5.8" y2="7.2" stroke-width="1.5"/>
        <line x1="3.8" y1="5.2" x2="7.8" y2="5.2" stroke-width="1.5"/>
      </g>`;
    case 'star':
      return `<g transform="${t}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">
        <polygon points="0,-9.5 2.7,-3.2 9.5,-2.5 4.4,2 5.9,8.7 0,5.2 -5.9,8.7 -4.4,2 -9.5,-2.5 -2.7,-3.2"/>
      </g>`;
    case 'trash':
      return `<g transform="${t}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">
        <line x1="-8.5" y1="-6" x2="8.5" y2="-6"/>
        <path d="M -3.5 -6 L -3.5 -8.2 C -3.5 -8.9 -2.9 -9.5 -2.2 -9.5 L 2.2 -9.5 C 2.9 -9.5 3.5 -8.9 3.5 -8.2 L 3.5 -6"/>
        <path d="M -6.3 -6 L -5.5 7 C -5.4 8.2 -4.4 9.1 -3.2 9.1 L 3.2 9.1 C 4.4 9.1 5.4 8.2 5.5 7 L 6.3 -6"/>
        <line x1="-2.2" y1="-2.5" x2="-1.9" y2="5.4"/>
        <line x1="2.2" y1="-2.5" x2="1.9" y2="5.4"/>
      </g>`;
    case 'more':
      return `<g transform="${t}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="0" cy="0" r="9.2"/>
        <circle cx="-4" cy="0" r="1.15" fill="${color}" stroke="none"/>
        <circle cx="0" cy="0" r="1.15" fill="${color}" stroke="none"/>
        <circle cx="4" cy="0" r="1.15" fill="${color}" stroke="none"/>
      </g>`;
    default:
      return '';
  }
}

async function createStikerTeksIpSticker(rawText) {
  const text = sanitizeText(rawText, 180);
  if (!text) throw new Error('Teks kosong.');
  const regFont = getRegularFont();
  const boldFont = getBoldFont();
  if (!regFont || !boldFont) throw new Error('Font NotoSans tidak ditemukan.');

  const S = STICKER_SIZE;
  const timeText = getCurrentWibTimeDot();

  // 1. Blurred dark WhatsApp wallpaper background (evokes the reference screenshot in dark mode)
  const bgSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">
    <rect width="${S}" height="${S}" fill="#101315"/>
    <ellipse cx="265" cy="145" rx="220" ry="88" fill="#2A2B26" opacity="0.58"/>
    <ellipse cx="255" cy="90" rx="145" ry="48" fill="#3D382B" opacity="0.48"/>
    <rect x="0" y="0" width="${S}" height="52" fill="#171C1F" opacity="0.85"/>
    <circle cx="118" cy="36" r="24" fill="#32383D" opacity="0.65"/>
    <ellipse cx="420" cy="285" rx="150" ry="70" fill="#144432" opacity="0.72"/>
    <ellipse cx="430" cy="365" rx="115" ry="52" fill="#1B5A42" opacity="0.42"/>
    <circle cx="385" cy="355" r="34" fill="#7D682C" opacity="0.40"/>
    <circle cx="438" cy="350" r="28" fill="#6F5928" opacity="0.34"/>
    <ellipse cx="145" cy="400" rx="140" ry="55" fill="#1F2428" opacity="0.55"/>
    <rect x="28" y="458" width="456" height="44" rx="22" fill="#1C2124" opacity="0.8"/>
    <circle cx="468" cy="480" r="24" fill="#2F353A" opacity="0.7"/>
    <rect x="24" y="54" width="388" height="66" rx="33" fill="#000000" opacity="0.42"/>
  </svg>`;

  const blurredBg = await sharp(Buffer.from(bgSvg))
    .blur(18)
    .png()
    .toBuffer();

  // 2. iOS Status Bar (top)
  const statusTimePath = buildTextPathSvg(boldFont, timeText, 36, 30, 17.5, { fill: '#F5F5F7' });
  const statusBarSvg = `
    ${statusTimePath}
    <!-- Dual-SIM signal bars + dots -->
    <g fill="#F5F5F7">
      <rect x="404" y="21.5" width="3.2" height="5" rx="1"/>
      <rect x="409.5" y="18.5" width="3.2" height="8" rx="1"/>
      <rect x="415" y="15.5" width="3.2" height="11" rx="1"/>
      <rect x="420.5" y="12.5" width="3.2" height="14" rx="1" opacity="0.45"/>
      <circle cx="405.6" cy="29.5" r="1.4" opacity="0.8"/>
      <circle cx="411.1" cy="29.5" r="1.4" opacity="0.8"/>
      <circle cx="416.6" cy="29.5" r="1.4" opacity="0.8"/>
      <circle cx="422.1" cy="29.5" r="1.4" opacity="0.4"/>
    </g>
    <!-- Wi-Fi icon -->
    <g fill="none" stroke="#F5F5F7" stroke-width="2" stroke-linecap="round">
      <path d="M 430 18.5 Q 438.5 11.5 447 18.5"/>
      <path d="M 432.8 22 Q 438.5 17 444.2 22"/>
      <path d="M 435.7 25.4 Q 438.5 23 441.3 25.4"/>
    </g>
    <circle cx="438.5" cy="28.3" r="1.5" fill="#F5F5F7"/>
    <!-- Battery icon -->
    <rect x="453" y="15.5" width="25" height="13.5" rx="3.8" fill="none" stroke="#F5F5F7" stroke-opacity="0.6" stroke-width="1.4"/>
    <rect x="455.2" y="17.7" width="14.5" height="9.1" rx="2" fill="#F5F5F7"/>
    <path d="M 479.8 19.8 L 479.8 24.7" stroke="#F5F5F7" stroke-opacity="0.55" stroke-width="2" stroke-linecap="round"/>
  `;

  // 3. Emoji reaction pill (floating dark elevated capsule above chat bubble)
  const pillX = 28;
  const pillY = 56;
  const pillH = 60;
  const pillW = 382;
  const emojiSize = 36;
  const emojiStep = 51;
  const emojiStartX = pillX + 20;
  const emojiY = pillY + Math.round((pillH - emojiSize) / 2);
  const plusCx = pillX + pillW - 31;
  const plusCy = pillY + Math.round(pillH / 2);

  const pillSvg = `
    <rect x="${pillX}" y="${pillY + 4}" width="${pillW}" height="${pillH}" rx="30" fill="#000000" opacity="0.34"/>
    <rect x="${pillX}" y="${pillY}" width="${pillW}" height="${pillH}" rx="30" fill="#262629" stroke="#FFFFFF" stroke-opacity="0.10" stroke-width="1"/>
    <circle cx="${plusCx}" cy="${plusCy}" r="20" fill="#3A3A3E"/>
    <g stroke="#F5F5F7" stroke-width="2.3" stroke-linecap="round">
      <line x1="${plusCx - 8}" y1="${plusCy}" x2="${plusCx + 8}" y2="${plusCy}"/>
      <line x1="${plusCx}" y1="${plusCy - 8}" x2="${plusCx}" y2="${plusCy + 8}"/>
    </g>
  `;

  // 4. Incoming dark WhatsApp chat bubble
  const bubbleX = 32;
  const bubbleY = 128;
  const bubbleMaxW = 442;
  const bPadX = 18;
  const bPadY = 11;
  const timeFontSize = 13;
  const timeW = measureTextWidth(regFont, timeText, timeFontSize);

  const singleLineW = measureTextWidth(regFont, text, 21);
  const fitsSingleLineWithTime =
    !text.includes('\n') &&
    (bPadX + singleLineW + 16 + timeW + bPadX <= bubbleMaxW);

  let msgLayout;
  let bubbleW;
  let bubbleH;
  let timeX;
  let timeBaselineY;

  if (fitsSingleLineWithTime) {
    const fontSize = 21;
    msgLayout = { fontSize, lines: [text], lineHeight: 26, totalHeight: 26 };
    bubbleW = Math.max(150, Math.ceil(bPadX + singleLineW + 18 + timeW + bPadX));
    bubbleH = 48;
    timeX = bubbleX + bubbleW - bPadX - timeW;
    timeBaselineY = bubbleY + bubbleH - 13;
  } else {
    msgLayout = fitTextLayout(regFont, text, bubbleMaxW - bPadX * 2, 112, {
      minSize: 15,
      maxSize: 20,
      lineHeightRatio: 1.24
    });
    let widest = 0;
    for (const line of msgLayout.lines) {
      widest = Math.max(widest, measureTextWidth(regFont, line, msgLayout.fontSize));
    }
    const lastLine = msgLayout.lines[msgLayout.lines.length - 1] || '';
    const lastLineW = measureTextWidth(regFont, lastLine, msgLayout.fontSize);
    const sameRowTime = lastLineW + 16 + timeW <= (bubbleMaxW - bPadX * 2);

    if (sameRowTime) {
      bubbleW = Math.min(bubbleMaxW, Math.max(165, Math.ceil(bPadX + Math.max(widest, lastLineW + 16 + timeW) + bPadX)));
      bubbleH = Math.ceil(bPadY * 2 + msgLayout.totalHeight);
      timeX = bubbleX + bubbleW - bPadX - timeW;
      timeBaselineY = bubbleY + bubbleH - 11;
    } else {
      bubbleW = Math.min(bubbleMaxW, Math.max(165, Math.ceil(bPadX + widest + bPadX)));
      bubbleH = Math.ceil(bPadY * 2 + msgLayout.totalHeight + 16);
      timeX = bubbleX + bubbleW - bPadX - timeW;
      timeBaselineY = bubbleY + bubbleH - 9;
    }
  }

  const bBottom = bubbleY + bubbleH;
  const bubbleTailPath =
    `M ${bubbleX + 20} ${bBottom} ` +
    `L ${bubbleX - 10} ${bBottom} ` +
    `Q ${bubbleX} ${bBottom - 5} ${bubbleX} ${bBottom - 16} ` +
    `L ${bubbleX + 20} ${bBottom - 16} Z`;

  const bubbleTextPaths = [];
  const textStartY = fitsSingleLineWithTime
    ? bubbleY + 11
    : bubbleY + bPadY;
  for (let i = 0; i < msgLayout.lines.length; i++) {
    const line = msgLayout.lines[i];
    if (!line) continue;
    bubbleTextPaths.push(
      buildTextPathSvg(
        regFont,
        line,
        bubbleX + bPadX,
        textStartY + (i + 0.80) * msgLayout.lineHeight,
        msgLayout.fontSize,
        { fill: '#F5F5F7' }
      )
    );
  }
  const bubbleTimePath = buildTextPathSvg(regFont, timeText, timeX, timeBaselineY, timeFontSize, {
    fill: '#98989D'
  });

  const bubbleSvg = `
    <path d="${bubbleTailPath}" fill="#000000" opacity="0.28" transform="translate(0,3)"/>
    <rect x="${bubbleX}" y="${bubbleY + 3}" width="${bubbleW}" height="${bubbleH}" rx="18" fill="#000000" opacity="0.28"/>
    <path d="${bubbleTailPath}" fill="#262629"/>
    <rect x="${bubbleX}" y="${bubbleY}" width="${bubbleW}" height="${bubbleH}" rx="18" fill="#262629" stroke="#FFFFFF" stroke-opacity="0.07" stroke-width="1"/>
    ${bubbleTextPaths.join('')}
    ${bubbleTimePath}
  `;

  // 5. Dark iOS Context Menu Card (adapts height cleanly to available space below bubble)
  const menuX = 32;
  const menuY = bubbleY + bubbleH + 13;
  const maxMenuH = S - 18 - menuY; // Keep clean bottom margin inside 512px
  const baseMenuH = 304;
  const menuScale = Math.max(0.72, Math.min(1, maxMenuH / baseMenuH));
  const menuW = Math.round(272);
  const menuH = Math.round(baseMenuH * menuScale);

  const menuItems = [
    { icon: 'reply', lines: ['Balas'], color: '#F2F2F7' },
    { icon: 'forward', lines: ['Teruskan'], color: '#F2F2F7' },
    { icon: 'copy', lines: ['Salin'], color: '#F2F2F7' },
    { icon: 'note', lines: ['Tambah teks', 'ke catatan'], color: '#F2F2F7' },
    { icon: 'star', lines: ['Beri bintang'], color: '#F2F2F7' },
    { icon: 'trash', lines: ['Hapus'], color: '#FF453A' },
    { divider: true },
    { icon: 'more', lines: ['Lainnya...'], color: '#F2F2F7' }
  ];

  const menuFontSize = 18 * menuScale;
  const singleRowH = 37 * menuScale;
  const doubleRowH = 51 * menuScale;
  const dividerGap = 11 * menuScale;
  let curY = menuY + 10 * menuScale;
  const menuInnerSvgs = [];

  for (const item of menuItems) {
    if (item.divider) {
      const lineY = curY + dividerGap * 0.45;
      menuInnerSvgs.push(
        `<line x1="${menuX + 18}" y1="${lineY.toFixed(2)}" x2="${menuX + menuW - 18}" y2="${lineY.toFixed(2)}" stroke="#FFFFFF" stroke-opacity="0.11" stroke-width="1"/>`
      );
      curY += dividerGap;
      continue;
    }

    const rowH = item.lines.length > 1 ? doubleRowH : singleRowH;
    const centerY = curY + rowH / 2;
    menuInnerSvgs.push(buildIpMenuIconSvg(item.icon, menuX + 34, centerY, item.color, menuScale * 0.96));

    if (item.lines.length === 1) {
      menuInnerSvgs.push(
        buildTextPathSvg(regFont, item.lines[0], menuX + 64, centerY + menuFontSize * 0.34, menuFontSize, {
          fill: item.color
        })
      );
    } else {
      const lineStep = menuFontSize * 1.2;
      const firstBaseline = centerY - lineStep * 0.5 + menuFontSize * 0.34;
      menuInnerSvgs.push(
        buildTextPathSvg(regFont, item.lines[0], menuX + 64, firstBaseline, menuFontSize, {
          fill: item.color
        })
      );
      menuInnerSvgs.push(
        buildTextPathSvg(regFont, item.lines[1], menuX + 64, firstBaseline + lineStep, menuFontSize, {
          fill: item.color
        })
      );
    }

    curY += rowH;
  }

  const menuSvg = `
    <rect x="${menuX}" y="${menuY + 6}" width="${menuW}" height="${menuH}" rx="20" fill="#000000" opacity="0.38"/>
    <rect x="${menuX}" y="${menuY}" width="${menuW}" height="${menuH}" rx="20" fill="#262629" fill-opacity="0.96" stroke="#FFFFFF" stroke-opacity="0.10" stroke-width="1"/>
    ${menuInnerSvgs.join('')}
  `;

  // 6. Compose UI overlay + bundled color emoji PNGs, then clip to sleek rounded 512x512 card
  const overlaySvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">
    ${statusBarSvg}
    ${pillSvg}
    ${bubbleSvg}
    ${menuSvg}
    <rect x="0.5" y="0.5" width="${S - 1}" height="${S - 1}" rx="30" fill="none" stroke="#FFFFFF" stroke-opacity="0.10" stroke-width="1"/>
  </svg>`;

  const composites = [{ input: Buffer.from(overlaySvg), top: 0, left: 0 }];
  for (let i = 0; i < IP_REACTION_EMOJI_FILES.length; i++) {
    const emojiBuf = await getResizedEmojiPng(IP_REACTION_EMOJI_FILES[i], emojiSize);
    if (emojiBuf) {
      composites.push({
        input: emojiBuf,
        left: emojiStartX + i * emojiStep,
        top: emojiY
      });
    }
  }

  const flatCardPng = await sharp(blurredBg)
    .composite(composites)
    .png()
    .toBuffer();

  const roundedMask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}"><rect x="0" y="0" width="${S}" height="${S}" rx="30" fill="#FFFFFF"/></svg>`
  );

  const finalPng = await sharp(flatCardPng)
    .composite([{ input: roundedMask, blend: 'dest-in' }])
    .png()
    .toBuffer();

  return encodeStaticWebp512(finalPng, { transparent: true, exactSquare: true });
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
async function convertStickerToPhotoPng(ctx, sticker) {
  if (!sticker || !sticker.file_id) {
    throw new Error('Stiker tidak ditemukan.');
  }
  if (sticker.is_animated) {
    if (sticker.thumbnail && sticker.thumbnail.file_id) {
      const link = await ctx.telegram.getFileLink(sticker.thumbnail.file_id);
      const res = await axios.get(link.href, { responseType: 'arraybuffer', timeout: 15000 });
      return sharp(Buffer.from(res.data)).png().toBuffer();
    }
    const err = new Error('TGS_UNSUPPORTED');
    err.code = 'TGS_UNSUPPORTED';
    throw err;
  }

  const link = await ctx.telegram.getFileLink(sticker.file_id);
  const res = await axios.get(link.href, { responseType: 'arraybuffer', timeout: 15000 });
  const buf = Buffer.from(res.data);

  if (sticker.is_video) {
    const dir = makeTempDir('sp_toimg_');
    try {
      const inPath = path.join(dir, 'in.webm');
      const outPath = path.join(dir, 'frame0.png');
      fs.writeFileSync(inPath, buf);
      await runFfmpeg([
        '-y',
        '-c:v', 'libvpx-vp9',
        '-i', inPath,
        '-frames:v', '1',
        outPath
      ]).catch(() => runFfmpeg([
        '-y',
        '-i', inPath,
        '-frames:v', '1',
        outPath
      ]));
      return fs.readFileSync(outPath);
    } finally {
      cleanupDir(dir);
    }
  }

  return sharp(buf).png().toBuffer();
}

// ---------- 8. .ttp ----------
function buildCenteredBoldTextSvg(text, colorHex) {
  const bold = getBoldFont();
  if (!bold) throw new Error('Font NotoSans-Bold tidak ditemukan.');
  const pad = 28;
  const maxW = STICKER_SIZE - pad * 2;
  const maxH = STICKER_SIZE - pad * 2;

  // Match reference .ttp / .attp look: keep short phrases on one sleek horizontal line when possible
  let layout = null;
  if (!text.includes('\n') && text.length <= 22) {
    for (let size = 66; size >= 34; size -= 2) {
      if (measureTextWidth(bold, text, size) <= maxW) {
        const lineHeight = size * 1.2;
        layout = { fontSize: size, lines: [text], lineHeight, totalHeight: lineHeight };
        break;
      }
    }
  }
  if (!layout) {
    layout = fitTextLayout(bold, text, maxW, maxH, {
      minSize: 22,
      maxSize: 64,
      lineHeightRatio: 1.2
    });
  }

  const startY = (STICKER_SIZE - layout.totalHeight) / 2;
  const paths = [];
  for (let i = 0; i < layout.lines.length; i++) {
    const line = layout.lines[i];
    if (!line) continue;
    const w = measureTextWidth(bold, line, layout.fontSize);
    const x = (STICKER_SIZE - w) / 2;
    const baselineY = startY + (i + 0.84) * layout.lineHeight;
    paths.push(
      buildTextPathSvg(bold, line, x, baselineY, layout.fontSize, {
        fill: colorHex
      })
    );
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${STICKER_SIZE}" height="${STICKER_SIZE}" viewBox="0 0 ${STICKER_SIZE} ${STICKER_SIZE}">
    ${paths.join('')}
  </svg>`;
}

async function createTtpSticker(rawText) {
  const text = sanitizeText(rawText, 160);
  if (!text) throw new Error('Teks kosong.');
  const svg = buildCenteredBoldTextSvg(text, '#FFFFFF');
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  return encodeStaticWebp512(png, { transparent: true, exactSquare: true });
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

function uploadStickerDirectHttps(token, chatId, payloadBuf, filename, mimeType, replyParamsJson, timeoutMs = STICKER_UPLOAD_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const boundary = `----SpiderizSticker${crypto.randomBytes(10).toString('hex')}`;
    const parts = [
      `--${boundary}\r\nContent-Disposition: form-data; name="chat_id"\r\n\r\n${String(chatId)}\r\n`
    ];
    if (replyParamsJson) {
      parts.push(`--${boundary}\r\nContent-Disposition: form-data; name="reply_parameters"\r\n\r\n${replyParamsJson}\r\n`);
    }
    parts.push(
      `--${boundary}\r\nContent-Disposition: form-data; name="sticker"; filename="${filename}"\r\nContent-Type: ${mimeType}\r\n\r\n`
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
        path: `/bot${token}/sendSticker`,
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
      const toErr = new Error(`sendSticker timeout setelah ${timeoutMs}ms`);
      toErr.code = 'ETIMEDOUT';
      try { req.destroy(toErr); } catch (_) {}
      finish(toErr);
    }, timeoutMs);

    req.on('error', (err) => finish(err));
    req.end(bodyBuf);
  });
}

// ---------- Unified command dispatcher ----------
async function sendStickerFile(ctx, buffer, filename, options = {}) {
  const prepared = await ensureStickerPayload(buffer, filename, options);
  const token = resolveBotToken(ctx);
  const chatId = ctx && ctx.chat ? ctx.chat.id : null;

  if (!token || !chatId) {
    // Fallback only if ctx has no raw token/chatId (e.g., synthetic mock context)
    return ctx.replyWithSticker({ source: prepared.buffer, filename: prepared.filename, contentType: prepared.mimeType });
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
        result = await uploadStickerDirectHttps(
          token,
          chatId,
          prepared.buffer,
          prepared.filename,
          prepared.mimeType,
          replyParamsJson,
          STICKER_UPLOAD_TIMEOUT_MS
        );
      } catch (firstErr) {
        const msg = sanitizeErrorMessage(firstErr, token);
        if (replyParamsJson && firstErr.httpStatus === 400 && /reply|message.*not found/i.test(msg)) {
          replyParamsJson = '';
          result = await uploadStickerDirectHttps(
            token,
            chatId,
            prepared.buffer,
            prepared.filename,
            prepared.mimeType,
            '',
            STICKER_UPLOAD_TIMEOUT_MS
          );
        } else if (firstErr.httpStatus === 429 && attempt < maxAttempts) {
          const waitMs = Math.min(Math.max(1, firstErr.retryAfter || 2) * 1000, 6000);
          console.warn(`[STICKER] 429 rate limit, menunggu ${waitMs}ms sebelum retry ${attempt}/${STICKER_RETRY_DELAYS_MS.length}`);
          await sleep(waitMs);
          lastErr = firstErr;
          continue;
        } else {
          throw firstErr;
        }
      }
      console.log(`[STICKER] Sent ${prepared.filename} ok on attempt ${attempt}/${maxAttempts} (${(prepared.buffer.length / 1024).toFixed(2)} KB)`);
      return result;
    } catch (err) {
      lastErr = err;
      const safeErrMsg = sanitizeErrorMessage(err, token);
      if (isTransientNetworkError(err) && attempt < maxAttempts) {
        const delayMs = STICKER_RETRY_DELAYS_MS[attempt - 1];
        console.warn(`[STICKER] sendSticker gagal (${safeErrMsg}) attempt ${attempt}/${maxAttempts}, retry dalam ${delayMs}ms dengan koneksi baru...`);
        await sleep(delayMs);
        continue;
      }
      throw new Error(safeErrMsg);
    }
  }

  throw new Error(sanitizeErrorMessage(lastErr, token));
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
      await sendStickerFile(ctx, buf, 'sticker.webp', { exactSquare: true, transparent: true });
      return true;
    }

    if (name === 'stikerteksip') {
      const text = input || getRepliedText(msg);
      if (!text) {
        await ctx.reply('Kirim teks atau reply chat abangku, contoh: .stikerteksip faiz ganteng');
        return true;
      }
      await ctx.reply(PROCESSING_TEXT);
      const buf = await createStikerTeksIpSticker(text);
      await sendStickerFile(ctx, buf, 'sticker.webp', { exactSquare: true, transparent: true });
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
      const sticker = msg.reply_to_message && msg.reply_to_message.sticker;
      if (!sticker) {
        await ctx.reply('Reply stiker lalu ketik .toimage abangku');
        return true;
      }
      await ctx.reply(PROCESSING_TEXT);
      try {
        const png = await convertStickerToPhotoPng(ctx, sticker);
        await ctx.replyWithPhoto({ source: png, filename: 'toimage.png' });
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
  uploadStickerDirectHttps,
  sendStickerFile,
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
