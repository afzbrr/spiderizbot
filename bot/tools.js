const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const axios = require('axios');
const sharp = require('sharp');
const { GoogleGenAI } = require('@google/genai');

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const TOOLS_COMMANDS = new Set([
  'tomp3', 'mp3convert',
  'tovn', 'toptt',
  'tts',
  'stt', 'totext',
  'hd', 'remini', 'enhance',
  'translate', 'tr',
  'kalkulator', 'calc', 'hitung'
]);

const IGSTALK_COMMANDS = new Set(['igstalk', 'stalkig']);

const MAX_MEDIA_BYTES = 20 * 1024 * 1024;
const TEMP_DIR = os.tmpdir();

function resolveFfmpegBin() {
  try {
    const bin = require('ffmpeg-static');
    if (bin && fs.existsSync(bin)) {
      try {
        fs.accessSync(bin, fs.constants.X_OK);
        return bin;
      } catch (_) {
        try { fs.chmodSync(bin, 0o755); } catch (_2) {}
      }
      return bin;
    }
  } catch (_) {}
  return 'ffmpeg';
}

function runFfmpeg(args, timeoutMs = 28000) {
  const bin = resolveFfmpegBin();
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024 }, (err, _stdout, stderr) => {
      if (err) {
        const tail = String(stderr || err.message || '').split('\n').slice(-4).join(' ').trim();
        return reject(new Error(tail || 'FFmpeg gagal memproses file'));
      }
      resolve(true);
    });
  });
}

function makeTempPath(ext) {
  const id = crypto.randomBytes(6).toString('hex');
  return path.join(TEMP_DIR, `spideriz_tool_${Date.now()}_${id}.${ext}`);
}

function safeUnlink(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch (_) {}
}

function sanitizeToolError(err, token = '') {
  let msg = String((err && err.message) || err || 'error tidak diketahui');
  if (token) msg = msg.split(token).join('[TOKEN]');
  msg = msg.replace(/https?:\/\/api\.telegram\.org\/bot[^/\s]+/gi, '[TELEGRAM_API]');
  msg = msg.replace(/\b\d{6,12}:[A-Za-z0-9_-]{25,}\b/g, '[TOKEN]');
  if (msg.length > 180) msg = `${msg.slice(0, 177)}...`;
  return msg;
}

function getAudioGeminiClient() {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build'
      }
    }
  });
}

function getTextGeminiClient() {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build'
      }
    }
  });
}

async function downloadTelegramFile(ctx, fileId, maxBytes = MAX_MEDIA_BYTES) {
  const link = await ctx.telegram.getFileLink(fileId);
  const res = await axios.get(link.href, {
    responseType: 'arraybuffer',
    timeout: 22000,
    maxContentLength: maxBytes,
    maxBodyLength: maxBytes
  });
  return Buffer.from(res.data);
}

function pickMediaFromMessage(msg, kinds) {
  if (!msg) return null;
  for (const kind of kinds) {
    if (kind === 'video' && msg.video) {
      return { fileId: msg.video.file_id, fileSize: msg.video.file_size || 0, ext: 'mp4', mime: msg.video.mime_type || 'video/mp4', kind: 'video' };
    }
    if (kind === 'video_note' && msg.video_note) {
      return { fileId: msg.video_note.file_id, fileSize: msg.video_note.file_size || 0, ext: 'mp4', mime: 'video/mp4', kind: 'video_note' };
    }
    if (kind === 'voice' && msg.voice) {
      return { fileId: msg.voice.file_id, fileSize: msg.voice.file_size || 0, ext: 'ogg', mime: msg.voice.mime_type || 'audio/ogg', kind: 'voice' };
    }
    if (kind === 'audio' && msg.audio) {
      const ext = (msg.audio.mime_type || '').includes('ogg') ? 'ogg' : 'mp3';
      return { fileId: msg.audio.file_id, fileSize: msg.audio.file_size || 0, ext, mime: msg.audio.mime_type || 'audio/mpeg', kind: 'audio' };
    }
    if (kind === 'photo' && Array.isArray(msg.photo) && msg.photo.length > 0) {
      const largest = msg.photo[msg.photo.length - 1];
      return { fileId: largest.file_id, fileSize: largest.file_size || 0, ext: 'jpg', mime: 'image/jpeg', kind: 'photo' };
    }
    if (kind === 'sticker' && msg.sticker && !msg.sticker.is_animated && !msg.sticker.is_video) {
      return { fileId: msg.sticker.file_id, fileSize: msg.sticker.file_size || 0, ext: 'webp', mime: 'image/webp', kind: 'sticker' };
    }
    if (kind === 'doc_video' && msg.document && /^video\//i.test(msg.document.mime_type || '')) {
      return { fileId: msg.document.file_id, fileSize: msg.document.file_size || 0, ext: 'mp4', mime: msg.document.mime_type, kind: 'video' };
    }
    if (kind === 'doc_audio' && msg.document && /^audio\//i.test(msg.document.mime_type || '')) {
      return { fileId: msg.document.file_id, fileSize: msg.document.file_size || 0, ext: 'mp3', mime: msg.document.mime_type, kind: 'audio' };
    }
    if (kind === 'doc_image' && msg.document && /^image\//i.test(msg.document.mime_type || '')) {
      return { fileId: msg.document.file_id, fileSize: msg.document.file_size || 0, ext: 'png', mime: msg.document.mime_type, kind: 'photo' };
    }
  }
  return null;
}

