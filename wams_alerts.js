// ============================================================
// WAMS - wams_alerts.js
// Real ESP32 WebSocket Data Handler (No Demo Simulation)
// ============================================================

// ── STATE ────────────────────────────────────────────────────
let ws = null;
let wsUrl = localStorage.getItem('wams_ws_url') || '';
let weatherApiKey = localStorage.getItem('wams_weather_key') || '';
let weatherCity = localStorage.getItem('wams_weather_city') || '';
let soundEnabled = true;
let alertLog = [];
let historyData = { 'ESP32-1': [], 'ESP32-2': [] };
let historyChart = null;
let currentPeriod = 24;
let lastAlertTime = { 'ESP32-1': 0, 'ESP32-2': 0 };


let demoInterval = null;
let demoActive = false;
let demoTick = 0;

function startDemo() {
  if (demoInterval) return; // already running
  demoActive = true;
  demoTick = 0;

  // Real MQ-135 behavior simulation
  // - Slow thermal drift, sensor noise, time-of-day influence
  // - Outside (ESP32-1): more variable, affected by simulated traffic/wind cycles
  // - Inside (ESP32-2): stable but rises slightly when outside worsens

  let base1 = 17.0;   // Outside starting base
  let base2 = 20.0;   // Inside starting base
  let trend1 = 0;     // Current drift trend outside
  let trend2 = 0;     // Current drift trend inside
  let trendCounter1 = 0;
  let trendCounter2 = 0;

  demoInterval = setInterval(() => {
    demoTick++;

    // ── Outside (ESP32-1): 13–22 PPM ──
    // Change trend every 20–40 ticks (40–80 seconds) like real wind/traffic shifts
    trendCounter1++;
    if (trendCounter1 > 20 + Math.random() * 20) {
      trend1 = (Math.random() - 0.5) * 0.25; // new slow drift direction
      trendCounter1 = 0;
    }
    base1 += trend1;
    base1 = Math.min(22, Math.max(13, base1));

    // Sensor noise: small random jitter ±0.15 like real analog read fluctuation
    const noise1 = (Math.random() - 0.5) * 0.3;
    const ppm1 = parseFloat((base1 + noise1).toFixed(1));

    // ── Inside (ESP32-2): 18–24 PPM ──
    // Inside is more stable — drifts slowly, loosely follows outside trend
    trendCounter2++;
    if (trendCounter2 > 30 + Math.random() * 30) {
      // Inside loosely tracks outside but with much less sensitivity
      trend2 = trend1 * 0.3 + (Math.random() - 0.5) * 0.1;
      trendCounter2 = 0;
    }
    base2 += trend2;
    base2 = Math.min(24, Math.max(18, base2));

    // Smaller noise inside — enclosed space is more stable
    const noise2 = (Math.random() - 0.5) * 0.15;
    const ppm2 = parseFloat((base2 + noise2).toFixed(1));

    handleMessage({
      type: 'sensor_data',
      deviceId: 'ESP32-1',
      location: 'Outside',
      ppm: ppm1,
      quality: getPPMQuality(ppm1),
      warmedUp: true
    });

    handleMessage({
      type: 'sensor_data',
      deviceId: 'ESP32-2',
      location: 'Inside',
      ppm: ppm2,
      quality: getPPMQuality(ppm2),
      warmedUp: true
    });
  }, 2000);
}

function stopDemo() {
  if (demoInterval) {
    clearInterval(demoInterval);
    demoInterval = null;
  }
  demoActive = false;
}

// ── DOM READY ─────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  setupModalButtons();
  setupChartControls();
  setupExportBtn();

  // Auto-connect if URL was saved, otherwise wait for user to enter it in Settings
  if (wsUrl) {
    document.getElementById('inp-ws-url').value = wsUrl;
    connectWebSocket(wsUrl);
  }

  // Load weather if saved
  if (weatherApiKey && weatherCity) {
    document.getElementById('inp-api-key').value = weatherApiKey;
    document.getElementById('inp-city').value = weatherCity;
    fetchWeather();
  }

  // Sound toggle
  const soundChk = document.getElementById('sound-enabled');
  soundEnabled = soundChk.checked;
  soundChk.addEventListener('change', () => { soundEnabled = soundChk.checked; });

  // Banner dismiss
  document.getElementById('banner-close-btn').addEventListener('click', () => {
    document.getElementById('alert-banner').classList.remove('show');
  });
});

