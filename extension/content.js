(() => {
  const HOST_ID = "google-home-widgets-host";
  const DEFAULT_STOCKS = ["600519", "000001", "300750"];
  const DEFAULT_LINKS = [
    { id: "codex", name: "Codex", url: "https://chatgpt.com/codex" }
  ];

  let state = {
    stocks: DEFAULT_STOCKS.slice(),
    links: DEFAULT_LINKS.slice(),
    positions: {}
  };
  let market = { quotes: {}, minutes: {} };
  let refreshTimer = 0;
  let host = null;
  let shadow = null;

  function isDarkPage() {
    const bg = getComputedStyle(document.body).backgroundColor;
    const m = bg.match(/\d+/g);
    if (!m) return false;
    const [r, g, b] = m.map(Number);
    return (r * 299 + g * 587 + b * 114) / 1000 < 140;
  }

  function isGoogleHome() {
    const path = location.pathname;
    if (path !== "/" && path !== "/webhp") return false;
    return Boolean(document.querySelector("textarea[name='q'], input[name='q']"));
  }

  function loadState() {
    return new Promise((resolve) => {
      chrome.storage.local.get(["widgetState"], (res) => {
        const saved = res.widgetState;
        if (saved && Array.isArray(saved.stocks) && saved.stocks.length) {
          state.stocks = saved.stocks.filter((c) => /^\d{6}$/.test(c));
        }
        if (saved && Array.isArray(saved.links)) state.links = saved.links;
        if (saved && saved.positions && typeof saved.positions === "object") {
          state.positions = saved.positions;
        }
        resolve();
      });
    });
  }

  function saveState() {
    chrome.storage.local.set({ widgetState: state });
  }

  function requestMarket() {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: "getMarketData", codes: state.stocks }, (res) => {
        if (chrome.runtime.lastError || !res || !res.ok) {
          resolve(false);
          return;
        }
        market = res.data;
        resolve(true);
      });
    });
  }

  function fmtPct(pct) {
    if (!Number.isFinite(pct)) return "--";
    const text = pct.toFixed(2) + "%";
    return pct > 0 ? "+" + text : text;
  }

  function fmtPrice(price) {
    const n = Number(price);
    if (!Number.isFinite(n)) return "--";
    return n >= 100 ? n.toFixed(2) : n.toFixed(2);
  }

  function sparkSvg(prices, down, index) {
    const width = 160;
    const height = 36;
    if (!prices || prices.length < 2) {
      return `<svg class="spark" viewBox="0 0 ${width} ${height}" aria-hidden="true"></svg>`;
    }
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    const span = Math.max(max - min, 0.01);
    const x = (i) => 1 + (i * (width - 2)) / (prices.length - 1);
    const y = (v) => 2 + ((max - v) / span) * (height - 4);
    const line = prices.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
    const area = `${line} L${x(prices.length - 1).toFixed(1)},${height} L${x(0).toFixed(1)},${height} Z`;
    const color = down ? "#5eae72" : "#d4655c";
    const gid = "spark-fill-" + index;
    return `<svg class="spark" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${color}" stop-opacity="0.28"/>
          <stop offset="100%" stop-color="${color}" stop-opacity="0.02"/>
        </linearGradient>
      </defs>
      <path d="${area}" fill="url(#${gid})"></path>
      <path d="${line}" fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"></path>
    </svg>`;
  }

  function googleAnchorBottom() {
    const input = document.querySelector("textarea[name='q'], input[name='q']");
    const form = input && (input.closest("form") || input);
    const formBottom = form ? form.getBoundingClientRect().bottom : 280;
    let bottom = formBottom;
    for (const el of document.querySelectorAll("a, button")) {
      const rect = el.getBoundingClientRect();
      if (rect.height > 0 && rect.height < 64 && rect.width > 36 && rect.top >= formBottom - 8 && rect.top < formBottom + 130) {
        bottom = Math.max(bottom, rect.bottom);
      }
    }
    return { formBottom, bottom };
  }

  function placeTop(estimatedHeight) {
    const anchor = googleAnchorBottom();
    const preferred = anchor.bottom + 16;
    const maxTop = Math.max(anchor.formBottom + 12, window.innerHeight - estimatedHeight - 10);
    return Math.min(preferred, maxTop);
  }

  function positionStyle(key, fallback) {
    const pos = state.positions[key];
    if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
      return `left:${pos.x}%;top:${pos.y}%;`;
    }
    return fallback;
  }

  function defaultStockStyle() {
    const top = placeTop(188);
    const width = Math.min(460, window.innerWidth * 0.44);
    const left = Math.max(24, (window.innerWidth - width) / 2 - 36);
    return `left:${left}px;top:${top}px;`;
  }

  function defaultLinkStyle(index) {
    const top = placeTop(188) + 8;
    const width = Math.min(460, window.innerWidth * 0.44);
    const left = Math.max(24, (window.innerWidth - width) / 2 - 36) + width + 28 + index * 72;
    return `left:${left}px;top:${top}px;`;
  }

  function defaultAddStyle() {
    const top = placeTop(188) + 8;
    const width = Math.min(460, window.innerWidth * 0.44);
    const left = Math.max(24, (window.innerWidth - width) / 2 - 36) + width + 28 + state.links.length * 72;
    return `left:${left}px;top:${top}px;`;
  }

  function render() {
    if (!shadow) return;
    const rows = state.stocks.map((code, index) => {
      const q = market.quotes[code] || {};
      const pct = Number(q.pct);
      const down = Number.isFinite(pct) ? pct < 0 : true;
      const tone = Number.isFinite(pct) ? (pct < 0 ? "down" : pct > 0 ? "up" : "") : "";
      const name = q.name || code;
      return `<li class="stock-row" data-code="${code}">
        <div class="stock-id">
          <div class="stock-name">${escapeHtml(name)}</div>
          <div class="stock-code">${code}</div>
        </div>
        ${sparkSvg(market.minutes[code] || [], down, index)}
        <div class="stock-quote">
          <div class="stock-pct ${tone}">${fmtPct(pct)}</div>
          <div class="stock-price">${fmtPrice(q.price)}</div>
        </div>
        <button type="button" class="row-remove" data-remove-stock="${code}" aria-label="移除 ${escapeHtml(name)}">×</button>
      </li>`;
    }).join("");

    const links = state.links.map((link, index) => {
      const key = "link-" + link.id;
      return `<button type="button" class="drag-item shortcut" data-drag="${key}" data-url="${escapeAttr(link.url)}" style="${positionStyle(key, defaultLinkStyle(index))}" aria-label="${escapeAttr(link.name)}，打开 ${escapeAttr(link.url)}">
        <span class="shortcut-icon">${escapeHtml(link.name.slice(0, 1))}</span>
        <span class="shortcut-name">${escapeHtml(link.name)}</span>
        <span class="shortcut-remove" data-remove-link="${escapeAttr(link.id)}" aria-label="移除 ${escapeAttr(link.name)}">×</span>
      </button>`;
    }).join("");

    const darkPage = isDarkPage();
    shadow.innerHTML = `<style>${CSS}
      .shortcut-name { color: ${darkPage ? "#f7fbff" : "#3c4043"}; text-shadow: ${darkPage ? "0 1px 2px rgba(0,0,0,.55)" : "none"}; }
    </style>
      <div class="layer" id="layer">
        <section class="drag-item stock-widget" data-drag="stock" style="${positionStyle("stock", defaultStockStyle())}" aria-label="A股">
          <ul class="stock-list">${rows || `<li class="empty">还没有股票，点右上角添加</li>`}</ul>
          <button type="button" class="card-edit" id="edit-stocks" aria-label="编辑股票">编辑</button>
        </section>
        ${links}
        <button type="button" class="shortcut add-shortcut" id="add-link" style="${positionStyle("add", defaultAddStyle())}" aria-label="添加自定义链接">
          <span class="shortcut-icon add-icon">+</span>
          <span class="shortcut-name">添加</span>
        </button>
        <form class="panel" id="stock-panel" hidden>
          <div class="panel-title">添加股票</div>
          <label>股票代码<input id="stock-code" maxlength="6" placeholder="600519" autocomplete="off"></label>
          <p class="form-error" id="stock-error" hidden></p>
          <div class="panel-actions">
            <button type="button" id="stock-cancel">取消</button>
            <button type="button" id="stock-save">添加</button>
          </div>
        </form>
        <form class="panel" id="link-panel" hidden>
          <div class="panel-title">添加链接</div>
          <label>名称<input id="link-name" maxlength="12" placeholder="Codex" autocomplete="off"></label>
          <label>链接<input id="link-url" maxlength="200" placeholder="https://chatgpt.com/codex" autocomplete="off"></label>
          <p class="form-error" id="link-error" hidden></p>
          <div class="panel-actions">
            <button type="button" id="link-cancel">取消</button>
            <button type="button" id="link-save">添加</button>
          </div>
        </form>
      </div>`;

    bindUi();
    keepClearOfFooter();
  }

  function footerTop() {
    const link = [...document.querySelectorAll("a")].find((a) => /关于 Google|About/.test((a.innerText || "").trim()));
    return link ? link.getBoundingClientRect().top : window.innerHeight - 36;
  }

  function keepClearOfFooter() {
    if (state.positions.stock) return;
    const card = shadow.querySelector(".stock-widget");
    if (!card) return;
    const rect = card.getBoundingClientRect();
    const limit = footerTop() - 8;
    if (rect.bottom <= limit) return;
    const formBottom = googleAnchorBottom().formBottom;
    const top = Math.max(formBottom + 10, limit - rect.height);
    card.style.top = top + "px";
    shadow.querySelectorAll(".shortcut").forEach((icon) => {
      if (state.positions[icon.getAttribute("data-drag")] || icon.id === "add-link" && state.positions.add) return;
      icon.style.top = top + 8 + "px";
    });
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[ch]));
  }

  function escapeAttr(value) {
    return escapeHtml(value);
  }

  function bindUi() {
    const layer = shadow.getElementById("layer");
    let drag = null;
    let moved = false;

    shadow.querySelectorAll(".drag-item").forEach((item) => {
      item.addEventListener("pointerdown", (event) => {
        if (event.button !== 0) return;
        if (event.target.closest("button.row-remove, .shortcut-remove, .card-edit, input")) return;
        const rect = item.getBoundingClientRect();
        drag = {
          item,
          dx: event.clientX - rect.left,
          dy: event.clientY - rect.top,
          startX: event.clientX,
          startY: event.clientY
        };
        moved = false;
        item.dataset.dragged = "0";
        item.classList.add("dragging");
        item.setPointerCapture(event.pointerId);
      });
      item.addEventListener("pointermove", (event) => {
        if (!drag || drag.item !== item) return;
        if (Math.abs(event.clientX - drag.startX) + Math.abs(event.clientY - drag.startY) > 4) {
          moved = true;
          item.dataset.dragged = "1";
        }
        if (!moved) return;
        const parent = layer.getBoundingClientRect();
        let x = event.clientX - parent.left - drag.dx;
        let y = event.clientY - parent.top - drag.dy;
        x = Math.max(0, Math.min(x, parent.width - item.offsetWidth));
        y = Math.max(0, Math.min(y, parent.height - item.offsetHeight));
        item.style.left = x + "px";
        item.style.top = y + "px";
      });
      item.addEventListener("pointerup", () => {
        if (!drag || drag.item !== item) return;
        item.classList.remove("dragging");
        if (moved) {
          const parent = layer.getBoundingClientRect();
          const rect = item.getBoundingClientRect();
          const key = item.getAttribute("data-drag");
          state.positions[key] = {
            x: ((rect.left - parent.left) / parent.width) * 100,
            y: ((rect.top - parent.top) / parent.height) * 100
          };
          saveState();
        }
        drag = null;
      });
    });

    shadow.querySelectorAll(".shortcut[data-url]").forEach((btn) => {
      btn.addEventListener("click", (event) => {
        if (event.target.closest(".shortcut-remove")) return;
        if (btn.dataset.dragged === "1") {
          btn.dataset.dragged = "0";
          return;
        }
        window.open(btn.getAttribute("data-url"), "_blank", "noopener");
      });
    });

    shadow.querySelectorAll("[data-remove-stock]").forEach((btn) => {
      btn.addEventListener("click", (event) => {
        event.stopPropagation();
        const code = btn.getAttribute("data-remove-stock");
        state.stocks = state.stocks.filter((c) => c !== code);
        saveState();
        refresh();
      });
    });

    shadow.querySelectorAll("[data-remove-link]").forEach((btn) => {
      btn.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const id = btn.getAttribute("data-remove-link");
        state.links = state.links.filter((link) => link.id !== id);
        saveState();
        render();
      });
    });

    const stockPanel = shadow.getElementById("stock-panel");
    const linkPanel = shadow.getElementById("link-panel");
    shadow.getElementById("edit-stocks").addEventListener("click", (event) => {
      event.stopPropagation();
      stockPanel.hidden = false;
      shadow.getElementById("stock-code").focus();
    });
    shadow.getElementById("stock-cancel").addEventListener("click", () => {
      stockPanel.hidden = true;
    });
    shadow.getElementById("stock-save").addEventListener("click", async () => {
      const input = shadow.getElementById("stock-code");
      const error = shadow.getElementById("stock-error");
      const code = input.value.trim();
      if (!/^\d{6}$/.test(code)) {
        error.hidden = false;
        error.textContent = "请输入 6 位股票代码。";
        return;
      }
      if (state.stocks.includes(code)) {
        error.hidden = false;
        error.textContent = "这只股票已经在列表里。";
        return;
      }
      state.stocks.push(code);
      saveState();
      stockPanel.hidden = true;
      input.value = "";
      await refresh();
    });

    shadow.getElementById("add-link").addEventListener("click", () => {
      linkPanel.hidden = false;
      shadow.getElementById("link-name").focus();
    });
    shadow.getElementById("link-cancel").addEventListener("click", () => {
      linkPanel.hidden = true;
    });
    shadow.getElementById("link-save").addEventListener("click", () => {
      const name = shadow.getElementById("link-name").value.trim();
      const url = shadow.getElementById("link-url").value.trim();
      const error = shadow.getElementById("link-error");
      if (!name || !url) {
        error.hidden = false;
        error.textContent = "请填写名称和链接。";
        return;
      }
      if (!/^https?:\/\//i.test(url)) {
        error.hidden = false;
        error.textContent = "链接需要以 http:// 或 https:// 开头。";
        return;
      }
      state.links.push({ id: "link-" + Date.now(), name, url });
      saveState();
      linkPanel.hidden = true;
      render();
    });
  }

  async function refresh() {
    await requestMarket();
    render();
  }

  function mount() {
    if (!isGoogleHome()) {
      unmount();
      return;
    }
    if (document.getElementById(HOST_ID)) return;
    host = document.createElement("div");
    host.id = HOST_ID;
    host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483646;pointer-events:none;";
    shadow = host.attachShadow({ mode: "open" });
    document.documentElement.appendChild(host);
    render();
    refresh();
    clearInterval(refreshTimer);
    refreshTimer = setInterval(refresh, 15000);
  }

  function unmount() {
    clearInterval(refreshTimer);
    const existing = document.getElementById(HOST_ID);
    if (existing) existing.remove();
    host = null;
    shadow = null;
  }

  const CSS = `
    .layer { position:absolute; inset:0; pointer-events:none; font-family:"PingFang SC","Hiragino Sans GB","Noto Sans SC",sans-serif; }
    .drag-item, .shortcut, .panel, .card-edit, .row-remove { pointer-events:auto; }
    .drag-item { position:absolute; touch-action:none; cursor:grab; }
    .drag-item.dragging { cursor:grabbing; z-index:3; }
    .stock-widget {
      width:min(460px, 44vw);
      background:#fff;
      border-radius:22px;
      box-shadow:0 10px 24px rgba(28,40,52,.14);
      padding:16px 20px 14px;
      box-sizing:border-box;
    }
    .stock-list { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:14px; }
    .stock-row {
      display:grid;
      grid-template-columns:84px minmax(0,1fr) 68px 16px;
      align-items:center;
      column-gap:12px;
    }
    .stock-name { font-size:15px; font-weight:400; line-height:1.25; color:#2c333a; white-space:nowrap; }
    .stock-code { margin-top:4px; font-size:12px; line-height:1.2; color:#9aa3ad; }
    .spark { display:block; width:100%; height:36px; }
    .stock-quote { text-align:right; }
    .stock-pct { font-size:16px; font-weight:400; line-height:1.2; font-variant-numeric:tabular-nums; color:#2c333a; }
    .stock-price { margin-top:4px; font-size:12px; font-weight:400; line-height:1.2; color:#9aa3ad; font-variant-numeric:tabular-nums; }
    .down { color:#5eae72; }
    .up { color:#d4655c; }
    .row-remove, .shortcut-remove {
      border:0; background:transparent; color:#9aa3ad; cursor:pointer; padding:0; font-size:14px; line-height:1;
      opacity:0;
    }
    .stock-widget:hover .row-remove, .shortcut:hover .shortcut-remove { opacity:1; }
    .card-edit {
      position:absolute; right:12px; top:8px; border:0; background:transparent;
      color:#9aa3ad; font-size:12px; cursor:pointer; opacity:0;
    }
    .stock-widget:hover .card-edit { opacity:1; }
    .empty { color:#9aa3ad; font-size:13px; padding:8px 0; }
    .shortcut {
      position:absolute; width:56px; border:0; padding:0; background:transparent;
      display:flex; flex-direction:column; align-items:center; gap:4px; cursor:grab;
    }
    .shortcut-icon {
      width:48px; height:48px; border-radius:12px; background:#111827; color:#fff;
      display:flex; align-items:center; justify-content:center; font-size:18px;
      box-shadow:0 6px 14px rgba(0,0,0,.18);
    }
    .add-icon { background:#fff; color:#1f2933; font-size:26px; }
    .shortcut-name { font-size:11px; color:#f7fbff; text-shadow:0 1px 2px rgba(0,0,0,.55); }
    .shortcut-remove { position:absolute; top:-4px; right:0; }
    .panel {
      position:absolute; left:50%; top:38%; transform:translateX(-50%);
      width:240px; background:#fff; color:#1f2933; border-radius:14px; padding:14px;
      box-shadow:0 10px 24px rgba(0,0,0,.2); display:flex; flex-direction:column; gap:8px;
    }
    .panel[hidden], .form-error[hidden] { display:none; }
    .panel-title { font-size:14px; }
    .panel label { display:flex; flex-direction:column; gap:4px; font-size:12px; }
    .panel input { height:32px; border:1px solid #d5dde6; border-radius:8px; padding:0 8px; font:inherit; }
    .panel-actions { display:flex; justify-content:flex-end; gap:8px; }
    .panel-actions button { height:30px; border:0; border-radius:8px; padding:0 12px; font:inherit; cursor:pointer; }
    .panel-actions button:last-child { background:#1f2933; color:#fff; }
    .form-error { margin:0; font-size:12px; color:#b42318; }
  `;

  loadState().then(() => {
    mount();
    const observer = new MutationObserver(() => {
      if (isGoogleHome() && !document.getElementById(HOST_ID)) mount();
      if (!isGoogleHome()) unmount();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    window.addEventListener("popstate", mount);
  });
})();