function getCandidateMedia(ctx, kinds) {
  const msg = ctx.message;
  const reply = msg && msg.reply_to_message;
  return pickMediaFromMessage(msg, kinds) || pickMediaFromMessage(reply, kinds);
}

// ---------- Safe recursive-descent math evaluator (ZERO eval/Function) ----------
function evaluateMathExpression(rawInput) {
  let expr = String(rawInput || '').trim();
  if (!expr) throw new Error('Ekspresi kosong');
  if (expr.length > 200) throw new Error('Ekspresi terlalu panjang');

  expr = expr
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/:/g, '/')
    .replace(/,/g, '.')
    .replace(/\*\*/g, '^')
    .replace(/(\d+(?:\.\d+)?)\s*%/g, '($1/100)')
    .replace(/(\d)\s*(x)\s*(\d|\()/gi, '$1*$3')
    .replace(/\)\s*(x)\s*(\d|\()/gi, ')*$2');

  const tokens = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (/[0-9.]/.test(ch)) {
      let numStr = '';
      let dots = 0;
      while (i < expr.length && /[0-9.]/.test(expr[i])) {
        if (expr[i] === '.') dots++;
        if (dots > 1) throw new Error('Format angka tidak valid');
        numStr += expr[i++];
      }
      const val = Number(numStr);
      if (!Number.isFinite(val)) throw new Error('Angka tidak valid');
      tokens.push({ type: 'num', value: val });
      continue;
    }
    if (/[a-zA-Z]/.test(ch)) {
      let name = '';
      while (i < expr.length && /[a-zA-Z]/.test(expr[i])) name += expr[i++];
      tokens.push({ type: 'id', value: name.toLowerCase() });
      continue;
    }
    if ('+-*/^()'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    throw new Error(`Simbol tidak didukung: "${ch}"`);
  }

  if (tokens.length === 0) throw new Error('Ekspresi kosong');
  let pos = 0;
  const peek = () => tokens[pos];
  const eat = () => tokens[pos++];

  const funcs = {
    sqrt: (x) => { if (x < 0) throw new Error('Akar bilangan negatif'); return Math.sqrt(x); },
    sin: (x) => Math.sin((x * Math.PI) / 180),
    cos: (x) => Math.cos((x * Math.PI) / 180),
    tan: (x) => Math.tan((x * Math.PI) / 180),
    log: (x) => { if (x <= 0) throw new Error('Log harus > 0'); return Math.log10(x); },
    ln: (x) => { if (x <= 0) throw new Error('Ln harus > 0'); return Math.log(x); },
    abs: (x) => Math.abs(x),
    round: (x) => Math.round(x),
    floor: (x) => Math.floor(x),
    ceil: (x) => Math.ceil(x)
  };
  const consts = { pi: Math.PI, e: Math.E };

  function parseExpr() {
    let left = parseTerm();
    while (peek() && peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = eat().value;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm() {
    let left = parsePower();
    while (peek() && peek().type === 'op' && (peek().value === '*' || peek().value === '/')) {
      const op = eat().value;
      const right = parsePower();
      if (op === '/') {
        if (right === 0) throw new Error('Tidak bisa membagi dengan nol');
        left /= right;
      } else {
        left *= right;
      }
    }
    return left;
  }

  function parsePower() {
    let base = parseUnary();
    if (peek() && peek().type === 'op' && peek().value === '^') {
      eat();
      const exp = parsePower();
      base = Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary() {
    if (peek() && peek().type === 'op' && peek().value === '+') { eat(); return parseUnary(); }
    if (peek() && peek().type === 'op' && peek().value === '-') { eat(); return -parseUnary(); }
    return parsePrimary();
  }

  function parsePrimary() {
    const t = peek();
    if (!t) throw new Error('Ekspresi tidak lengkap');
    if (t.type === 'num') { eat(); return t.value; }
    if (t.type === 'id') {
      eat();
      if (Object.prototype.hasOwnProperty.call(consts, t.value)) return consts[t.value];
      if (Object.prototype.hasOwnProperty.call(funcs, t.value)) {
        if (!peek() || peek().type !== 'op' || peek().value !== '(') {
          throw new Error(`Gunakan kurung untuk ${t.value}(...)`);
        }
        eat();
        const arg = parseExpr();
        if (!peek() || peek().type !== 'op' || peek().value !== ')') throw new Error('Kurung tutup kurang');
        eat();
        return funcs[t.value](arg);
      }
      throw new Error(`Fungsi tidak dikenal: ${t.value}`);
    }
    if (t.type === 'op' && t.value === '(') {
      eat();
      const val = parseExpr();
      if (!peek() || peek().type !== 'op' || peek().value !== ')') throw new Error('Kurung tutup kurang');
      eat();
      return val;
    }
    throw new Error('Ekspresi tidak valid');
  }

  const result = parseExpr();
  if (pos !== tokens.length) throw new Error('Format ekspresi tidak valid');
  if (!Number.isFinite(result)) throw new Error('Hasil tidak terdefinisi / terlalu besar');
  const rounded = Math.abs(result) < 1e-12 ? 0 : Number(result.toPrecision(12));
  return rounded;
}

// ---------- Translation helper (multi-provider) ----------
const SUPPORTED_LANGS = new Set([
  'id', 'en', 'jv', 'su', 'ms', 'ja', 'ko', 'zh', 'zh-cn', 'zh-tw',
  'ar', 'fr', 'de', 'es', 'it', 'pt', 'ru', 'nl', 'th', 'vi', 'hi', 'tr', 'pl'
]);

const LANG_NAMES = {
  id: 'Indonesia', en: 'Inggris', jv: 'Jawa', su: 'Sunda', ms: 'Melayu',
  ja: 'Jepang', ko: 'Korea', zh: 'Mandarin', 'zh-cn': 'Mandarin', 'zh-tw': 'Mandarin (Trad)',
  ar: 'Arab', fr: 'Prancis', de: 'Jerman', es: 'Spanyol', it: 'Italia',
  pt: 'Portugis', ru: 'Rusia', nl: 'Belanda', th: 'Thailand', vi: 'Vietnam',
  hi: 'Hindi', tr: 'Turki', pl: 'Polandia'
};

async function translateText(text, targetLang = 'id') {
  const clean = String(text || '').trim().slice(0, 2000);
  const tl = SUPPORTED_LANGS.has(String(targetLang).toLowerCase()) ? String(targetLang).toLowerCase() : 'id';

  // 1) Chrome dictionary translate endpoint (fast & reliable)
  try {
    const r = await axios.get('https://clients5.google.com/translate_a/t', {
      params: { client: 'dict-chrome-ex', sl: 'auto', tl, q: clean },
      headers: { 'User-Agent': BROWSER_UA },
      timeout: 6000
    });
    const d = r.data;
    if (Array.isArray(d)) {
      if (typeof d[0] === 'string') return { text: d[0], sourceLang: 'auto', targetLang: tl };
      if (Array.isArray(d[0]) && typeof d[0][0] === 'string') {
        const joined = d.map((row) => (Array.isArray(row) ? row[0] : '')).join('');
        return { text: joined, sourceLang: String(d[0][1] || 'auto'), targetLang: tl };
      }
    }
  } catch (_) {}

  // 2) Google GTX fallback
  try {
    const r = await axios.get('https://translate.googleapis.com/translate_a/single', {
      params: { client: 'gtx', sl: 'auto', tl, dt: 't', q: clean },
      headers: { 'User-Agent': BROWSER_UA },
      timeout: 6000
    });
    const chunks = Array.isArray(r.data?.[0]) ? r.data[0].map((c) => c[0] || '').join('') : '';
    if (chunks) return { text: chunks, sourceLang: String(r.data?.[2] || 'auto'), targetLang: tl };
  } catch (_) {}

  // 3) MyMemory fallback
  try {
    const guessSource = tl === 'id' ? 'en' : 'id';
    const r = await axios.get('https://api.mymemory.translated.net/get', {
      params: { q: clean, langpair: `${guessSource}|${tl}` },
      timeout: 6500
    });
    const out = String(r.data?.responseData?.translatedText || '').trim();
    if (out && !/INVALID LANGUAGE PAIR/i.test(out)) {
      return { text: out, sourceLang: guessSource, targetLang: tl };
    }
  } catch (_) {}

  // 4) Gemini fallback if configured
  const ai = getTextGeminiClient();
  if (ai) {
    const inter = await ai.interactions.create({
      model: 'gemini-helium',
      input: `Terjemahkan teks berikut ke bahasa ${LANG_NAMES[tl] || tl}. Balas HANYA hasil terjemahannya saja tanpa penjelasan.\n\n${clean}`,
      store: false
    });
    if (inter && inter.output_text) {
      return { text: inter.output_text.trim(), sourceLang: 'auto', targetLang: tl };
    }
  }

  throw new Error('Semua layanan terjemahan sedang sibuk');
}

// ---------- TTS helper (Google TTS chunked + Gemini TTS fallback) ----------
function splitTtsChunks(text, maxLen = 175) {
  const words = String(text || '').trim().split(/\s+/);
  const chunks = [];
  let cur = '';
  for (const w of words) {
    if (!cur) {
      if (w.length > maxLen) {
        for (let i = 0; i < w.length; i += maxLen) chunks.push(w.slice(i, i + maxLen));
      } else {
        cur = w;
      }
    } else if ((cur.length + 1 + w.length) <= maxLen) {
      cur += ` ${w}`;
    } else {
      chunks.push(cur);
      cur = w;
    }
  }
  if (cur) chunks.push(cur);
  return chunks.slice(0, 8);
}

async function generateTtsAudio(text, lang = 'id') {
  const tl = SUPPORTED_LANGS.has(lang) ? lang : 'id';
  const chunks = splitTtsChunks(text, 175);
  try {
    const buffers = await Promise.all(
      chunks.map(async (chunk) => {
        const res = await axios.get('https://translate.google.com/translate_tts', {
          params: { ie: 'UTF-8', client: 'tw-ob', tl, q: chunk },
          responseType: 'arraybuffer',
          headers: { 'User-Agent': BROWSER_UA },
          timeout: 8000
        });
        return Buffer.from(res.data);
      })
    );
    const mp3Buf = Buffer.concat(buffers);
    if (mp3Buf.length > 512) return { buffer: mp3Buf, ext: 'mp3' };
  } catch (_) {}

  const audioAi = getAudioGeminiClient();
  if (audioAi) {
    const inter = await audioAi.interactions.create({
      model: 'gemini-3.8-flash-lite-tts',
      input: [{ type: 'text', text: String(text).slice(0, 600) }],
      response_format: { type: 'audio' },
      generation_config: { speech_config: [{ voice: 'Kore' }] },
      store: false
    });
    if (inter?.output_audio?.data) {
      return { buffer: Buffer.from(inter.output_audio.data, 'base64'), ext: 'wav' };
    }
  }
  throw new Error('Gagal membuat suara TTS');
}

// ---------- FFmpeg conversion helpers ----------
async function convertBufferToMp3(inputBuf, inputExt = 'mp4') {
  const inFile = makeTempPath(inputExt);
  const outFile = makeTempPath('mp3');
  try {
    fs.writeFileSync(inFile, inputBuf);
    await runFfmpeg([
      '-y', '-i', inFile,
      '-vn', '-acodec', 'libmp3lame',
      '-b:a', '128k', '-ar', '44100', '-ac', '2',
      outFile
    ]);
    const out = fs.readFileSync(outFile);
    if (out.length < 512) throw new Error('Audio kosong atau video tidak memiliki suara');
    return out;
  } finally {
    safeUnlink(inFile);
    safeUnlink(outFile);
  }
}

async function convertBufferToOpusVoice(inputBuf, inputExt = 'mp4') {
  const inFile = makeTempPath(inputExt);
  const outFile = makeTempPath('ogg');
  try {
    fs.writeFileSync(inFile, inputBuf);
    await runFfmpeg([
      '-y', '-i', inFile,
      '-vn', '-c:a', 'libopus',
      '-b:a', '48k', '-vbr', 'on',
      '-ac', '1', '-ar', '48000',
      '-f', 'ogg',
      outFile
    ]);
    const out = fs.readFileSync(outFile);
    if (out.length < 512) throw new Error('Voice note kosong atau video tidak memiliki suara');
    return out;
  } finally {
    safeUnlink(inFile);
    safeUnlink(outFile);
  }
}

// ---------- HD image enhancement (Sharp) ----------
async function enhanceImageToHd(inputBuf) {
  const meta = await sharp(inputBuf).metadata();
  const w = meta.width || 512;
  const h = meta.height || 512;
  const maxSide = Math.max(w, h);
  let targetW = w;
  let targetH = h;
  if (maxSide < 1280) {
    const scale = Math.min(2.5, 1920 / maxSide);
    targetW = Math.round(w * scale);
    targetH = Math.round(h * scale);
  } else if (maxSide < 2000) {
    const scale = Math.min(1.6, 2400 / maxSide);
    targetW = Math.round(w * scale);
    targetH = Math.round(h * scale);
  }

  return sharp(inputBuf)
    .rotate()
    .resize(targetW, targetH, { kernel: sharp.kernel.lanczos3, fit: 'fill' })
    .median(1)
    .modulate({ brightness: 1.03, saturation: 1.08 })
    .linear(1.06, -5)
    .sharpen({ sigma: 1.1, m1: 0.7, m2: 2.0 })
    .jpeg({ quality: 95, chromaSubsampling: '4:4:4', mozjpeg: true })
    .toBuffer();
}

// ---------- Main Tools Handler ----------
async function handleToolCommand(ctx, rawCmd, argsText, hooks = {}) {
  const cmd = String(rawCmd || '').toLowerCase();
  if (!TOOLS_COMMANDS.has(cmd)) return false;

  const token = (ctx?.telegram?.token || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const input = String(argsText || '').trim();
  let limitCharged = false;

  const chargeLimit = async () => {
    if (typeof hooks.checkAndUseLimit === 'function') {
      const lim = hooks.checkAndUseLimit();
      if (lim && !lim.ok) {
        await ctx.reply(lim.message || 'Maaf limit kamu sudah habis abangku.');
        return false;
      }
      limitCharged = true;
    }
    return true;
  };
  const refund = () => {
    if (limitCharged && typeof hooks.refundLimit === 'function') {
      limitCharged = false;
      try { hooks.refundLimit(); } catch (_) {}
    }
  };

  try {
    // 1. .kalkulator
    if (cmd === 'kalkulator' || cmd === 'calc' || cmd === 'hitung') {
      if (!input) {
        return ctx.reply('Kirim hitungannya abangku, contoh:\n.kalkulator (25 + 15) * 2 / 4\n.kalkulator sqrt(144) + 10%');
      }
      if (!(await chargeLimit())) return true;
      const result = evaluateMathExpression(input);
      const formatted = Number.isInteger(result)
        ? result.toLocaleString('id-ID')
        : String(result);
      return ctx.reply(`🧮 KALKULATOR\n\nSoal  : ${input}\nHasil : ${formatted}`);
    }

    // 2. .translate
    if (cmd === 'translate' || cmd === 'tr') {
      const reply = ctx.message && ctx.message.reply_to_message;
      const replyText = reply ? (reply.text || reply.caption || '').trim() : '';
      let targetLang = 'id';
      let textToTranslate = '';

      if (input) {
        const firstSpace = input.indexOf(' ');
        const firstWord = (firstSpace === -1 ? input : input.slice(0, firstSpace)).toLowerCase();
        if (SUPPORTED_LANGS.has(firstWord)) {
          targetLang = firstWord;
          textToTranslate = (firstSpace === -1 ? '' : input.slice(firstSpace + 1)).trim() || replyText;
        } else {
          textToTranslate = input;
        }
      } else {
        textToTranslate = replyText;
      }

      if (!textToTranslate) {
        return ctx.reply('Kirim teks atau reply pesan abangku!\nContoh:\n• .translate en selamat pagi\n• .translate id good morning\n• Reply pesan lalu ketik .translate en');
      }

      if (!(await chargeLimit())) return true;
      const out = await translateText(textToTranslate, targetLang);
      const srcLabel = LANG_NAMES[out.sourceLang] || out.sourceLang.toUpperCase();
      const dstLabel = LANG_NAMES[out.targetLang] || out.targetLang.toUpperCase();
      return ctx.reply(`🌐 TRANSLATE (${srcLabel} → ${dstLabel})\n\n${out.text}`);
    }

    // 3. .tomp3
    if (cmd === 'tomp3' || cmd === 'mp3convert') {
      const media = getCandidateMedia(ctx, ['video', 'video_note', 'doc_video', 'doc_audio', 'audio']);
      if (!media) {
        return ctx.reply('Reply video atau kirim video dengan caption .tomp3 ya abangku!');
      }
      if (media.fileSize > MAX_MEDIA_BYTES) {
        return ctx.reply('Ukuran videonya kebesaran abangku (maks 20 MB). Coba video yang lebih pendek ya.');
      }
      if (!(await chargeLimit())) return true;
      await ctx.reply('oke siap otw proses abangku, tunggu ya');
      ctx.sendChatAction('upload_audio').catch(() => {});
      const inBuf = await downloadTelegramFile(ctx, media.fileId);
      const mp3Buf = await convertBufferToMp3(inBuf, media.ext);
      await ctx.replyWithAudio(
        { source: mp3Buf, filename: 'spideriz_audio.mp3' },
        { title: 'Audio MP3', performer: 'SPIDERIZ BOT' }
      );
      return true;
    }

    // 4. .tovn
    if (cmd === 'tovn' || cmd === 'toptt') {
      const media = getCandidateMedia(ctx, ['video', 'video_note', 'audio', 'voice', 'doc_video', 'doc_audio']);
      if (!media) {
        return ctx.reply('Reply video/audio atau kirim video dengan caption .tovn ya abangku!');
      }
      if (media.fileSize > MAX_MEDIA_BYTES) {
        return ctx.reply('Ukuran filenya kebesaran abangku (maks 20 MB). Coba video/audio yang lebih pendek ya.');
      }
      if (!(await chargeLimit())) return true;
      await ctx.reply('oke siap otw proses abangku, tunggu ya');
      ctx.sendChatAction('record_voice').catch(() => {});
      const inBuf = await downloadTelegramFile(ctx, media.fileId);
      const oggBuf = await convertBufferToOpusVoice(inBuf, media.ext);
      await ctx.replyWithVoice({ source: oggBuf, filename: 'voice.ogg' });
      return true;
    }

    // 5. .tts
    if (cmd === 'tts') {
      const reply = ctx.message && ctx.message.reply_to_message;
      const replyText = reply ? (reply.text || reply.caption || '').trim() : '';
      let lang = 'id';
      let speechText = '';

      if (input) {
        const firstSpace = input.indexOf(' ');
        const firstWord = (firstSpace === -1 ? input : input.slice(0, firstSpace)).toLowerCase();
        if (firstSpace !== -1 && SUPPORTED_LANGS.has(firstWord)) {
          lang = firstWord;
          speechText = input.slice(firstSpace + 1).trim();
        } else {
          speechText = input;
        }
      } else {
        speechText = replyText;
      }

      if (!speechText) {
        return ctx.reply('Kirim teks atau reply pesan abangku!\nContoh:\n• .tts halo apa kabar\n• .tts en good morning\n• Reply pesan lalu ketik .tts');
      }

      if (!(await chargeLimit())) return true;
      await ctx.reply('oke siap otw proses abangku, tunggu ya');
      ctx.sendChatAction('record_voice').catch(() => {});
      const tts = await generateTtsAudio(speechText, lang);
      try {
        const oggBuf = await convertBufferToOpusVoice(tts.buffer, tts.ext);
        await ctx.replyWithVoice({ source: oggBuf, filename: 'tts.ogg' });
      } catch (_) {
        await ctx.replyWithAudio(
          { source: tts.buffer, filename: `tts.${tts.ext}` },
          { title: 'Text to Speech', performer: 'SPIDERIZ BOT' }
        );
      }
      return true;
    }

    // 6. .stt
    if (cmd === 'stt' || cmd === 'totext') {
      const media = getCandidateMedia(ctx, ['voice', 'audio', 'video_note', 'video', 'doc_audio', 'doc_video']);
      if (!media) {
        return ctx.reply('Reply voice note / audio / video atau kirim VN dengan caption .stt ya abangku!');
      }
      if (media.fileSize > MAX_MEDIA_BYTES) {
        return ctx.reply('Ukuran voice note / audionya kebesaran abangku (maks 20 MB).');
      }
      const audioAi = getAudioGeminiClient();
      if (!audioAi) {
        return ctx.reply('Fitur .stt butuh GEMINI_API_KEY di server agar bisa membaca suara abangku.');
      }
      if (!(await chargeLimit())) return true;
      await ctx.reply('oke siap otw proses abangku, tunggu ya');
      ctx.sendChatAction('typing').catch(() => {});
      const inBuf = await downloadTelegramFile(ctx, media.fileId);
      const mp3Buf = await convertBufferToMp3(inBuf, media.ext);

      const inter = await audioAi.interactions.create({
        model: 'gemini-3.5-transcribe',
        input: [
          {
            type: 'audio',
            data: mp3Buf.toString('base64'),
            mime_type: 'audio/mp3'
          },
          {
            type: 'text',
            text: 'Transkripsikan ucapan dalam audio ini secara akurat dalam bahasa aslinya (tanpa komentar tambahan).'
          }
        ],
        store: false
      });

      const transcript = String(inter?.output_text || '').trim();
      if (!transcript) {
        return ctx.reply('Waduh suaranya kurang jelas atau tidak ada ucapan yang terdeteksi abangku.');
      }
      return ctx.reply(`📝 HASIL TRANSKRIP (.stt)\n\n${transcript}`);
    }

    // 7. .hd
    if (cmd === 'hd' || cmd === 'remini' || cmd === 'enhance') {
      const media = getCandidateMedia(ctx, ['photo', 'doc_image', 'sticker']);
      if (!media) {
        return ctx.reply('Reply foto atau kirim foto dengan caption .hd ya abangku!');
      }
      if (media.fileSize > MAX_MEDIA_BYTES) {
        return ctx.reply('Ukuran fotonya kebesaran abangku (maks 20 MB).');
      }
      if (!(await chargeLimit())) return true;
      await ctx.reply('oke siap otw proses abangku, tunggu ya');
      ctx.sendChatAction('upload_photo').catch(() => {});
      const inBuf = await downloadTelegramFile(ctx, media.fileId);
      const hdBuf = await enhanceImageToHd(inBuf);
      await ctx.replyWithPhoto(
        { source: hdBuf, filename: 'spideriz_hd.jpg' },
        { caption: '✨ Foto sudah dijernihkan (HD)' }
      );
      return true;
    }

    return false;
  } catch (err) {
    refund();
    const safeMsg = sanitizeToolError(err, token);
    console.error(`[TOOL:.${cmd}] ERROR:`, safeMsg);
    await ctx.reply(`Waduh gagal proses .${cmd} abangku (${safeMsg}), coba lagi ya.`);
    return true;
  }
}

// ---------- Instagram Stalker (.igstalk) ----------
function formatCountId(num) {
  const n = Number(num);
  if (!Number.isFinite(n) || n < 0) return '-';
  return Math.round(n).toLocaleString('id-ID');
}

function decodeJsonEscaped(s) {
  return String(s || '')
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

async function fetchIgProfileWebApi(username) {
  const res = await axios.get(
    `https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`,
    {
      headers: {
        'User-Agent': BROWSER_UA,
        'x-ig-app-id': '936619743392459',
        Accept: 'application/json'
      },
      timeout: 6500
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

async function fetchIgProfileEmbed(username) {
  const res = await axios.get(`https://www.instagram.com/${encodeURIComponent(username)}/embed/`, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
    timeout: 7000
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
    isPrivate: false,
    isBusiness: false,
    category: '',
    pronouns: Array.isArray(c.pronouns) && c.pronouns.length ? c.pronouns.join('/') : '',
    hasStory: Boolean(c.has_public_story),
    profilePic: c.profile_pic_url || ''
  };
}

async function fetchIgProfileMeta(username) {
  const res = await axios.get(`https://www.instagram.com/${encodeURIComponent(username)}/`, {
    headers: { 'User-Agent': 'WhatsApp/2.23.20.0 A', 'Accept-Language': 'en-US,en;q=0.9' },
    timeout: 6500
  });
  const html = String(res.data || '');
  const descMatch = html.match(/property="og:description"\s+content="([^"]+)"/i) || html.match(/name="description"\s+content="([^"]+)"/i);
  const titleMatch = html.match(/property="og:title"\s+content="([^"]+)"/i);
  const imgMatch = html.match(/property="og:image"\s+content="([^"]+)"/i);
  const desc = descMatch ? decodeJsonEscaped(descMatch[1]) : '';
  if (!desc || /Welcome back to Instagram|Sign in to check out/i.test(desc)) return null;

  const parseNum = (raw) => {
    if (!raw) return undefined;
    const s = String(raw).replace(/,/g, '').trim().toUpperCase();
    if (s.endsWith('B')) return Math.round(parseFloat(s) * 1e9);
    if (s.endsWith('M')) return Math.round(parseFloat(s) * 1e6);
    if (s.endsWith('K')) return Math.round(parseFloat(s) * 1e3);
    const n = Number(s.replace(/\./g, ''));
    return Number.isFinite(n) ? n : undefined;
  };
  const folM = desc.match(/([\d.,]+[KMB]?)\s+Followers/i);
  const fingM = desc.match(/([\d.,]+[KMB]?)\s+Following/i);
  const postM = desc.match(/([\d.,]+[KMB]?)\s+Posts/i);
  const rawTitle = titleMatch ? decodeJsonEscaped(titleMatch[1]) : '';
  const nameM = rawTitle.match(/^(.+?)\s*\(@/);

  return {
    username,
    fullName: nameM ? nameM[1].trim() : '',
    followers: folM ? parseNum(folM[1]) : undefined,
    following: fingM ? parseNum(fingM[1]) : undefined,
    posts: postM ? parseNum(postM[1]) : undefined,
    profilePic: imgMatch ? decodeJsonEscaped(imgMatch[1]) : ''
  };
}

async function fetchInstagramProfile(rawUsername) {
  const username = String(rawUsername || '').trim().replace(/^@+/, '').replace(/^https?:\/\/(?:www\.)?instagram\.com\//i, '').split(/[/?#]/)[0].trim();
  if (!/^[a-zA-Z0-9._]{1,30}$/.test(username)) {
    return { ok: false, invalid: true };
  }

  const [webRes, embedRes, metaRes] = await Promise.allSettled([
    fetchIgProfileWebApi(username),
    fetchIgProfileEmbed(username),
    fetchIgProfileMeta(username)
  ]);

  const web = webRes.status === 'fulfilled' ? webRes.value : null;
  const emb = embedRes.status === 'fulfilled' ? embedRes.value : null;
  const meta = metaRes.status === 'fulfilled' ? metaRes.value : null;

  if (!web && !emb && !meta) {
    return { ok: false, notFound: true, username };
  }

  const merged = {
    username: (web && web.username) || (emb && emb.username) || username,
    fullName: (web && web.fullName) || (emb && emb.fullName) || (meta && meta.fullName) || '-',
    id: (web && web.id) || (emb && emb.id) || '',
    biography: (web && web.biography) || '',
    externalUrl: (web && web.externalUrl) || '',
    followers: web?.followers ?? emb?.followers ?? meta?.followers,
    following: web?.following ?? meta?.following,
    posts: web?.posts ?? emb?.posts ?? meta?.posts,
    isVerified: Boolean(web?.isVerified || emb?.isVerified),
    isPrivate: Boolean(web?.isPrivate),
    isBusiness: Boolean(web?.isBusiness),
    category: (web && web.category) || '',
    pronouns: (emb && emb.pronouns) || '',
    hasStory: Boolean(emb?.hasStory),
    profilePic: (web && web.profilePic) || (emb && emb.profilePic) || (meta && meta.profilePic) || ''
  };

  return { ok: true, profile: merged };
}

async function handleIgStalkCommand(ctx, argsText, hooks = {}) {
  const input = String(argsText || '').trim();
  if (!input) {
    return ctx.reply('Kirim username Instagram-nya abangku, contoh:\n.igstalk instagram\n.igstalk @jokowi');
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
    const cleaned = input.replace(/^@+/, '').replace(/^https?:\/\/(?:www\.)?instagram\.com\//i, '').split(/[/?#]/)[0].trim();
    if (!/^[a-zA-Z0-9._]{1,30}$/.test(cleaned)) {
      return ctx.reply('Username Instagram tidak valid abangku, contoh: .igstalk instagram');
    }

    if (typeof hooks.checkAndUseLimit === 'function') {
      const lim = hooks.checkAndUseLimit();
      if (lim && !lim.ok) {
        return ctx.reply(lim.message || 'Maaf limit kamu sudah habis abangku.');
      }
      limitCharged = true;
    }

    await ctx.reply('oke siap otw proses abangku, tunggu ya');
    ctx.sendChatAction('upload_photo').catch(() => {});

    const result = await fetchInstagramProfile(cleaned);
    if (!result.ok) {
      refund();
      return ctx.reply(`Akun Instagram @${cleaned} tidak ditemukan atau sedang dibatasi abangku, coba username lain ya.`);
    }

    const p = result.profile;
    const badges = [];
    if (p.isVerified) badges.push('☑️ Verified');
    if (p.isPrivate) badges.push('🔒 Privat');
    if (p.isBusiness) badges.push('💼 Bisnis');
    if (p.hasStory) badges.push('🟢 Ada Story');

    const lines = [
      `╭━━〔 🔍 IG STALK 〕━━`,
      `│ 👤 Nama      : ${p.fullName || '-'}`,
      `│ ✦ Username   : @${p.username}`,
      ...(p.id ? [`│ ◈ User ID    : ${p.id}`] : []),
      ...(p.pronouns ? [`│ 💬 Pronouns  : ${p.pronouns}`] : []),
      ...(p.category ? [`│ 🏷 Kategori  : ${p.category}`] : []),
      `│ 👥 Followers : ${formatCountId(p.followers)}`,
      `│ ➕ Mengikuti : ${formatCountId(p.following)}`,
      `│ 📸 Postingan : ${formatCountId(p.posts)}`,
      ...(badges.length ? [`│ 🛡 Status    : ${badges.join(' • ')}`] : []),
      `╰━━━━━━━━━━━━━━━━━━`
    ];
    if (p.biography) lines.push(`\n📝 Bio:\n${p.biography.slice(0, 350)}`);
    if (p.externalUrl) lines.push(`\n🔗 Link: ${p.externalUrl}`);
    lines.push(`\n🌐 https://instagram.com/${p.username}`);

    const caption = lines.join('\n').slice(0, 1024);

    if (p.profilePic) {
      try {
        const picRes = await axios.get(p.profilePic, {
          responseType: 'arraybuffer',
          headers: { 'User-Agent': BROWSER_UA, Referer: 'https://www.instagram.com/' },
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
    const safeMsg = sanitizeToolError(err, token);
    console.error('[IGSTALK] ERROR:', safeMsg);
    await ctx.reply(`Waduh gagal stalk @${input} abangku (${safeMsg}), coba lagi ya.`);
    return true;
  }
}

module.exports = {
  TOOLS_COMMANDS,
  IGSTALK_COMMANDS,
  handleToolCommand,
  handleIgStalkCommand,
  evaluateMathExpression,
  translateText,
  fetchInstagramProfile
};
