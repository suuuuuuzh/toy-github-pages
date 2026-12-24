// ---- 大类抵票：不对应某一笔、直接抵一整个大类的票（如一堆餐票抵「工作人员餐饮」）----
// 归属存在 category-dipiao.json：{ 报销单slug: { 大类: { "票的路径": 票面金额或 null } } }，所有设备共用。
// 金额为 null 时用发票库里认出来的票面金额。
// 刚改的内容先记在本浏览器（CATDP_KEY），提交进仓库、线上更新后自动清掉。
// 依赖 app.js / upload.js 的全局函数，都在运行时才调用。
const CATDP_SHEETS = ["shoot", "hz08"]; // 哪些报销单开这个功能
const CATDP_FILE = "category-dipiao.json";
const CATDP_KEY = "expense-catdipiao:" + (typeof reportInfo !== "undefined" ? reportInfo.reportTitle : "default");
let catdpServer = {}; // 仓库里这张表的 { 大类: { 路径: 金额 } }
let catdpTimer = null;
let catdpMsg = "";

function catdpOn() {
  return typeof currentSheetSlug === "function" && CATDP_SHEETS.includes(currentSheetSlug());
}
function catdpOps() {
  try {
    return JSON.parse(localStorage.getItem(CATDP_KEY) || "[]");
  } catch (e) {
    return [];
  }
}
function saveCatdpOps(ops) {
  localStorage.setItem(CATDP_KEY, JSON.stringify(ops));
}
function catdpApply(map, ops) {
  const out = JSON.parse(JSON.stringify(map || {}));
  ops.forEach((o) => {
    out[o.cat] = out[o.cat] || {};
    if (o.del) delete out[o.cat][o.file];
    else out[o.cat][o.file] = o.amount == null ? null : o.amount;
    if (!Object.keys(out[o.cat]).length) delete out[o.cat];
  });
  return out;
}
function catdpMap() {
  return catdpOn() ? catdpApply(catdpServer, catdpOps()) : {};
}
// 某个大类的抵票：[{file, amount, meta}]
function categoryDipiao(cat) {
  const m = catdpMap()[cat] || {};
  return Object.keys(m).map((file) => {
    const meta = invoiceMeta(file);
    return { file: file, meta: meta, amount: m[file] != null ? m[file] : meta && meta.amount != null ? Number(meta.amount) : null };
  });
}
function changeCatdp(cat, file, change) {
  const ops = catdpOps().filter((o) => !(o.cat === cat && o.file === file));
  ops.push(Object.assign({ cat: cat, file: file }, change));
  saveCatdpOps(ops);
  scheduleCatdpFlush(2500);
}
// 上传时撞名改了路径，跟着改
function renameCatdpPath(oldPath, newPath) {
  const ops = catdpOps();
  ops.forEach((o) => {
    if (o.file === oldPath) o.file = newPath;
  });
  saveCatdpOps(ops);
}

// ---- 存进仓库 ----
function scheduleCatdpFlush(ms) {
  clearTimeout(catdpTimer);
  catdpTimer = setTimeout(flushCatdp, ms);
}
async function flushCatdp() {
  if (!catdpOn()) return;
  // 文件本身还没传上去的先等等，免得仓库里记着不存在的票
  const waiting = new Set();
  uploadJobs.concat(failedJobs).forEach((j) => j.files.forEach((f) => waiting.add(sheetLibDir() + "/" + f.name)));
  const ready = catdpOps().filter((o) => !o.saved && !waiting.has(o.file));
  if (!ready.length) return refreshCatdp();
  if (!(localStorage.getItem(GH_TOKEN_KEY) || "").trim()) {
    catdpMsg = "有改动只存在这个浏览器里（没有 GitHub 令牌）";
    return refreshCatdp();
  }
  const slug = currentSheetSlug();
  const path = GH_DIR.replace(/\/invoices\/extra$/, "") + "/" + CATDP_FILE;
  catdpMsg = "正在保存…";
  refreshCatdp();
  try {
    await withGhLock(async () => {
      for (let attempt = 1; ; attempt++) {
        let all = {};
        let sha;
        try {
          const cur = await ghApi("/contents/" + path + "?ref=main&t=" + Date.now());
          sha = cur.sha;
          const bin = atob(String(cur.content || "").replace(/\s/g, ""));
          all = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))) || "{}");
        } catch (e) {
          if (e.status !== 404) throw e;
        }
        all[slug] = catdpApply(all[slug], ready);
        const body = { message: "大类抵票 " + slug + "：改动 " + ready.length + " 张", content: b64utf8(JSON.stringify(all, null, 1) + "\n"), branch: "main" };
        if (sha) body.sha = sha;
        try {
          await ghApi("/contents/" + path, { method: "PUT", body: JSON.stringify(body) });
          catdpServer = all[slug];
          return;
        } catch (e) {
          if ((e.status === 409 || e.status === 422) && attempt < 5) {
            await new Promise((r) => setTimeout(r, 1200 * attempt));
            continue;
          }
          throw e;
        }
      }
    });
    // 保存期间又改过的不算已存
    const same = (a, b) => a.cat === b.cat && a.file === b.file && !!a.del === !!b.del && a.amount === b.amount;
    saveCatdpOps(catdpOps().map((o) => (ready.some((r) => same(r, o)) ? Object.assign(o, { saved: Date.now() }) : o)));
    catdpMsg = "已保存 ✓";
    if (catdpOps().some((o) => !o.saved)) scheduleCatdpFlush(1500);
  } catch (e) {
    catdpMsg = "没存进仓库：" + e.message + "。改动还在这个浏览器里，刷新页面会再试";
  }
  refreshCatdp();
}
async function loadCatdp() {
  if (!catdpOn()) return;
  try {
    const r = await fetch(CATDP_FILE + "?t=" + Date.now());
    if (r.ok) catdpServer = (await r.json())[currentSheetSlug()] || {};
    else if (r.status !== 404) throw new Error(String(r.status));
    // 已存进仓库的改动，线上部署一般 3 分钟内，过 15 分钟就以仓库为准
    saveCatdpOps(catdpOps().filter((o) => !o.saved || Date.now() - o.saved < 15 * 60 * 1000));
  } catch (e) {
    catdpMsg = "大类抵票没读出来（" + e.message + "），刷新再试";
  }
  renderEverything();
  if (catdpOps().some((o) => !o.saved)) scheduleCatdpFlush(500);
}