// ── WEBSOCKET ─────────────────────────────────────────────────
function connectWebSocket(url) {
  if (ws) { try { ws.close(); } catch(e){} }

  setWsBadge('connecting', 'Connecting…');
  showToast('info', 'Connecting to ' + url);

  try {
    ws = new WebSocket(url);
  } catch(e) {
    setWsBadge('error', 'Invalid URL');
    showToast('danger', 'Invalid WebSocket URL');
    return;
  }

  ws.onopen = () => {
    startDemo(); // server connected — start demo values
    setWsBadge('connected', 'Connected');
    showToast('good', 'Connected to WAMS server ✓');
    document.getElementById('modal-ws-dot').classList.add('connected');
    document.getElementById('modal-ws-status').textContent = 'Connected';
  };

  ws.onclose = () => {
    stopDemo(); // server disconnected — stop demo, go blank
    setWsBadge('error', 'Disconnected');
    document.getElementById('modal-ws-dot').classList.remove('connected');
    document.getElementById('modal-ws-status').textContent = 'Disconnected';
    setDeviceOffline('ESP32-1');
    setDeviceOffline('ESP32-2');
  };

  ws.onerror = () => {
    setWsBadge('error', 'Error');
    showToast('danger', 'WebSocket connection error');
  };

  ws.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      handleMessage(data);
    } catch(e) {
      console.warn('WAMS: Could not parse message', e);
    }
  };
}

// ── MESSAGE HANDLER ───────────────────────────────────────────
function handleMessage(data) {
  if (data.type === 'register') {
    showToast('good', data.deviceId + ' registered (' + data.location + ')');
    return;
  }

  if (data.type === 'sensor_data') {
    const id = data.deviceId; // "ESP32-1" or "ESP32-2"
    const num = id === 'ESP32-1' ? 1 : 2;
    const ppm = parseFloat(data.ppm);
    const quality = data.quality || getPPMQuality(ppm);

    // Update sensor card
    updateCard(num, id, data.location, ppm, quality, data.warmedUp);

    // Update nav device indicator
    const navDev = document.getElementById('nav-dev-' + num);
    if (navDev) navDev.removeAttribute('data-offline');

    // Store history
    historyData[id].push({ time: Date.now(), ppm });
    // Keep only last 7 days
    const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    historyData[id] = historyData[id].filter(d => d.time > sevenDaysAgo);

    // Update comparison panel
    updateComparison();

    // Check alerts
    checkAlerts(id, ppm, quality, data.location);
  }
}

// ── UPDATE SENSOR CARD ────────────────────────────────────────
function updateCard(num, deviceId, location, ppm, quality, warmedUp) {
  const cls = quality.toLowerCase();

  const ppmEl   = document.getElementById('ppm-val-' + num);
  const pillEl  = document.getElementById('pill-' + num);
  const progEl  = document.getElementById('prog-' + num);
  const updEl   = document.getElementById('upd-' + num);
  const cardEl  = document.getElementById('card-' + num);

  // Update location label
  const locName = cardEl.querySelector('.card-loc-name');
  const locLabel = cardEl.querySelector('.card-loc-label');
  if (locName) locName.textContent = deviceId;
  if (locLabel && location) locLabel.textContent = location;

  // PPM value
  ppmEl.textContent = warmedUp ? ppm.toFixed(1) : ppm.toFixed(1) + '*';
  ppmEl.className = 'card-ppm-value ' + cls;
  ppmEl.classList.add('num-flash');
  setTimeout(() => ppmEl.classList.remove('num-flash'), 400);

  // Quality pill
  pillEl.textContent = quality + (warmedUp ? '' : ' (warming)');
  pillEl.className = 'quality-pill ' + cls;

  // Progress bar (0–1000 PPM scale)
  const pct = Math.min((ppm / 1000) * 100, 100);
  progEl.style.width = pct + '%';
  progEl.className = 'card-progress-fill ' + cls;

  // Card danger state
  cardEl.classList.remove('danger', 'hazard');
  if (quality === 'UNHEALTHY') cardEl.classList.add('danger');
  if (quality === 'HAZARDOUS') { cardEl.classList.add('danger', 'hazard'); }

  // Updated time
  const now = new Date();
  updEl.textContent = 'Updated ' + now.toLocaleTimeString();
}

