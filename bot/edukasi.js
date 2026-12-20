const axios = require('axios');
const { GoogleGenAI } = require('@google/genai');

const EDUKASI_COMMANDS = new Set(['kbbi', 'sinonim', 'antonim']);

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function getGeminiClient() {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
  });
}

function decodeHtml(str) {
  return String(str || '')
    .replace(/&#183;/g, '·')
    .replace(/&#150;/g, '–')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#039;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanWordInput(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^[^a-z0-9\s-]+|[^a-z0-9\s-]+$/gi, '')
    .slice(0, 60);
}

async function lookupKbbi(rawWord) {
  const word = cleanWordInput(rawWord);
  if (!word) return null;

  // 1) Official kbbi.web.id
  try {
    const res = await axios.get(`https://kbbi.web.id/${encodeURIComponent(word)}`, {
      headers: { 'User-Agent': BROWSER_UA },
      timeout: 7000
    });
    const html = String(res.data || '');
    const m = html.match(/<div id="d1"[^>]*>([\s\S]*?)<\/div>/i);
    if (m && m[1]) {
      let body = m[1]
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<b>(\d+)<\/b>/gi, '\n• [$1] ')
        .replace(/<em>([^<]+)<\/em>/gi, '($1)')
        .replace(/<[^>]+>/g, '');
      const lines = body
        .split('\n')
        .map((l) => decodeHtml(l))
        .filter((l) => l && !/^Pranala/i.test(l));
      const joined = lines.join('\n').trim();
      if (joined && !/tidak ditemukan/i.test(joined) && joined.length > 8) {
        return {
          word,
          text: joined.slice(0, 2600),
          source: 'KBBI Online'
        };
      }
    }
  } catch (_) {}

  // 2) Gemini fallback if GEMINI_API_KEY configured
  const ai = getGeminiClient();
  if (ai) {
    try {
      const inter = await ai.interactions.create({
        model: 'gemini-helium',
        input: `Berikan definisi KBBI yang akurat dan ringkas untuk kata bahasa Indonesia "${word}". Sertakan kelas kata (nomina/verba/adjektiva/dll) dan arti bernomor jika lebih dari satu. Jika kata tidak ada di KBBI, tulis persis: TIDAK_DITEMUKAN.`,
        store: false
      });
      const out = String(inter?.output_text || '').trim();
      if (out && !/TIDAK_DITEMUKAN/i.test(out)) {
        return { word, text: out.slice(0, 2400), source: 'KBBI' };
      }
    } catch (_) {}
  }

  return null;
}

async function lookupPersamaanKata(rawWord, mode = 'sinonim') {
  const word = cleanWordInput(rawWord);
  if (!word) return null;

  // 1) persamaankata.com (contains BOTH sinonim & antonim sections!)
  try {
    const res = await axios.get(`https://www.persamaankata.com/search.php?q=${encodeURIComponent(word)}`, {
      headers: { 'User-Agent': BROWSER_UA },
      timeout: 7000
    });
    const html = String(res.data || '');
    const regex = mode === 'antonim'
      ? /<h[23][^>]*>[\s\S]*?antonim[\s\S]*?<\/h[23]>([\s\S]*?)(?=<h[23][^>]*>)/i
      : /<h[23][^>]*>[\s\S]*?sinonim[\s\S]*?<\/h[23]>([\s\S]*?)(?=<h[23][^>]*>)/i;
    const sec = html.match(regex);
    if (sec && sec[1]) {
      const out = [];
      const seen = new Set();
      for (const m of sec[1].matchAll(/<a[^>]*>([^<]{2,40})<\/a>/gi)) {
        const w = decodeHtml(m[1]);
        if (w && w.toLowerCase() !== word && !seen.has(w.toLowerCase())) {
          seen.add(w.toLowerCase());
          out.push(w);
        }
      }
      if (out.length > 0) {
        return {
          word,
          items: out.slice(0, 35),
          source: 'Tesaurus Indonesia'
        };
      }
    }
  } catch (_) {}

  // 2) Wiktionary Bahasa Indonesia fallback
  try {
    const res = await axios.get('https://id.wiktionary.org/w/api.php', {
      params: { action: 'parse', page: word, prop: 'wikitext', format: 'json' },
      headers: { 'User-Agent': 'SpiderizBot/1.0' },
      timeout: 6000
    });
    const wt = String(res.data?.parse?.wikitext?.['*'] || '');
    const re = mode === 'antonim'
      ? /\{\{antonim\|([^}]+)\}\}|(?:^|\n)\s*[*#]?\s*Antonim\s*:\s*([^\n]+)/i
      : /\{\{sinonim\|([^}]+)\}\}|(?:^|\n)\s*[*#]?\s*Sinonim\s*:\s*([^\n]+)/i;
    const m = wt.match(re);
    if (m) {
      const raw = (m[1] || m[2] || '').replace(/\[\[([^|\]]+\|)?([^\]]+)\]\]/g, '$2');
      const items = raw
        .split(/[|,;]+/)
        .map((x) => x.replace(/['{}[\]]/g, '').trim())
        .filter((x) => x.length >= 2 && x.length <= 40 && x.toLowerCase() !== word);
      if (items.length > 0) {
        return { word, items: [...new Set(items)].slice(0, 30), source: 'Wiktionary ID' };
      }
    }
  } catch (_) {}

  // 3) Gemini fallback if configured
  const ai = getGeminiClient();
  if (ai) {
    try {
      const label = mode === 'antonim' ? 'antonim (lawan kata)' : 'sinonim (persamaan kata)';
      const inter = await ai.interactions.create({
        model: 'gemini-helium',
        input: `Sebutkan daftar ${label} dalam bahasa Indonesia yang benar untuk kata "${word}", pisahkan dengan koma saja tanpa kalimat tambahan. Jika tidak ada, tulis: TIDAK_ADA.`,
        store: false
      });
      const out = String(inter?.output_text || '').trim();
      if (out && !/TIDAK_ADA/i.test(out)) {
        const items = out.split(/[,;\n]+/).map((s) => s.replace(/^[-•*\d.\s]+/, '').trim()).filter((s) => s.length >= 2 && s.length <= 40);
        if (items.length > 0) {
          return { word, items: [...new Set(items)].slice(0, 30), source: 'Tesaurus' };
        }
      }
    } catch (_) {}
  }

  return null;
}

async function handleEdukasiCommand(ctx, rawCmd, argsText, hooks = {}) {
  const cmd = String(rawCmd || '').toLowerCase();
  if (!EDUKASI_COMMANDS.has(cmd)) return false;

  const word = cleanWordInput(argsText);
  if (!word) {
    const contoh = cmd === 'kbbi' ? '.kbbi cinta' : (cmd === 'sinonim' ? '.sinonim baik' : '.antonim besar');
    return ctx.reply(`Kirim katanya abangku, contoh: ${contoh}`);
  }

  let limitCharged = false;
  if (typeof hooks.checkAndUseLimit === 'function') {
    const lim = hooks.checkAndUseLimit();
    if (lim && !lim.ok) {
      return ctx.reply(lim.message || 'Maaf limit kamu sudah habis abangku.');
    }
    limitCharged = true;
  }
  const refund = () => {
    if (limitCharged && typeof hooks.refundLimit === 'function') {
      limitCharged = false;
      try { hooks.refundLimit(); } catch (_) {}
    }
  };

  try {
    ctx.sendChatAction('typing').catch(() => {});

    if (cmd === 'kbbi') {
      const res = await lookupKbbi(word);
      if (!res) {
        refund();
        return ctx.reply(`Maaf abangku, kata "${word}" tidak ditemukan di KBBI.`);
      }
      return ctx.reply(`╭━━〔 📚 KBBI 〕━━\n│ ◈ Kata : ${res.word}\n╰━━━━━━━━━━━━━━━━\n\n${res.text}`);
    }

    if (cmd === 'sinonim') {
      const res = await lookupPersamaanKata(word, 'sinonim');
      if (!res) {
        refund();
        return ctx.reply(`Maaf abangku, sinonim untuk kata "${word}" belum ditemukan.`);
      }
      return ctx.reply(`╭━━〔 📖 SINONIM 〕━━\n│ ◈ Kata : ${res.word}\n╰━━━━━━━━━━━━━━━━━━\n\n${res.items.join(', ')}`);
    }

    if (cmd === 'antonim') {
      const res = await lookupPersamaanKata(word, 'antonim');
      if (!res) {
        refund();
        return ctx.reply(`Maaf abangku, antonim untuk kata "${word}" belum ditemukan.`);
      }
      return ctx.reply(`╭━━〔 ↔️ ANTONIM 〕━━\n│ ◈ Kata : ${res.word}\n╰━━━━━━━━━━━━━━━━━━\n\n${res.items.join(', ')}`);
    }

    return false;
  } catch (err) {
    refund();
    console.error(`[EDUKASI:.${cmd}] ERROR:`, err.message);
    return ctx.reply(`Waduh gagal mencari .${cmd} abangku, coba lagi sebentar ya.`);
  }
}

module.exports = {
  EDUKASI_COMMANDS,
  handleEdukasiCommand,
  lookupKbbi,
  lookupPersamaanKata
};