// ---- 统计 ----
function catdpRowFiles() {
  const s = new Set();
  expenseItems.forEach((it) => itemInvoices(it).forEach((f) => s.add(f)));
  return s;
}
// 每个大类：支出、单笔上的发票/抵票、大类抵票、张数
function categoryTicketStats() {
  const onRows = catdpRowFiles();
  const cats = [];
  const add = (c) => cats.includes(c) || cats.push(c);
  (typeof categoryOptions !== "undefined" ? categoryOptions : []).forEach((c) => {
    if (expenseItems.some((i) => i.category === c)) add(c);
  });
  expenseItems.forEach((i) => add(i.category));
  Object.keys(catdpMap()).forEach(add);
  return cats.map((cat) => {
    const s = { cat: cat, n: 0, spent: 0, invoice: 0, rowDipiao: 0, catDipiao: 0, unknown: 0, files: new Set(), dup: 0 };
    expenseItems
      .filter((i) => i.category === cat)
      .forEach((it) => {
        s.n++;
        s.spent += Number(it.amount || 0);
        const k = classifyFiles(it);
        k.invoice.concat(k.dipiao).forEach((f) => s.files.add(f));
        let amt = it.invoiceAmount === "" || it.invoiceAmount == null ? 0 : Number(it.invoiceAmount);
        if (invoiceAmountMissing(it)) {
          const g = guessInvoiceAmount(it);
          if (g == null) s.unknown++;
          amt = g || 0;
        }
        if (hasDipiao(it)) s.rowDipiao += amt;
        else s.invoice += amt;
      });
    categoryDipiao(cat).forEach((d) => {
      if (onRows.has(d.file)) return void s.dup++; // 已经挂在某一笔上的，不重复算
      s.files.add(d.file);
      if (d.amount == null) s.unknown++;
      else s.catDipiao += d.amount;
    });
    s.tickets = Math.round((s.invoice + s.rowDipiao + s.catDipiao) * 100) / 100;
    s.gap = Math.round((s.spent - s.tickets) * 100) / 100; // 正数 = 还差
    return s;
  });
}
function catdpGapHtml(gap) {
  if (gap > 0.004) return `<b class="dp-short">还差 ¥${fmt(gap)}</b>`;
  return `<b class="dp-ok">${gap < -0.004 ? "够了，多 ¥" + fmt(-gap) : "正好"}</b>`;
}