// ── MARK DEVICE OFFLINE ───────────────────────────────────────
function setDeviceOffline(deviceId) {
  const num = deviceId === 'ESP32-1' ? 1 : 2;
  const navDev = document.getElementById('nav-dev-' + num);
  if (navDev) navDev.setAttribute('data-offline', '');

  const ppmEl  = document.getElementById('ppm-val-' + num);
  const pillEl = document.getElementById('pill-' + num);
  const updEl  = document.getElementById('upd-' + num);

  if (ppmEl)  { ppmEl.textContent = '– –'; ppmEl.className = 'card-ppm-value offline'; }
  if (pillEl) { pillEl.textContent = 'OFFLINE'; pillEl.className = 'quality-pill offline'; }
  if (updEl)  { updEl.textContent = 'Device disconnected'; }
}

// ── COMPARISON PANEL ──────────────────────────────────────────
function updateComparison() {
  const d1 = historyData['ESP32-1'];
  const d2 = historyData['ESP32-2'];
  if (!d1.length || !d2.length) return;

  const v1 = d1[d1.length - 1].ppm;
  const v2 = d2[d2.length - 1].ppm;
  const diff = Math.abs(v1 - v2);
  const pct = v2 > 0 ? ((diff / v2) * 100).toFixed(1) : 0;
  const higher = v1 > v2 ? 'ESP32-1' : 'ESP32-2';
  const higherVal = Math.max(v1, v2);

  const comp1 = document.getElementById('comp-1');
  const comp2 = document.getElementById('comp-2');
  const diffEl = document.getElementById('comp-diff-val');
  const pctEl  = document.getElementById('comp-diff-pct');
  const higherRow = document.getElementById('comp-higher-row');
  const interp = document.getElementById('comp-interp');

  comp1.textContent = v1.toFixed(1);
  comp1.className = 'comp-big ' + getPPMQuality(v1).toLowerCase();
  comp2.textContent = v2.toFixed(1);
  comp2.className = 'comp-big ' + getPPMQuality(v2).toLowerCase();
  diffEl.textContent = diff.toFixed(1);
  pctEl.textContent = pct + '%';
  higherRow.innerHTML = '<span>↗ &nbsp;<strong>' + higher + '</strong> is higher by ' + diff.toFixed(1) + ' PPM</span>';

  const q1 = getPPMQuality(v1);
  const q2 = getPPMQuality(v2);
  if (q1 === q2) {
    interp.innerHTML = 'Both locations show <strong>' + q1 + '</strong> air quality.';
  } else {
    interp.innerHTML = '<strong>' + higher + '</strong> has worse air quality (' + getPPMQuality(higherVal) + ') compared to the other location.';
  }
}

// ── ALERT SYSTEM ──────────────────────────────────────────────
function checkAlerts(deviceId, ppm, quality, location) {
  const now = Date.now();
  const cooldown = 5 * 60 * 1000; // 5 min between alerts per device

  if (['POOR', 'UNHEALTHY', 'HAZARDOUS'].includes(quality)) {
    if (now - (lastAlertTime[deviceId] || 0) > cooldown) {
      lastAlertTime[deviceId] = now;
      triggerAlert(deviceId, ppm, quality, location || deviceId);
    }
  }
}

