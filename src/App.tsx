/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export default function App() {
  return (
    <div className="min-h-screen bg-[#0b0e14] text-slate-100 flex items-center justify-center p-6">
      <div className="max-w-lg w-full rounded-xl border border-white/10 bg-[#121722] p-6 space-y-3">
        <h1 className="text-xl font-semibold tracking-tight">SPIDERIZ BOT</h1>
        <p className="text-sm text-slate-400">
          Bot Telegram Grup Iseng oleh Faiz (@istamina). Jalankan server utama dengan{' '}
          <code className="text-sky-400">node bot/index.js</code> untuk membuka dashboard lengkap di port 3000.
        </p>
      </div>
    </div>
  );
}
