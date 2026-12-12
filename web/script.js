(function () {
  const GITHUB_REPO_URL = 'https://github.com/istamina/spideriz-bot';

  let cachedUsers = [];

  function showToast(message) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = message;
    el.classList.add('show');
    window.clearTimeout(showToast._timer);
    showToast._timer = window.setTimeout(() => {
      el.classList.remove('show');
    }, 2600);
  }

  function updateWibClock() {
    const now = new Date();
    const timeFormatted = new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    }).format(now).replace(/\./g, ':');

    const dateFormatted = new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    }).format(now);

    const clockEl = document.getElementById('wibClock');
    const dateEl = document.getElementById('wibDate');
    if (clockEl) clockEl.textContent = `${timeFormatted} WIB`;
    if (dateEl) dateEl.textContent = dateFormatted;
  }

  function escapeHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderUserLeaderboard(filterText = '') {
    const tbody = document.getElementById('userLeaderboardBody');
    if (!tbody) return;

    const query = filterText.trim().toLowerCase();
    const filtered = query
      ? cachedUsers.filter(u =>
          String(u.name || '').toLowerCase().includes(query) ||
          String(u.username || '').toLowerCase().includes(query)
        )
      : cachedUsers;

    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="4" class="empty-cell">Belum ada data user yang cocok.</td></tr>';
      return;
    }

    tbody.innerHTML = filtered
      .map((u) => {
        const ownerTag = u.isOwner ? '<span class="owner-badge">OWNER</span>' : '';
        const nameText = u.isOwner ? 'Faiz 👑 [OWNER]' : escapeHtml(u.name || 'Pengguna');
        return `
          <tr>
            <td class="mono">${u.rank}</td>
            <td>
              <div class="user-name-cell">
                <span>${nameText}</span>
                ${ownerTag}
              </div>
            </td>
            <td class="num mono">${u.isOwner ? 'Unlimited' : `Lv ${u.level}`}</td>
            <td class="num mono">${u.isOwner ? 'Unlimited COIN' : `${Number(u.coin || 0).toLocaleString('id-ID')} COIN`}</td>
          </tr>
        `;
      })
      .join('');
  }

  function renderGroupLeaderboard(groups) {
    const container = document.getElementById('groupLeaderboardList');
    if (!container) return;

    if (!groups || !groups.length) {
      container.innerHTML = '<div class="empty-cell">Belum ada grup terdaftar. Tambahkan @spideriz_bot ke grup Telegram untuk muncul di sini.</div>';
      return;
    }

    container.innerHTML = groups
      .map((g) => {
        const hasLink = g.link && /^https?:\/\//i.test(g.link);
        const linkHtml = hasLink
          ? `<a href="${escapeHtml(g.link)}" target="_blank" rel="noopener noreferrer" class="group-link">${escapeHtml(g.link)}</a>`
          : '<span class="group-link-muted">Link grup privat (bot belum admin)</span>';

        return `
          <div class="group-row">
            <div class="group-main">
              <span class="group-rank mono">${g.rank}.</span>
              <div class="group-info">
                <div class="group-name">${escapeHtml(g.name || 'Grup Telegram')}</div>
                ${linkHtml}
              </div>
            </div>
            <div class="group-members mono">${Number(g.memberCount || 0).toLocaleString('id-ID')} Member</div>
          </div>
        `;
      })
      .join('');
  }

  async function loadDashboardData() {
    try {
      const [statusRes, lbRes] = await Promise.all([
        fetch('/api/status'),
        fetch('/api/leaderboard')
      ]);

      if (!statusRes.ok || !lbRes.ok) {
        throw new Error('Gagal memuat API dashboard');
      }

      const status = await statusRes.json();
      const leaderboard = await lbRes.json();

      const statusTextEl = document.getElementById('botStatusLabel');
      const statStatusEl = document.getElementById('statStatus');
      if (status.botOnline) {
        if (statusTextEl) {
          statusTextEl.textContent = 'Bot Online 24/7';
          statusTextEl.className = 'status-text online';
        }
        if (statStatusEl) statStatusEl.textContent = 'Online';
      } else {
        if (statusTextEl) {
          statusTextEl.textContent = status.tokenConfigured ? 'Menghubungkan...' : 'Siap (Isi BOT_TOKEN di .env)';
          statusTextEl.className = 'status-text waiting';
        }
        if (statStatusEl) statStatusEl.textContent = status.tokenConfigured ? 'Connecting' : 'Standby';
      }

      const botNameVal = document.getElementById('botNameVal');
      const botUsernameVal = document.getElementById('botUsernameVal');
      if (botNameVal) botNameVal.textContent = status.botName || 'SPIDERIZ BOT';
      if (botUsernameVal) botUsernameVal.textContent = status.botUsername || '@spideriz_bot';

      const statUsers = document.getElementById('statUsers');
      const statGroups = document.getElementById('statGroups');
      const statCoins = document.getElementById('statCoins');
      if (statUsers) statUsers.textContent = Number(status.stats?.totalUsers || 0).toLocaleString('id-ID');
      if (statGroups) statGroups.textContent = Number(status.stats?.totalGroups || 0).toLocaleString('id-ID');
      if (statCoins) statCoins.textContent = Number(status.stats?.totalCoins || 0).toLocaleString('id-ID');

      cachedUsers = Array.isArray(leaderboard.users) ? leaderboard.users : [];
      const searchInput = document.getElementById('searchUserInput');
      renderUserLeaderboard(searchInput ? searchInput.value : '');
      renderGroupLeaderboard(Array.isArray(leaderboard.groups) ? leaderboard.groups : []);

      const footerSync = document.getElementById('footerSync');
      if (footerSync) {
        footerSync.textContent = `Terakhir diperbarui: ${status.wibTime || ''}`;
      }
    } catch (err) {
      const tbody = document.getElementById('userLeaderboardBody');
      if (tbody) {
        tbody.innerHTML = '<tr><td colspan="4" class="empty-cell">Gagal memuat data dari server.</td></tr>';
      }
      showToast('Gagal memuat data dashboard.');
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    updateWibClock();
    window.setInterval(updateWibClock, 1000);

    loadDashboardData();
    window.setInterval(loadDashboardData, 30000);

    const searchInput = document.getElementById('searchUserInput');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        renderUserLeaderboard(e.target.value);
      });
    }

    const refreshBtn = document.getElementById('refreshBtn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', () => {
        loadDashboardData();
        showToast('Data dashboard diperbarui.');
      });
    }

    const copyGithubBtn = document.getElementById('copyGithubBtn');
    if (copyGithubBtn) {
      copyGithubBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(GITHUB_REPO_URL);
          showToast('Link GitHub disalin ke clipboard!');
        } catch (_) {
          showToast(`Link GitHub: ${GITHUB_REPO_URL}`);
        }
      });
    }
  });
})();