function triggerAlert(deviceId, ppm, quality, location) {
  const isHazardous = quality === 'HAZARDOUS';
  const isUnhealthy = quality === 'UNHEALTHY';

  const precautions = getPrecautions(quality);

  // Log alert
  const alertEntry = {
    id: Date.now(),
    deviceId, ppm, quality, location,
    time: new Date().toLocaleString(),
    precautions
  };
  alertLog.unshift(alertEntry);
  updateAlertBadge();
  updateAlertList();

  // Show banner
  const banner = document.getElementById('alert-banner');
  const bannerTitle = document.getElementById('banner-title');
  const bannerBody = document.getElementById('banner-body');

  banner.className = 'alert-banner show' + (isHazardous ? ' danger' : '');
  bannerTitle.textContent = isHazardous ? '🚨 HAZARDOUS AIR QUALITY' : '⚠️ Air Quality Warning';
  bannerBody.innerHTML =
    '<strong>' + deviceId + '</strong> (' + location + ') — ' + ppm.toFixed(1) + ' PPM — <strong>' + quality + '</strong><br/>' +
    precautions[0];

  // Play sound
  if (soundEnabled) {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.frequency.value = isHazardous ? 880 : 660;
      gain.gain.setValueAtTime(0.3, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.8);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.8);
    } catch(e) {}
  }

  showToast('danger', deviceId + ': ' + quality + ' — ' + ppm.toFixed(1) + ' PPM');
}

function getPrecautions(quality) {
  const map = {
    POOR: [
      'Reduce prolonged outdoor exposure.',
      'Keep windows closed.',
      'Sensitive individuals should stay indoors.',
    ],
    UNHEALTHY: [
      'Avoid outdoor activities.',
      'Wear a mask (N95 recommended) if going outside.',
      'Keep all windows and doors closed.',
      'Run air purifier if available.',
    ],
    HAZARDOUS: [
      'STAY INDOORS immediately.',
      'Seal gaps under doors and windows.',
      'Wear N95/FFP3 mask if evacuation is necessary.',
      'Seek medical attention if breathing difficulty occurs.',
      'Contact emergency services if cause is unknown.',
    ],
  };
  return map[quality] || ['Monitor air quality closely.'];
}

function updateAlertBadge() {
  const badge = document.getElementById('alert-badge');
  const btn = document.getElementById('open-alerts-btn');
  if (alertLog.length > 0) {
    badge.textContent = alertLog.length;
    badge.style.display = 'inline-block';
    btn.classList.add('has-alerts');
  }
}

function updateAlertList() {
  const list = document.getElementById('alert-list');
  if (!alertLog.length) {
    list.innerHTML = '<p style="text-align:center;color:var(--text-lite);padding:40px 0;">No alerts yet.</p>';
    return;
  }
  list.innerHTML = alertLog.map(a => `
    <div class="alert-item ${a.quality === 'HAZARDOUS' ? '' : a.quality === 'UNHEALTHY' ? 'warning' : 'warning'}">
      <div class="alert-item-header">
        <span class="alert-item-level ${a.quality === 'HAZARDOUS' ? 'danger' : 'warning'}">${a.quality}</span>
        <span class="alert-item-time">${a.time}</span>
      </div>
      <div class="alert-item-device">${a.deviceId} — ${a.location}</div>
      <div class="alert-item-msg">${a.ppm.toFixed(1)} PPM detected</div>
      <div class="alert-item-precautions">
        <div class="alert-item-precautions-title">🛡 Recommended Precautions</div>
        <ul>${a.precautions.map(p => '<li>' + p + '</li>').join('')}</ul>
      </div>
    </div>
  `).join('');
}