// ---- 页面 ----
function catdpStripTr(cat) {
  return catdpOn() ? `<tr class="cat-dp-row"><td colspan="10"><div class="dp-strip" data-dp-cat="${esc(cat)}"></div></td></tr>` : "";
}
function catdpStripHtml(s, onRows) {
  const list = categoryDipiao(s.cat);
  const chips = list
    .map((d) => {
      const label = d.meta ? d.meta.merchant || "抵票" : d.file.split("/").pop();
      const dup = onRows.has(d.file);
      return `<span class="inv-chip chip-dipiao${dup ? " dp-dup" : ""}"><a href="${esc(invoiceHref(d.file))}" target="_blank" rel="noopener" title="${esc(label)}${d.meta ? "" : "（刚传的票约 3 分钟后能打开）"}">${esc(label)}</a>${dup ? '<span class="muted">单笔已挂，不重复算</span>' : `¥<input class="dp-amt${d.amount == null ? " invamt-missing" : ""}" data-file="${esc(d.file)}" value="${d.amount == null ? "" : d.amount}" placeholder="填票面" inputmode="decimal" aria-label="票面金额" />`}<button class="dp-del" data-file="${esc(d.file)}" title="从这个大类拿掉（文件还在库里）" aria-label="拿掉这张抵票">×</button></span>`;
    })
    .join("");
  const sum = s.catDipiao;
  return `<span class="dp-title">本类抵票${list.length ? `<span class="muted">${list.length} 张 ¥${fmt(sum)}</span>` : ""}</span>
    <button class="btn-outline dp-add">＋放抵票</button>
    <span class="dp-stat">支出 ¥${fmt(s.spent)} · 票 ¥${fmt(s.tickets)} · ${catdpGapHtml(s.gap)}</span>
    ${chips ? `<div class="dp-chips">${chips}</div>` : ""}`;
}
function catdpStatsHtml(stats) {
  const sum = (k) => stats.reduce((a, s) => a + s[k], 0);
  const spent = sum("spent");
  const tickets = sum("tickets");
  const shortage = stats.reduce((a, s) => a + Math.max(s.gap, 0), 0);
  const files = new Set();
  stats.forEach((s) => s.files.forEach((f) => files.add(f)));
  const unknown = sum("unknown");
  const cell = (n) => `<td class="amount-cell">${n ? fmt(n) : '<span class="muted">-</span>'}</td>`;
  return `<h2>票和支出统计</h2>
    <p class="dp-total">一共 <b>${files.size}</b> 张票，票面 <b>¥${fmt(tickets)}</b>；一共支出 <b>¥${fmt(spent)}</b>。
      ${shortage > 0.004 ? `票不够的大类加起来还差 <b class="dp-short">¥${fmt(shortage)}</b>。` : '<b class="dp-ok">每个大类的票都够了。</b>'}</p>
    ${unknown ? `<p class="dp-short dp-note">有 ${unknown} 处票没填票面金额，还没算进来。</p>` : ""}
    <div class="table-scroll"><table id="dp-stats-table">
      <thead><tr><th>大类</th><th>支出</th><th>发票</th><th>单笔抵票</th><th>大类抵票</th><th>票合计</th><th>张数</th><th>还差 / 多出</th></tr></thead>
      <tbody>${stats
        .map((s) => `<tr><td>${esc(s.cat)}</td><td class="amount-cell">${fmt(s.spent)}</td>${cell(s.invoice)}${cell(s.rowDipiao)}${cell(s.catDipiao)}<td class="amount-cell">${fmt(s.tickets)}</td><td class="amount-cell">${s.files.size}</td><td class="amount-cell">${catdpGapHtml(s.gap)}</td></tr>`)
        .join("")}</tbody>
      <tfoot><tr><td>合计</td><td class="amount-cell">${fmt(spent)}</td><td class="amount-cell">${fmt(sum("invoice"))}</td><td class="amount-cell">${fmt(sum("rowDipiao"))}</td><td class="amount-cell">${fmt(sum("catDipiao"))}</td><td class="amount-cell">${fmt(tickets)}</td><td class="amount-cell">${files.size}</td><td class="amount-cell">${shortage > 0.004 ? `<span class="dp-short">还差 ¥${fmt(shortage)}</span>` : "-"}</td></tr></tfoot>
    </table></div>
    <p class="muted dp-note">付款截图不算票。一个大类多出来的票不会拿去补别的大类，所以合计里的「还差」只把不够的大类相加。${catdpMsg ? ` <span class="dp-msg">${esc(catdpMsg)}</span>` : ""}</p>`;
}
function refreshCatdp() {
  if (!catdpOn()) return;
  const stats = categoryTicketStats();
  const box = document.getElementById("cat-dipiao-stats");
  if (box) box.innerHTML = catdpStatsHtml(stats);
  const onRows = catdpRowFiles();
  document.querySelectorAll(".dp-strip").forEach((el) => {
    const s = stats.find((x) => x.cat === el.dataset.dpCat);
    if (!s || el.contains(document.activeElement) && document.activeElement.classList.contains("dp-amt")) return;
    el.innerHTML = catdpStripHtml(s, onRows);
  });
}
function setupCatdp() {
  if (!catdpOn()) return;
  const table = document.getElementById("expense-table");
  table.addEventListener("click", (e) => {
    const strip = e.target.closest(".dp-strip");
    if (!strip) return;
    const cat = strip.dataset.dpCat;
    if (e.target.closest(".dp-add")) return openCatdpPicker(cat);
    const del = e.target.closest(".dp-del");
    if (del) {
      changeCatdp(cat, del.dataset.file, { del: true });
      refreshCatdp();
      renderTpiaoTable();
    }
  });
  table.addEventListener("change", (e) => {
    if (!e.target.classList.contains("dp-amt")) return;
    const raw = e.target.value.replace(/[,，¥￥\s]/g, "");
    const v = parseFloat(raw);
    changeCatdp(e.target.closest(".dp-strip").dataset.dpCat, e.target.dataset.file, { amount: raw === "" || isNaN(v) ? null : Math.round(v * 100) / 100 });
    e.target.blur();
    refreshCatdp();
    renderTpiaoTable();
  });
  loadCatdp();
}