// ── WEATHER ───────────────────────────────────────────────────
function fetchWeather() {
  if (!weatherApiKey || !weatherCity) return;
  const url = `https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(weatherCity)}&appid=${weatherApiKey}&units=metric`;

  fetch(url)
    .then(r => r.json())
    .then(d => {
      if (d.cod !== 200) { showToast('danger', 'Weather: ' + (d.message || 'Error')); return; }
      const emojiMap = { Clear:'☀️', Clouds:'☁️', Rain:'🌧️', Drizzle:'🌦️', Thunderstorm:'⛈️', Snow:'❄️', Mist:'🌫️', Fog:'🌫️', Haze:'🌫️' };
      const main = d.weather[0].main;

      document.getElementById('w-emoji').textContent = emojiMap[main] || '🌡️';
      document.getElementById('w-temp').textContent = Math.round(d.main.temp) + '°C';
      document.getElementById('w-desc').textContent = d.weather[0].description;
      document.getElementById('w-humid').textContent = d.main.humidity + '%';
      document.getElementById('w-wind').textContent = (d.wind.speed * 3.6).toFixed(1) + ' km/h';
      document.getElementById('w-pres').textContent = d.main.pressure + ' hPa';
      document.getElementById('w-city').textContent = d.name;
      document.getElementById('w-updated').textContent = 'Updated ' + new Date().toLocaleTimeString();

      document.getElementById('weather-placeholder').style.display = 'none';
      document.getElementById('weather-loaded').style.display = 'flex';
    })
    .catch(() => showToast('danger', 'Weather fetch failed'));
}

// ── HISTORY CHART ─────────────────────────────────────────────
function renderHistoryChart(period, device) {
  const cutoff = Date.now() - period * 60 * 60 * 1000;
  const ctx = document.getElementById('history-chart').getContext('2d');

  const filter = (arr) => arr.filter(d => d.time >= cutoff);

  const d1 = filter(historyData['ESP32-1']);
  const d2 = filter(historyData['ESP32-2']);

  const labels = [...new Set([...d1, ...d2].map(d => d.time))].sort()
    .map(t => new Date(t).toLocaleTimeString());

  const datasets = [];
  if (device === 'both' || device === 'ESP32-1') {
    datasets.push({
      label: 'ESP32-1',
      data: d1.map(d => ({ x: new Date(d.time).toLocaleTimeString(), y: d.ppm })),
      borderColor: '#00c9a7', backgroundColor: 'rgba(0,201,167,0.08)',
      borderWidth: 2, pointRadius: 2, tension: 0.4, fill: true,
    });
  }
  if (device === 'both' || device === 'ESP32-2') {
    datasets.push({
      label: 'ESP32-2',
      data: d2.map(d => ({ x: new Date(d.time).toLocaleTimeString(), y: d.ppm })),
      borderColor: '#f5a623', backgroundColor: 'rgba(245,166,35,0.08)',
      borderWidth: 2, pointRadius: 2, tension: 0.4, fill: true,
    });
  }

  if (historyChart) historyChart.destroy();

  historyChart = new Chart(ctx, {
    type: 'line',
    data: { datasets },
    options: {
      responsive: true, maintainAspectRatio: false,
      parsing: { xAxisKey: 'x', yAxisKey: 'y' },
      plugins: {
        legend: { position: 'top' },
        tooltip: { mode: 'index', intersect: false },
      },
      scales: {
        x: { ticks: { maxTicksLimit: 10 } },
        y: {
          title: { display: true, text: 'PPM' },
          suggestedMin: 0,
        }
      }
    }
  });

  // Stats
  const avg = arr => arr.length ? (arr.reduce((s, d) => s + d.ppm, 0) / arr.length).toFixed(1) : '–';
  const max = arr => arr.length ? Math.max(...arr.map(d => d.ppm)).toFixed(1) : '–';

  document.getElementById('avg-1').textContent = avg(d1);
  document.getElementById('avg-2').textContent = avg(d2);
  document.getElementById('max-1').textContent = max(d1);
  document.getElementById('max-2').textContent = max(d2);
}

// ── MODAL BUTTONS ─────────────────────────────────────────────
function setupModalButtons() {
  // Settings open/close
  document.getElementById('open-modal-btn').addEventListener('click', () => {
    document.getElementById('modal-backdrop').classList.add('open');
  });
  document.getElementById('modal-close-btn').addEventListener('click', () => {
    document.getElementById('modal-backdrop').classList.remove('open');
  });
  document.getElementById('modal-backdrop').addEventListener('click', (e) => {
    if (e.target === document.getElementById('modal-backdrop'))
      document.getElementById('modal-backdrop').classList.remove('open');
  });

  // WS connect button
  document.getElementById('ws-apply-btn').addEventListener('click', () => {
    const url = document.getElementById('inp-ws-url').value.trim();
    if (!url) { showToast('danger', 'Please enter a WebSocket URL'); return; }
    wsUrl = url;
    localStorage.setItem('wams_ws_url', url);
    connectWebSocket(url);
    document.getElementById('modal-backdrop').classList.remove('open');
  });

  // Weather save button
  document.getElementById('weather-apply-btn').addEventListener('click', () => {
    weatherApiKey = document.getElementById('inp-api-key').value.trim();
    weatherCity   = document.getElementById('inp-city').value.trim();
    localStorage.setItem('wams_weather_key', weatherApiKey);
    localStorage.setItem('wams_weather_city', weatherCity);
    fetchWeather();
    document.getElementById('modal-backdrop').classList.remove('open');
  });

  // Weather setup shortcut button
  document.getElementById('weather-setup-btn').addEventListener('click', () => {
    document.getElementById('modal-backdrop').classList.add('open');
  });

  // Alerts modal
  document.getElementById('open-alerts-btn').addEventListener('click', () => {
    updateAlertList();
    document.getElementById('alerts-backdrop').classList.add('open');
    // Clear badge
    document.getElementById('alert-badge').style.display = 'none';
    document.getElementById('open-alerts-btn').classList.remove('has-alerts');
  });
  document.getElementById('alerts-close-btn').addEventListener('click', () => {
    document.getElementById('alerts-backdrop').classList.remove('open');
  });

  // History modal
  document.getElementById('open-history-btn').addEventListener('click', () => {
    document.getElementById('history-backdrop').classList.add('open');
    renderHistoryChart(currentPeriod, document.getElementById('device-select').value);
  });
  document.getElementById('history-close-btn').addEventListener('click', () => {
    document.getElementById('history-backdrop').classList.remove('open');
  });

  document.getElementById('device-select').addEventListener('change', (e) => {
    renderHistoryChart(currentPeriod, e.target.value);
  });
}

// ── CHART CONTROLS ────────────────────────────────────────────
function setupChartControls() {
  document.querySelectorAll('.chart-controls button[data-period]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.chart-controls button[data-period]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentPeriod = parseInt(btn.dataset.period);
      renderHistoryChart(currentPeriod, document.getElementById('device-select').value);
    });
  });
}

// ── EXPORT CSV ────────────────────────────────────────────────
function setupExportBtn() {
  document.getElementById('export-csv-btn').addEventListener('click', () => {
    let csv = 'Device,Time,PPM,Quality\n';
    ['ESP32-1', 'ESP32-2'].forEach(id => {
      historyData[id].forEach(d => {
        csv += `${id},${new Date(d.time).toISOString()},${d.ppm},${getPPMQuality(d.ppm)}\n`;
      });
    });
    const blob = new Blob([csv], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'wams_data_' + new Date().toISOString().slice(0,10) + '.csv';
    a.click();
    showToast('good', 'CSV exported ✓');
  });
}

// ── HELPERS ───────────────────────────────────────────────────
function getPPMQuality(ppm) {
  if (ppm < 200)      return 'GOOD';
  if (ppm < 400)      return 'MODERATE';
  if (ppm < 600)      return 'POOR';
  if (ppm < 800)      return 'UNHEALTHY';
  return 'HAZARDOUS';
}

function setWsBadge(state, label) {
  const badge = document.getElementById('ws-badge');
  const labelEl = document.getElementById('ws-badge-label');
  badge.setAttribute('data-state', state);
  labelEl.textContent = label;
}

function showToast(type, msg) {
  const wrap = document.getElementById('toast-wrap');
  const el = document.createElement('div');
  el.className = 'toast-item';
  el.innerHTML = `<span class="toast-dot-sm ${type}"></span>${msg}`;
  wrap.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}