// 弹窗：上传，或从库里选没用过的票
function openCatdpPicker(cat) {
  const old = document.getElementById("inv-picker");
  if (old) old.remove();
  const overlay = document.createElement("div");
  overlay.id = "inv-picker";
  overlay.className = "picker-overlay";
  overlay.innerHTML = `
    <div class="picker-box">
      <div class="picker-head"><div>给大类 <b>${esc(cat)}</b> 放抵票 <span class="dp-now"></span></div><button class="picker-close" aria-label="关闭">×</button></div>
      <div class="picker-tools">
        <input class="picker-search" placeholder="搜商户 / 日期 / 金额…" />
        <label class="btn-outline upload-lbl">上传抵票<input type="file" class="dp-upload" accept=".pdf,.png,.jpg,.jpeg,.ofd,image/*" multiple hidden /></label>
      </div>
      <div class="picker-hint muted">可一次选多张。下面是库里还没用过的票。</div>
      <div class="picker-list"></div>
    </div>`;
  document.body.appendChild(overlay);
  const hint = overlay.querySelector(".picker-hint");
  const search = overlay.querySelector(".picker-search");
  const listBox = overlay.querySelector(".picker-list");
  const after = () => {
    refreshCatdp();
    renderTpiaoTable();
    renderInvoiceList();
    draw();
  };
  function draw() {
    const s = categoryTicketStats().find((x) => x.cat === cat);
    if (s) overlay.querySelector(".dp-now").innerHTML = catdpGapHtml(s.gap);
    const used = catdpRowFiles();
    const map = catdpMap();
    Object.keys(map).forEach((c) => Object.keys(map[c]).forEach((f) => used.add(f)));
    const q = search.value.trim().toLowerCase();
    const rows = invoiceList
      .filter((v) => !used.has(v.file) && !/截图/.test(v.kind || ""))
      .filter((v) => !q || [v.merchant, v.date, v.amount, v.kind].join(" ").toLowerCase().includes(q))
      .sort((a, b) => (/抵票|替票/.test(b.kind) ? 1 : 0) - (/抵票|替票/.test(a.kind) ? 1 : 0) || (a.date || "").localeCompare(b.date || ""));
    listBox.innerHTML = rows.length
      ? rows
          .map(
            (v) => `<div class="pick-row"><div class="pick-info"><b>${esc(v.merchant || "发票")}</b>${isUnassignedInvoice(v) ? ' <span class="pick-unassigned">未分配</span>' : ""}<br><span class="muted">${esc(v.date || "")} · ${esc(v.kind || "")} · ${v.amount != null ? "¥" + fmt(v.amount) : "金额见文件"}</span></div>
          <a class="btn" href="${esc(invoiceHref(v.file))}" target="_blank" rel="noopener">看</a><button class="btn dp-pick" data-file="${esc(v.file)}">放进来</button></div>`
          )
          .join("")
      : '<p class="muted">没有还没用过的票。</p>';
  }
  draw();
  search.addEventListener("input", draw);
  listBox.addEventListener("click", (e) => {
    const b = e.target.closest(".dp-pick");
    if (!b) return;
    changeCatdp(cat, b.dataset.file, { amount: null });
    queueSheetClaim([b.dataset.file]);
    after();
  });
  overlay.querySelector(".dp-upload").addEventListener("change", (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length) return;
    if (!askGhToken(false)) {
      hint.textContent = "没有 GitHub 令牌，传不了。";
      return;
    }
    const names = enqueueLibraryUpload(files, "dipiao", null);
    // 文件名里认得出金额就直接存下（线上清单要过几分钟才有这张票）
    const amountOf = (n) => (invoiceMeta(sheetLibDir() + "/" + n) || {}).amount ?? null;
    names.forEach((n) => changeCatdp(cat, sheetLibDir() + "/" + n, { amount: amountOf(n) }));
    const blank = names.filter((n) => amountOf(n) == null).length;
    hint.textContent = `已放进 ${names.length} 张，在后台上传。` + (blank ? `其中 ${blank} 张从文件名看不出金额，请在大类下面填票面。` : "");
    after();
  });
  overlay.querySelector(".picker-close").addEventListener("click", () => overlay.remove());
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) overlay.remove();
  });
}
