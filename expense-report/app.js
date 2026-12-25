// 根据 data.js 中的 reportInfo / categoryOptions / expenseItems / tpiaoList 渲染整个页面。
// 明细表由本文件动态生成，支持：筛选视图（全部 / 有发票 / 无发票 / 抵票）、
// 每笔可编辑备注（存在浏览器本地），以及把带备注的数据导出成新的 data.js。

const fmt = (n) =>
  Number(n || 0).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// 追加发票库（invoices-extra.js，按报销单分库）：只把本表的 + 未分配的并进本页发票列表，
// 别的报销单传的票不会出现在这里。一键下载的 zip 是预先打包好的，只含本单原有发票，数量单独记下。
let baseInvoiceCount = typeof invoiceList !== "undefined" ? invoiceList.length : 0;
if (typeof invoiceListExtra !== "undefined" && typeof invoiceList !== "undefined") {
  const mySheet = currentSheetSlug();
  // 有些未分配的票限定了范围（v.pool = 能看到它的报销单）：范围外的表看不到；
  // 反过来，这些表也不再显示没限定范围的旧票，除非这张表里已经挂着它。
  const hasPool = invoiceListExtra.some((v) => (v.pool || []).includes(mySheet));
  let attachedText = "";
  if (hasPool) {
    try {
      attachedText = JSON.stringify(typeof expenseItems !== "undefined" ? expenseItems : []);
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k.endsWith(":" + reportInfo.reportTitle)) attachedText += localStorage.getItem(k);
      }
    } catch (e) {}
  }
  invoiceListExtra.forEach((v) => {
    if (v.sheet && v.sheet !== mySheet) return;
    if (!v.sheet && v.pool && !v.pool.includes(mySheet)) return;
    if (!v.sheet && !v.pool && hasPool && !attachedText.includes(v.file)) return;
    if (!invoiceList.some((x) => x.file === v.file)) invoiceList.push(Object.assign({ sheet: null }, v));
  });
}
// 未分配的票（在哪张表挂上就归到哪张表）
function isUnassignedInvoice(v) {
  return !!v && "sheet" in v && !v.sheet;
}

const esc = (s) =>
  String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// ---- 备注本地存储：按报销单标题分开存，改了会记住，刷新不丢 ----
const REMARK_KEY = "expense-remarks:" + (typeof reportInfo !== "undefined" ? reportInfo.reportTitle : "default");

function loadRemarkOverrides() {
  try {
    return JSON.parse(localStorage.getItem(REMARK_KEY) || "{}");
  } catch (e) {
    return {};
  }
}
function saveRemarkOverride(id, text) {
  const map = loadRemarkOverrides();
  if (text) map[id] = text;
  else delete map[id];
  localStorage.setItem(REMARK_KEY, JSON.stringify(map));
}

// ---- 字段编辑（说明/类目/日期/金额）本地存储 ----
const EDIT_KEY = "expense-edits:" + (typeof reportInfo !== "undefined" ? reportInfo.reportTitle : "default");
function loadEdits() {
  try {
    return JSON.parse(localStorage.getItem(EDIT_KEY) || "{}");
  } catch (e) {
    return {};
  }
}
function setField(id, field, value) {
  const item = expenseItems.find((i) => i.id === id);
  if (item) item[field] = value;
  const map = loadEdits();
  map[id] = map[id] || {};
  map[id][field] = value;
  localStorage.setItem(EDIT_KEY, JSON.stringify(map));
}
// ---- 添加的行 / 合并操作：本地存储，可导出 ----
const ADDED_KEY = "expense-added:" + (typeof reportInfo !== "undefined" ? reportInfo.reportTitle : "default");
const MERGE_KEY = "expense-merges:" + (typeof reportInfo !== "undefined" ? reportInfo.reportTitle : "default");
function loadAdded() {
  try {
    return JSON.parse(localStorage.getItem(ADDED_KEY) || "[]");
  } catch (e) {
    return [];
  }
}
function saveAdded(a) {
  localStorage.setItem(ADDED_KEY, JSON.stringify(a));
}
function loadMerges() {
  try {
    return JSON.parse(localStorage.getItem(MERGE_KEY) || "[]");
  } catch (e) {
    return [];
  }
}
function saveMerges(m) {
  localStorage.setItem(MERGE_KEY, JSON.stringify(m));
}

// 删除的行（可恢复）
const DELETED_KEY = "expense-deleted:" + (typeof reportInfo !== "undefined" ? reportInfo.reportTitle : "default");
function loadDeleted() {
  try {
    return JSON.parse(localStorage.getItem(DELETED_KEY) || "[]");
  } catch (e) {
    return [];
  }
}
function deleteRow(id) {
  const arr = loadDeleted();
  if (!arr.includes(id)) arr.push(id);
  localStorage.setItem(DELETED_KEY, JSON.stringify(arr));
  rebuildItems();
}
function restoreDeleted() {
  localStorage.removeItem(DELETED_KEY);
  rebuildItems();
}

// 从原始 data.js + 本地（合并/添加/编辑/备注/删除）重算 expenseItems
let BASE_ITEMS = null;
function rebuildItems() {
  if (!BASE_ITEMS) BASE_ITEMS = JSON.parse(JSON.stringify(expenseItems));
  const merges = loadMerges();
  const mergedIds = new Set();
  merges.forEach((m) => m.ids.forEach((id) => mergedIds.add(id)));
  let list = BASE_ITEMS.filter((it) => !mergedIds.has(it.id)).map((it) => JSON.parse(JSON.stringify(it)));
  // 已经被我永久写进 data.js 的合并行/新增行，本地可能还留着当时的操作记录，跳过避免重复
  const baseIds = new Set(BASE_ITEMS.map((i) => i.id));
  merges.forEach((m) => {
    if (!baseIds.has(m.item.id)) list.push(JSON.parse(JSON.stringify(m.item)));
  });
  // 新增行也可能被合并进去，合并过的就别再单独列出来
  // data.js 里标了 replacesAdded 的行，是把浏览器里手动加的那行固化进来的：说明和金额都一样就只留固化的那行
  const deleted = new Set(loadDeleted());
  const editsNow = loadEdits();
  const sameRow = (x, y) =>
    String(x.description || "").trim() === String(y.description || "").trim() && Number(x.amount) === Number(y.amount);
  const pinnedRows = BASE_ITEMS.filter((i) => i.replacesAdded && !deleted.has(i.id) && !mergedIds.has(i.id));
  loadAdded().forEach((a) => {
    if (mergedIds.has(a.id) || baseIds.has(a.id)) return;
    const now = Object.assign({}, a, editsNow[a.id] || {});
    if (pinnedRows.some((p) => sameRow(p, now))) return;
    list.push(JSON.parse(JSON.stringify(a)));
  });
  list = list.filter((it) => !deleted.has(it.id));
  const edits = loadEdits();
  const rem = loadRemarkOverrides();
  list.forEach((it) => {
    const e = edits[it.id];
    if (e) Object.keys(e).forEach((k) => (it[k] = e[k]));
    if (Object.prototype.hasOwnProperty.call(rem, it.id)) it.remark = rem[it.id];
  });
  expenseItems.length = 0;
  list.forEach((x) => expenseItems.push(x));
}

// 显示用的序号 = 当前排列顺序（1、2、3…），每次渲染时按显示顺序重算，
// 拖动排序/删除/合并后自动重排，不保留原始编号。
let numMap = {};

// 添加一笔空白行
function addBlankRow() {
  const added = loadAdded();
  const id = 10000 + Date.now() % 100000;
  added.push({
    id,
    category: "其他",
    description: "",
    date: "",
    amount: 0,
    voucherType: "none",
    invoiceFile: "",
    invoiceFiles: [],
    invoiceCategory: "",
    invoiceAmount: "",
    tpiaoIds: [],
    remark: "",
    _added: true,
  });
  saveAdded(added);
  rebuildItems();
}
function deleteAddedRow(id) {
  saveAdded(loadAdded().filter((a) => a.id !== id));
  // 清掉可能的编辑/挂载
  rebuildItems();
}

// 合并选中的几笔为一笔（几单开在一张票时用）
const selectedForMerge = new Set();
function mergeSelected() {
  const ids = Array.from(selectedForMerge);
  if (ids.length < 2) {
    alert("请先勾选至少两笔再合并");
    return;
  }
  const src = ids.map((id) => expenseItems.find((i) => i.id === id)).filter(Boolean);
  const files = [];
  src.forEach((it) => itemInvoices(it).forEach((f) => !files.includes(f) && files.push(f)));
  const invAmts = src.map((it) => (it.invoiceAmount === "" || it.invoiceAmount == null ? null : Number(it.invoiceAmount))).filter((x) => x != null);
  const merged = {
    id: 20000 + (Date.now() % 100000),
    category: src[0].category,
    description: src.map((s) => s.description).filter(Boolean).join("；") || src[0].description,
    date: src.map((s) => s.date).filter(Boolean).sort()[0] || src[0].date,
    payTime: (src.slice().sort((a, b) => (payKey(a) < payKey(b) ? -1 : 1))[0] || {}).payTime,
    amount: Math.round(src.reduce((s, i) => s + Number(i.amount || 0), 0) * 100) / 100,
    voucherType: files.length ? "invoice" : "none",
    invoiceFile: files[0] || "",
    invoiceFiles: files.slice(1),
    invoiceCategory: src.map((s) => s.invoiceCategory).filter(Boolean)[0] || "",
    invoiceAmount: invAmts.length ? Math.round(invAmts.reduce((a, b) => a + b, 0) * 100) / 100 : "",
    tpiaoIds: [],
    remark: "【合并】" + src.map((s) => s.remark).filter(Boolean).join("；"),
    _merged: true,
  };
  const merges = loadMerges();
  merges.push({ ids: ids, item: merged });
  saveMerges(merges);
  // 让合并后的行出现在原来那几条最靠前的位置，而不是排到最后
  const order = loadOrder();
  const positions = ids.map((id) => order.indexOf(id)).filter((i) => i >= 0);
  const insertAt = positions.length ? Math.min.apply(null, positions) : order.length;
  order.splice(insertAt, 0, merged.id);
  saveOrder(order);
  selectedForMerge.clear();
  rebuildItems();
  return merged.id;
}
function unmerge(mergeItemId) {
  saveMerges(loadMerges().filter((m) => m.item.id !== mergeItemId));
  rebuildItems();
}

// ---- 自定义行顺序（在同一类目内上下移动）----
const ORDER_KEY = "expense-order:" + (typeof reportInfo !== "undefined" ? reportInfo.reportTitle : "default");
function loadOrder() {
  try {
    return JSON.parse(localStorage.getItem(ORDER_KEY) || "[]");
  } catch (e) {
    return [];
  }
}
function saveOrder(a) {
  localStorage.setItem(ORDER_KEY, JSON.stringify(a));
}
// 保证每个当前 id 都在顺序数组里（新出现的按默认顺序追加）
function ensureOrder(defaultSorted) {
  const arr = loadOrder();
  const set = new Set(arr);
  defaultSorted.forEach((id) => {
    if (!set.has(id)) arr.push(id);
  });
  // 去掉已不存在的 id
  const alive = new Set(expenseItems.map((i) => i.id));
  const cleaned = arr.filter((id) => alive.has(id));
  saveOrder(cleaned);
  return cleaned;
}
function orderRank(id) {
  const arr = loadOrder();
  const i = arr.indexOf(id);
  return i === -1 ? 1e9 : i;
}
// ---- 餐费按实际支付时间排 ----
// 数据里带 payTime 字段（"HH:MM:SS"，空串 = 只知道日期）的餐饮类目：固定按 日期+支付时间 排，页面上按天分组
function isTimedMeal(item) {
  return /餐饮/.test(item.category || "") && expenseItems.some((i) => i.category === item.category && i.payTime !== undefined);
}
function payKey(item) {
  return (item.date || "9999") + " " + (item.payTime || "~");
}
function rowCompare(a, b) {
  if (a.category === b.category && isTimedMeal(a)) {
    const x = payKey(a), y = payKey(b);
    if (x !== y) return x < y ? -1 : 1;
  }
  return orderRank(a.id) - orderRank(b.id);
}
// 导出用：餐费在原来的位置上按支付时间重排，其它行不动
function itemsForExport() {
  const out = expenseItems.slice();
  Array.from(new Set(out.filter(isTimedMeal).map((i) => i.category))).forEach((cat) => {
    const at = [];
    out.forEach((it, i) => it.category === cat && at.push(i));
    const sorted = at.map((i) => out[i]).sort(rowCompare);
    at.forEach((i, k) => (out[i] = sorted[k]));
  });
  return out;
}
function dayHeadHtml(date, list) {
  const d = /^\d{4}-\d\d-\d\d$/.test(date) ? new Date(date + "T00:00:00") : null;
  const label = d ? `${d.getMonth() + 1}/${d.getDate()} 周${"日一二三四五六"[d.getDay()]}` : date || "没有日期";
  const sum = list.reduce((s, i) => s + Number(i.amount || 0), 0);
  return `<tr class="day-row"><td colspan="10"><b>${esc(label)}</b><span>${list.length} 笔 · ¥${fmt(sum)}</span></td></tr>`;
}
function payTimeHtml(item) {
  if (!isTimedMeal(item)) return "";
  return item.payTime
    ? `<span class="pay-time">${esc(item.payTime.replace(/(\d\d:\d\d):\d\d/g, "$1"))}</span>`
    : `<span class="pay-time pay-time-none">没有支付时间</span>`;
}
// 在同类目内上移/下移
function moveRow(id, dir) {
  const item = expenseItems.find((i) => i.id === id);
  if (!item) return;
  const arr = loadOrder();
  const group = expenseItems
    .filter((i) => i.category === item.category)
    .sort((a, b) => arr.indexOf(a.id) - arr.indexOf(b.id));
  const pos = group.findIndex((i) => i.id === id);
  const target = group[pos + dir];
  if (!target) return;
  const ia = arr.indexOf(id),
    ib = arr.indexOf(target.id);
  arr[ia] = target.id;
  arr[ib] = id;
  saveOrder(arr);
}

// ---- 人工挂发票：把发票文件路径挂到某一笔上，存本地，可挂多张 ----
const ATTACH_KEY = "expense-attach:" + (typeof reportInfo !== "undefined" ? reportInfo.reportTitle : "default");
// data.js 里自带的发票被手动移除时，记在这里，itemInvoices 会把它过滤掉
const DETACH_KEY = "expense-detach:" + (typeof reportInfo !== "undefined" ? reportInfo.reportTitle : "default");
function loadDetach() {
  try {
    return JSON.parse(localStorage.getItem(DETACH_KEY) || "{}");
  } catch (e) {
    return {};
  }
}
function saveDetach(map) {
  localStorage.setItem(DETACH_KEY, JSON.stringify(map));
}
function loadAttach() {
  try {
    return JSON.parse(localStorage.getItem(ATTACH_KEY) || "{}");
  } catch (e) {
    return {};
  }
}
function saveAttach(map) {
  try {
    localStorage.setItem(ATTACH_KEY, JSON.stringify(map));
  } catch (e) {
    alert("浏览器本地空间满了，这次挂载没存上。\n点表格上方蓝色提示里的「搬家」链接腾出空间，或清除本站浏览数据后重新粘一次令牌。");
    throw e;
  }
}
// 某一笔当前挂着的所有发票文件（data.js 里自带的 + 本地人工挂的，去重）
function itemInvoices(item) {
  const files = [];
  if (item.invoiceFile) files.push(item.invoiceFile);
  (item.invoiceFiles || []).forEach((f) => {
    if (f && !files.includes(f)) files.push(f);
  });
  const map = loadAttach();
  (map[item.id] || []).forEach((f) => {
    if (!files.includes(f)) files.push(f);
  });
  const removed = loadDetach()[item.id] || [];
  return files.filter((f) => !removed.includes(f));
}
function attachInvoice(itemId, file) {
  const map = loadAttach();
  map[itemId] = map[itemId] || [];
  if (!map[itemId].includes(file)) map[itemId].push(file);
  saveAttach(map);
  if (typeof queueSheetClaim === "function") queueSheetClaim([file]);
}
function detachInvoice(itemId, file) {
  // 先从本地人工挂载里移除
  const map = loadAttach();
  if (map[itemId]) {
    map[itemId] = map[itemId].filter((f) => f !== file);
    if (!map[itemId].length) delete map[itemId];
  }
  saveAttach(map);
  // 如果这张发票是 data.js 里自带的，记到「已移除」里，itemInvoices 会过滤掉
  const removed = loadDetach();
  removed[itemId] = removed[itemId] || [];
  if (!removed[itemId].includes(file)) removed[itemId].push(file);
  saveDetach(removed);
}
// ---- 本地上传的发票：存成 data URL 放本地（只在本浏览器，导出后我可永久托管）----
const UPLOAD_KEY = "expense-uploads:" + (typeof reportInfo !== "undefined" ? reportInfo.reportTitle : "default");
function loadUploads() {
  try {
    return JSON.parse(localStorage.getItem(UPLOAD_KEY) || "{}");
  } catch (e) {
    return {};
  }
}
function saveUploads(map) {
  localStorage.setItem(UPLOAD_KEY, JSON.stringify(map));
}
// 存一个上传文件，返回它的引用 key（upload:xxx）
// kind: "invoice"（发票/行程单）| "dipiao"（抵票）| "screenshot"（付款截图）
function addUpload(name, dataUrl, kind) {
  const map = loadUploads();
  const id = "u" + Date.now() + Math.floor(Math.random() * 1000);
  map[id] = { name: name, data: dataUrl, kind: kind || "invoice" };
  saveUploads(map);
  return "upload:" + id;
}
function uploadMeta(ref) {
  const id = ref.slice("upload:".length);
  const map = loadUploads();
  return map[id] || null;
}
function isUpload(f) {
  return f && f.indexOf("upload:") === 0;
}
// 一个文件的类别：invoice（含库里发票和上传发票/行程单）| dipiao | screenshot
function fileKind(f) {
  if (isUpload(f)) {
    const u = uploadMeta(f);
    return (u && u.kind) || "invoice";
  }
  // 发票库里标了「抵票/替票」的按抵票算，标了「付款截图」的按截图算
  if (typeof invoiceList !== "undefined") {
    const m = invoiceList.find((v) => v.file === f);
    if (m && (m.kind === "抵票" || m.kind === "替票")) return "dipiao";
    if (m && (m.kind === "付款截图" || m.kind === "截图")) return "screenshot";
  }
  return "invoice";
}

// 这笔挂了发票或抵票（不算付款截图），但「发票金额」没填
function invoiceAmountMissing(item) {
  if (!item || !(item.invoiceAmount === "" || item.invoiceAmount == null)) return false;
  return itemInvoices(item).some((f) => fileKind(f) !== "screenshot");
}
// 按挂着的票的文件名估票面金额：只认写的是票面的（文件名带「实付」的那个数是流水实付，不算票面）
function guessInvoiceAmount(item) {
  let sum = 0;
  let n = 0;
  itemInvoices(item).forEach((f) => {
    if (fileKind(f) === "screenshot" || /实付/.test(f)) return;
    const m = typeof invoiceList !== "undefined" ? invoiceList.find((v) => v.file === f) : null;
    if (m && m.amount != null) {
      sum += Number(m.amount);
      n++;
    }
  });
  return n ? Math.round(sum * 100) / 100 : null;
}

// 发票清单里查一条的显示信息（含本地上传）
function invoiceMeta(file) {
  if (isUpload(file)) {
    const u = uploadMeta(file);
    const kindLabel = u && u.kind === "dipiao" ? "抵票" : u && u.kind === "screenshot" ? "付款截图" : "本地上传";
    return u ? { file: file, merchant: u.name, amount: null, kind: kindLabel, date: "" } : null;
  }
  if (typeof invoiceList === "undefined") return null;
  return invoiceList.find((v) => v.file === file) || null;
}
// 解析下载链接（本地上传用 data URL）
function invoiceHref(file) {
  if (isUpload(file)) {
    const u = uploadMeta(file);
    return u ? u.data : "#";
  }
  return file;
}
// 分类某一笔挂着的文件
function classifyFiles(item) {
  const out = { invoice: [], dipiao: [], screenshot: [] };
  itemInvoices(item).forEach((f) => out[fileKind(f)].push(f));
  return out;
}
// 抵票标记（on/off，不一定要上传文件，点一下就标成抵票）
const DIPIAO_KEY = "expense-dipiaoflag:" + (typeof reportInfo !== "undefined" ? reportInfo.reportTitle : "default");
function loadDipiaoFlags() {
  try {
    return JSON.parse(localStorage.getItem(DIPIAO_KEY) || "[]");
  } catch (e) {
    return [];
  }
}
function isDipiaoFlagged(item) {
  // dipiaoFlag 是我固化进 data.js 的标记；本地点的标记存 localStorage
  return loadDipiaoFlags().indexOf(item.id) !== -1 || !!item.dipiaoFlag;
}
function toggleDipiaoFlag(id) {
  const arr = loadDipiaoFlags();
  const i = arr.indexOf(id);
  if (i === -1) arr.push(id);
  else arr.splice(i, 1);
  localStorage.setItem(DIPIAO_KEY, JSON.stringify(arr));
}

function hasInvoice(item) {
  return classifyFiles(item).invoice.length > 0;
}
function hasDipiao(item) {
  return classifyFiles(item).dipiao.length > 0 || isDipiaoFlagged(item);
}
function hasScreenshot(item) {
  return classifyFiles(item).screenshot.length > 0;
}

let currentFilter = "all"; // all | invoice | dipiao | none

function matchFilter(item) {
  if (currentFilter === "all") return true;
  if (currentFilter === "invoice") return hasInvoice(item);
  if (currentFilter === "dipiao") return hasDipiao(item) && !hasInvoice(item);
  if (currentFilter === "none") return !hasInvoice(item) && !hasDipiao(item);
  return true;
}

function findTpiao(id) {
  const list = typeof tpiaoList !== "undefined" ? tpiaoList : [];
  return list.find((t) => t.id === id);
}

function voucherBadge(type) {
  if (type === "invoice") return '<span class="badge badge-invoice">发票</span>';
  if (type === "tpiao") return '<span class="badge badge-tpiao">抵票</span>';
  return '<span class="badge badge-none">无凭证</span>';
}

function voucherCategoryLabel(item) {
  if (item.voucherType === "invoice") return esc(item.invoiceCategory || "-");
  if (item.voucherType === "tpiao") {
    const ids = item.tpiaoIds || [];
    const labels = ids.map((id) => {
      const t = findTpiao(id);
      return t && t.invoiceCategory ? "抵票-" + t.invoiceCategory : "抵票-" + id;
    });
    return labels.length ? esc(labels.join("、")) : "-";
  }
  return "-";
}

function voucherRefDetail(item) {
  if (item.voucherType === "invoice") return item.invoiceFile ? esc(item.invoiceFile.split("/").pop()) : "-";
  if (item.voucherType === "tpiao") {
    const ids = item.tpiaoIds || [];
    return ids.length ? esc(ids.join("、")) : "-";
  }
  return "-";
}

function voucherAction(item) {
  if (item.voucherType === "invoice") {
    if (item.invoiceFile) {
      return `<a class="btn" href="${esc(item.invoiceFile)}" download target="_blank" rel="noopener">下载发票</a>`;
    }
    return '<a class="btn disabled">发票未上传</a>';
  }
  if (item.voucherType === "tpiao") {
    const ids = item.tpiaoIds || [];
    if (!ids.length) return '<span class="muted">未关联抵票</span>';
    return ids.map((id) => `<a class="btn" href="#tpiao-${esc(id)}">查看${esc(id)}</a>`).join(" ");
  }
  return '<span class="muted">-</span>';
}

function renderFilterBar() {
  const counts = {
    all: expenseItems.length,
    invoice: expenseItems.filter((i) => hasInvoice(i)).length,
    dipiao: expenseItems.filter((i) => hasDipiao(i) && !hasInvoice(i)).length,
    none: expenseItems.filter((i) => !hasInvoice(i) && !hasDipiao(i)).length,
  };
  const defs = [
    { key: "all", label: "全部" },
    { key: "invoice", label: "有发票" },
    { key: "none", label: "无发票" },
  ];
  if (counts.dipiao > 0) defs.push({ key: "dipiao", label: "抵票" });

  const bar = document.getElementById("filter-bar");
  if (!bar) return;
  bar.innerHTML = defs
    .map(
      (d) =>
        `<button class="filter-btn${currentFilter === d.key ? " active" : ""}" data-filter="${d.key}">${d.label} <span class="cnt">${counts[d.key]}</span></button>`
    )
    .join("");
  bar.querySelectorAll(".filter-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentFilter = btn.getAttribute("data-filter");
      renderFilterBar();
      renderExpenseTable();
    });
  });
}

function renderExpenseTable() {
  const table = document.getElementById("expense-table");
  const rows = expenseItems.filter(matchFilter);

  const head = `
    <thead>
      <tr>
        <th>序号</th>
        <th>类目</th>
        <th>说明</th>
        <th>日期</th>
        <th>金额（元 · 可编辑）</th>
        <th>凭证</th>
        <th>发票</th>
        <th>发票内容</th>
        <th>发票金额</th>
        <th>备注</th>
      </tr>
    </thead>`;

  // 按类目分组显示：交通费、住宿费在前，其余按 categoryOptions 顺序；组内按日期
  const opts = typeof categoryOptions !== "undefined" ? categoryOptions.slice() : [];
  const prio = (c) => {
    if (c === "交通费") return 0;
    if (c === "住宿费") return 1;
    const i = opts.indexOf(c);
    return 10 + (i === -1 ? 99 : i);
  };
  // 默认顺序（类目优先 + 组内按日期），用于初始化自定义顺序
  const defaultSorted = expenseItems
    .slice()
    .sort((a, b) => prio(a.category) - prio(b.category) || (a.date || "").localeCompare(b.date || ""))
    .map((i) => i.id);
  ensureOrder(defaultSorted);

  // 序号按当前显示顺序 1、2、3… 重排（不受筛选影响，筛选视图里序号保持和全部视图一致）
  numMap = {};
  let seq = 0;
  Array.from(new Set(expenseItems.map((r) => r.category)))
    .sort((a, b) => prio(a) - prio(b))
    .forEach((cat) => {
      expenseItems
        .filter((r) => r.category === cat)
        .sort(rowCompare)
        .forEach((it) => (numMap[it.id] = ++seq));
    });

  const cats = Array.from(new Set(rows.map((r) => r.category))).sort((a, b) => prio(a) - prio(b));
  let body = "<tbody>";
  cats.forEach((cat) => {
    const group = rows.filter((r) => r.category === cat).sort(rowCompare);
    const sub = group.reduce((s, i) => s + Number(i.amount || 0), 0);
    body += `<tr class="cat-row"><td colspan="10"><span class="cat-row-name">${esc(cat)}</span><span class="cat-row-meta">${group.length} 笔 · ¥${fmt(sub)}</span></td></tr>`;
    if (typeof catdpStripTr === "function") body += catdpStripTr(cat);
    if (group.length && isTimedMeal(group[0])) {
      Array.from(new Set(group.map((i) => i.date || ""))).forEach((day) => {
        const list = group.filter((i) => (i.date || "") === day);
        body += dayHeadHtml(day, list) + list.map(rowHtml).join("");
      });
    } else body += group.map(rowHtml).join("");
  });
  body += "</tbody>";

  const shownTotal = rows.reduce((sum, i) => sum + Number(i.amount || 0), 0);
  const foot = `
    <tfoot>
      <tr>
        <td colspan="4">${currentFilter === "all" ? "合计" : "当前视图合计"}（${rows.length} 笔）</td>
        <td class="amount-cell">${fmt(shownTotal)} 元</td>
        <td colspan="5"></td>
      </tr>
    </tfoot>`;

  table.innerHTML = head + body + foot;
  wireRowInputs(table);
  updateMergeBtn();
  if (typeof refreshCatdp === "function") refreshCatdp();
}

// 一行的 HTML（主表和类目展开表共用）
function catSelect(item) {
  const opts = typeof categoryOptions !== "undefined" ? categoryOptions.slice() : [];
  const list = opts.includes(item.category) ? opts : opts.concat([item.category]);
  return (
    `<select class="cat-input" data-id="${item.id}">` +
    list.map((c) => `<option value="${esc(c)}"${c === item.category ? " selected" : ""}>${esc(c)}</option>`).join("") +
    `</select>`
  );
}
function rowHtml(item) {
  const isMerged = item._merged;
  const isAdded = item._added;
  // 合并出来的行也按位置给序号，「合并」身份靠拆开按钮识别
  const num = numMap[item.id] != null ? numMap[item.id] : item.id;
  // 新增行也能勾选合并；删除按钮用它专属的 del-added-btn（直接删掉，不进「已删除」）
  const delBtn = isAdded
    ? `<button class="del-row-btn del-added-btn" data-id="${item.id}" title="删除这一新增行">✕</button>`
    : `<button class="del-row-btn" data-id="${item.id}" title="删除这一笔">✕</button>`;
  const opBtn = isMerged
    ? `<button class="row-op unmerge-btn" data-id="${item.id}" title="拆开合并">拆开</button>`
    : `<input type="checkbox" class="merge-cb" data-id="${item.id}" ${selectedForMerge.has(item.id) ? "checked" : ""} title="勾选后可与其他行合并" />${delBtn}`;
  // 餐费固定按支付时间排，不给拖
  const grip = isTimedMeal(item) ? "" : `<span class="drag-grip" data-id="${item.id}" title="按住拖动，可在同类目内调整顺序">⠿</span>`;
  return `
      <tr class="${hasInvoice(item) ? "row-invoice" : hasDipiao(item) ? "row-dipiao" : hasScreenshot(item) ? "row-shot" : "row-none"}" data-row-id="${item.id}" data-row-cat="${esc(item.category)}">
        <td><div class="num-cell">${grip}${opBtn}<span>${num}</span></div></td>
        <td>${catSelect(item)}</td>
        <td class="desc-cell"><input class="desc-input" data-id="${item.id}" value="${esc(item.description || "")}" placeholder="这笔花在哪…" /></td>
        <td><input class="date-input" data-id="${item.id}" value="${esc(item.date || "")}" placeholder="YYYY-MM-DD" />${payTimeHtml(item)}</td>
        <td class="amount-cell"><input class="amt-input" data-id="${item.id}" value="${item.amount}" inputmode="decimal" /></td>
        <td>${effectiveBadge(item)}</td>
        <td class="invoice-cell">${invoiceCell(item)}</td>
        <td><input class="invcat-input" data-id="${item.id}" value="${esc(item.invoiceCategory || "")}" placeholder="如 住宿费" /></td>
        <td class="amount-cell"><input class="invamt-input${invoiceAmountMissing(item) ? " invamt-missing" : ""}" data-id="${item.id}" value="${item.invoiceAmount === "" || item.invoiceAmount == null ? "" : item.invoiceAmount}" inputmode="decimal" placeholder="${invoiceAmountMissing(item) && guessInvoiceAmount(item) != null ? "约 " + guessInvoiceAmount(item) : invoiceAmountMissing(item) ? "要填" : "发票额"}" title="${invoiceAmountMissing(item) ? "这笔挂了发票/抵票，但没填发票金额；填上票面金额，上面的发票金额总计才准" : ""}" /></td>
        <td class="remark-cell"><input class="remark-input" data-id="${item.id}" value="${esc(item.remark || "")}" placeholder="备注…" /></td>
      </tr>`;
}
// 给一段容器里的可编辑输入绑定事件
function wireRowInputs(root) {
  const rerenderAll = () => {
    renderFilterBar();
    renderExpenseTable();
    renderSummaryCards();
    renderCategoryTable();
  };
  root.querySelectorAll(".remark-input").forEach((inp) =>
    inp.addEventListener("change", () => {
      const id = Number(inp.getAttribute("data-id"));
      const item = expenseItems.find((i) => i.id === id);
      if (item) item.remark = inp.value.trim();
      saveRemarkOverride(id, inp.value.trim());
    })
  );
  // 说明 / 类目 / 日期 / 金额 / 发票内容 / 发票金额 可编辑
  root.querySelectorAll(".desc-input").forEach((inp) =>
    inp.addEventListener("change", () => setField(Number(inp.getAttribute("data-id")), "description", inp.value.trim()))
  );
  root.querySelectorAll(".cat-input").forEach((sel) =>
    sel.addEventListener("change", () => {
      setField(Number(sel.getAttribute("data-id")), "category", sel.value);
      rerenderAll();
    })
  );
  root.querySelectorAll(".date-input").forEach((inp) =>
    inp.addEventListener("change", () => {
      const id = Number(inp.getAttribute("data-id"));
      setField(id, "date", inp.value.trim());
      const it = expenseItems.find((i) => i.id === id);
      if (it && isTimedMeal(it)) renderExpenseTable();
    })
  );
  root.querySelectorAll(".invcat-input").forEach((inp) =>
    inp.addEventListener("change", () => setField(Number(inp.getAttribute("data-id")), "invoiceCategory", inp.value.trim()))
  );
  root.querySelectorAll(".invamt-input").forEach((inp) =>
    inp.addEventListener("change", () => {
      const raw = String(inp.value).replace(/[,，¥￥\s]/g, "");
      setField(Number(inp.getAttribute("data-id")), "invoiceAmount", raw === "" ? "" : parseFloat(raw) || 0);
      if (typeof refreshCatdp === "function") refreshCatdp();
    })
  );
  root.querySelectorAll(".amt-input").forEach((inp) =>
    inp.addEventListener("change", () => {
      const v = parseFloat(String(inp.value).replace(/[,，¥￥\s]/g, ""));
      setField(Number(inp.getAttribute("data-id")), "amount", isNaN(v) ? 0 : v);
      rerenderAll();
    })
  );
  // 挂发票 / 移除发票 按钮
  root.querySelectorAll(".attach-btn").forEach((btn) => {
    btn.addEventListener("click", () => openInvoicePicker(Number(btn.getAttribute("data-id"))));
  });
  root.querySelectorAll(".detach-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      detachInvoice(Number(btn.getAttribute("data-id")), btn.getAttribute("data-file"));
      renderFilterBar();
      renderExpenseTable();
      renderSummaryCards();
      renderCategoryTable();
    });
  });
  root.querySelectorAll(".dipiao-toggle").forEach((btn) => {
    btn.addEventListener("click", () => {
      toggleDipiaoFlag(Number(btn.getAttribute("data-id")));
      renderFilterBar();
      renderExpenseTable();
      renderSummaryCards();
    });
  });
  root.querySelectorAll(".merge-cb").forEach((cb) => {
    cb.addEventListener("change", () => {
      const id = Number(cb.getAttribute("data-id"));
      if (cb.checked) selectedForMerge.add(id);
      else selectedForMerge.delete(id);
      updateMergeBtn();
    });
  });
  root.querySelectorAll(".unmerge-btn").forEach((btn) =>
    btn.addEventListener("click", () => {
      unmerge(Number(btn.getAttribute("data-id")));
      renderSummaryCards();
      renderFilterBar();
      renderExpenseTable();
      renderCategoryTable();
    })
  );
  root.querySelectorAll(".del-added-btn").forEach((btn) =>
    btn.addEventListener("click", () => {
      if (!confirm("删除这一新增行？")) return;
      deleteAddedRow(Number(btn.getAttribute("data-id")));
      renderSummaryCards();
      renderFilterBar();
      renderExpenseTable();
      renderCategoryTable();
    })
  );
  root.querySelectorAll(".del-row-btn").forEach((btn) =>
    btn.addEventListener("click", () => {
      // 新增行由 del-added-btn 那个 handler 处理，这里跳过，避免删两次
      if (btn.classList.contains("del-added-btn")) return;
      if (!confirm("删除这一笔？（可点上方「恢复已删除」找回）")) return;
      deleteRow(Number(btn.getAttribute("data-id")));
      renderEverything();
    })
  );
  root.querySelectorAll(".move-up").forEach((btn) =>
    btn.addEventListener("click", () => {
      moveRow(Number(btn.getAttribute("data-id")), -1);
      renderExpenseTable();
    })
  );
  root.querySelectorAll(".move-down").forEach((btn) =>
    btn.addEventListener("click", () => {
      moveRow(Number(btn.getAttribute("data-id")), 1);
      renderExpenseTable();
    })
  );
}
function updateMergeBtn() {
  const b = document.getElementById("merge-btn");
  if (b) {
    b.textContent = `合并所选（${selectedForMerge.size}）`;
    b.disabled = selectedForMerge.size < 2;
  }
  const rb = document.getElementById("restore-deleted-btn");
  if (rb) {
    const n = loadDeleted().length;
    rb.style.display = n ? "" : "none";
    rb.textContent = `恢复已删除（${n}）`;
  }
}

// 凭证类型徽章
function effectiveBadge(item) {
  if (hasInvoice(item)) return '<span class="badge badge-invoice">发票</span>';
  if (hasDipiao(item)) return '<span class="badge badge-tpiao">抵票</span>';
  if (hasScreenshot(item)) return '<span class="badge badge-shot">付款截图</span>';
  return '<span class="badge badge-none">无凭证</span>';
}

// 下载文件名：细项说明_发票内容_金额.扩展名（抵票加「抵票」前缀）
function downloadName(item, file) {
  let extSrc = file;
  if (isUpload(file)) {
    const u = uploadMeta(file);
    extSrc = u ? u.name : "file.pdf";
  }
  const ext = (extSrc.split(".").pop() || "").split("?")[0].toLowerCase();
  const meta = invoiceMeta(file);
  const kind = fileKind(file);
  // 命名规则：日期_说明_[抵票/付款截图]_票面金额_实付金额
  const parts = [];
  if (item && item.date) parts.push(item.date);
  if (item && item.description) parts.push(item.description.slice(0, 30));
  if (kind === "dipiao") parts.push("抵票");
  else if (kind === "screenshot") parts.push("付款截图");
  const invAmt = meta && meta.amount != null ? meta.amount : item && item.invoiceAmount !== "" && item.invoiceAmount != null ? item.invoiceAmount : "";
  if (invAmt !== "" && kind !== "screenshot") parts.push("票面" + fmt(invAmt).replace(/,/g, ""));
  if (item && item.amount != null) parts.push("实付" + fmt(item.amount).replace(/,/g, ""));
  let name = parts.join("_").replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 90);
  if (!name) name = file.split("/").pop().replace(/\.[^.]+$/, "");
  return name + (ext ? "." + ext : "");
}

// 发票单元格：已挂的凭证（发票/抵票/截图，可下载/移除）+「挂发票」按钮
function invoiceCell(item) {
  const files = itemInvoices(item);
  const chips = files
    .map((f) => {
      const meta = invoiceMeta(f);
      const kind = fileKind(f);
      const tag = kind === "dipiao" ? '<span class="chip-tag tag-dipiao">抵票</span>' : kind === "screenshot" ? '<span class="chip-tag tag-shot">截图</span>' : "";
      const label = meta ? (meta.merchant || "发票") + (meta.amount != null ? " ¥" + fmt(meta.amount) : "") : f.split("/").pop();
      return `<span class="inv-chip ${kind === "dipiao" ? "chip-dipiao" : kind === "screenshot" ? "chip-shot" : ""}">${tag}<a href="${esc(invoiceHref(f))}" download="${esc(downloadName(item, f))}" target="_blank" rel="noopener">${esc(label)}</a><button class="detach-btn" data-id="${item.id}" data-file="${esc(f)}" title="移除">×</button></span>`;
    })
    .join("");
  const btn = `<button class="btn-outline attach-btn" data-id="${item.id}">＋挂发票</button>`;
  const flagged = isDipiaoFlagged(item);
  const dipiaoToggle = `<button class="dipiao-toggle${flagged ? " on" : ""}" data-id="${item.id}" title="点一下标记/取消这笔是抵票">${flagged ? "✓抵票" : "抵票"}</button>`;
  return `<div class="inv-wrap">${chips}${btn}${dipiaoToggle}</div>`;
}

// ---- 预算对照：类目名对应预算科目时，显示 预算/剩余，超支标红 ----
function currentSheetSlug() {
  return (
    (location.search.match(/[?&]r=([\w-]+)/) || [])[1] ||
    (location.pathname.split("/").pop() || "").replace(/\.html$/, "")
  );
}
function budgetSection() {
  if (typeof budgetForSheet === "undefined") return null;
  return budgetForSheet(currentSheetSlug());
}
function budgetOf(cat) {
  const sec = budgetSection();
  if (!sec) return null;
  const it = sec.items.filter((i) => i.name === cat)[0];
  return it ? it.amount : null;
}
function budgetMeta(cat, spent) {
  const b = budgetOf(cat);
  if (b == null || b === 0) return "";
  const left = b - spent;
  return ` <span class="budget-tag${left < 0 ? " over" : ""}">预算 ¥${fmt(b)} · ${left < 0 ? "超支 ¥" + fmt(-left) : "剩余 ¥" + fmt(left)}</span>`;
}
function budgetGrandMeta(grand) {
  const sec = budgetSection();
  if (!sec) return "";
  const left = sec.total - grand;
  return ` <span class="budget-tag${left < 0 ? " over" : ""}">本单预算 ¥${fmt(sec.total)} · ${left < 0 ? "超支 ¥" + fmt(-left) : "剩余 ¥" + fmt(left)}</span>`;
}

const expandedCats = new Set();
function renderCategoryTable() {
  const box = document.getElementById("category-accordion");
  if (!box) return;
  const options = typeof categoryOptions !== "undefined" ? categoryOptions : [];
  const seen = new Set();
  const ordered = [];
  options.forEach((c) => {
    if (!seen.has(c)) {
      seen.add(c);
      ordered.push(c);
    }
  });
  expenseItems.forEach((i) => {
    if (!seen.has(i.category)) {
      seen.add(i.category);
      ordered.push(i.category);
    }
  });

  const groups = ordered
    .map((cat) => ({ cat, items: expenseItems.filter((i) => i.category === cat) }))
    .filter((g) => g.items.length > 0);
  const grand = groups.reduce((s, g) => s + g.items.reduce((a, i) => a + Number(i.amount || 0), 0), 0);

  const colgroup = `<thead><tr><th>序号</th><th>类目</th><th>说明</th><th>日期</th><th>金额（元）</th><th>凭证</th><th>发票</th><th>发票内容</th><th>发票金额</th><th>备注</th></tr></thead>`;

  box.innerHTML =
    groups
      .map((g) => {
        const sum = g.items.reduce((a, i) => a + Number(i.amount || 0), 0);
        const open = expandedCats.has(g.cat);
        const panel = open
          ? `<div class="cat-panel"><div style="overflow-x:auto"><table>${colgroup}<tbody>${g.items.map(rowHtml).join("")}</tbody></table></div></div>`
          : "";
        return `<div class="cat-group">
          <button class="cat-head${open ? " open" : ""}" data-cat="${esc(g.cat)}">
            <span class="cat-caret">${open ? "▾" : "▸"}</span>
            <span class="cat-name">${esc(g.cat)}</span>
            <span class="cat-meta">${g.items.length} 笔 · ¥${fmt(sum)}${budgetMeta(g.cat, sum)}</span>
          </button>${panel}</div>`;
      })
      .join("") +
    `<div class="cat-grand">合计：¥${fmt(grand)}（${expenseItems.length} 笔）${budgetGrandMeta(grand)}</div>`;

  box.querySelectorAll(".cat-head").forEach((btn) =>
    btn.addEventListener("click", () => {
      const c = btn.getAttribute("data-cat");
      if (expandedCats.has(c)) expandedCats.delete(c);
      else expandedCats.add(c);
      renderCategoryTable();
    })
  );
  box.querySelectorAll(".cat-panel table").forEach((t) => wireRowInputs(t));
}

// 抵票汇总：自动从挂载关系整理——同一张抵票文件挂在几笔上，就自动归成一行，
// 列出面值、抵了哪几笔（按当前序号）、涉及项目。标了「抵票」但还没挂文件的也单独列出提醒。
function renderTpiaoTable() {
  const tbody = document.getElementById("tpiao-tbody");
  const emptyHint = document.getElementById("tpiao-empty");
  if (!tbody) return;

  // 每张抵票文件 → 用它的所有条目（保持显示顺序）
  const byFile = {};
  const fileOrder = [];
  expenseItems
    .slice()
    .sort((a, b) => (numMap[a.id] || 0) - (numMap[b.id] || 0))
    .forEach((it) => {
      classifyFiles(it).dipiao.forEach((f) => {
        if (!byFile[f]) {
          byFile[f] = [];
          fileOrder.push(f);
        }
        byFile[f].push(it);
      });
    });
  const flaggedNoFile = expenseItems
    .filter((it) => isDipiaoFlagged(it) && classifyFiles(it).dipiao.length === 0)
    .sort((a, b) => (numMap[a.id] || 0) - (numMap[b.id] || 0));

  // 直接抵一整个大类的票
  const catList = [];
  if (typeof catdpMap === "function")
    Object.keys(catdpMap()).forEach((cat) =>
      categoryDipiao(cat).forEach((d) => {
        if (!byFile[d.file]) catList.push(Object.assign({ cat: cat }, d));
      })
    );

  if (!fileOrder.length && !flaggedNoFile.length && !catList.length) {
    tbody.innerHTML = "";
    if (emptyHint) emptyHint.style.display = "block";
    return;
  }
  if (emptyHint) emptyHint.style.display = "none";

  const numOf = (it) => (numMap[it.id] != null ? numMap[it.id] : it.id);
  let faceTotal = 0;
  const rows = fileOrder.map((f, idx) => {
    const items = byFile[f];
    const meta = invoiceMeta(f);
    if (meta && meta.amount != null) faceTotal += Number(meta.amount);
    const label = meta ? meta.merchant || "抵票" : f.split("/").pop();
    const covered = items.reduce((s, i) => s + Number(i.amount || 0), 0);
    return `
      <tr>
        <td>D${idx + 1}</td>
        <td>${esc(label)}</td>
        <td>${items.map((i) => "#" + numOf(i)).join("、")}</td>
        <td>${esc(items.map((i) => i.description || i.category).join("；"))}<span class="muted">（共 ¥${fmt(covered)}）</span></td>
        <td class="amount-cell">${meta && meta.amount != null ? fmt(meta.amount) : '<span class="muted">见文件</span>'}</td>
        <td><a class="btn inv-list-link" href="${esc(invoiceHref(f))}" download="${esc(f.split("/").pop())}" target="_blank" rel="noopener">看 / 下载</a></td>
      </tr>`;
  });
  catList.forEach((d, i) => {
    if (d.amount != null) faceTotal += d.amount;
    rows.push(`
      <tr>
        <td>D${fileOrder.length + i + 1}</td>
        <td>${esc(d.meta ? d.meta.merchant || "抵票" : d.file.split("/").pop())}</td>
        <td>整类</td>
        <td>${esc(d.cat)}</td>
        <td class="amount-cell">${d.amount != null ? fmt(d.amount) : '<span class="muted">没填</span>'}</td>
        <td><a class="btn inv-list-link" href="${esc(invoiceHref(d.file))}" download="${esc(d.file.split("/").pop())}" target="_blank" rel="noopener">看 / 下载</a></td>
      </tr>`);
  });
  const pending = flaggedNoFile.map(
    (it) => `
      <tr>
        <td class="muted">待挂</td>
        <td class="muted">已标抵票、还没挂抵票文件</td>
        <td>#${numOf(it)}</td>
        <td>${esc(it.description || it.category)}<span class="muted">（¥${fmt(it.amount)}）</span></td>
        <td class="amount-cell muted">-</td>
        <td class="muted">在该笔「＋挂发票 → 上传抵票」补上</td>
      </tr>`
  );
  tbody.innerHTML = rows.join("") + pending.join("");

  const foot = document.getElementById("tpiao-total-cell");
  if (foot) foot.textContent = fmt(faceTotal) + " 元";
}

function renderSummaryCards() {
  const invoiceItems = expenseItems.filter((i) => hasInvoice(i));
  const dipiaoItems = expenseItems.filter((i) => hasDipiao(i) && !hasInvoice(i));
  const noneItems = expenseItems.filter((i) => !hasInvoice(i) && !hasDipiao(i));

  const sum = (arr) => arr.reduce((s, i) => s + Number(i.amount || 0), 0);
  const total = sum(expenseItems);
  // 发票金额总计：各笔「发票金额」之和；挂了票但没填的，按票的文件名估（估不出就提醒）
  let guessedAmt = 0;
  let guessedN = 0;
  let missingN = 0;
  const invoiceAmtTotal = expenseItems.reduce((s, i) => {
    if (!invoiceAmountMissing(i)) return s + (i.invoiceAmount === "" || i.invoiceAmount == null ? 0 : Number(i.invoiceAmount));
    const g = guessInvoiceAmount(i);
    if (g != null) {
      guessedAmt += g;
      guessedN++;
      return s + g;
    }
    missingN++;
    return s;
  }, 0);
  const invSubParts = ["已开票金额之和"];
  if (guessedN) invSubParts.push(guessedN + " 笔没填，按票面估了 ¥" + fmt(guessedAmt));
  if (missingN) invSubParts.push('<b style="color:#dc2626">' + missingN + " 笔挂了票但没填发票金额</b>");

  const cards = [
    { cls: "total", label: "实际付出总计", value: fmt(total) + " 元", sub: `共 ${expenseItems.length} 笔（流水实付）` },
    { cls: "invoice", label: "发票金额总计", value: fmt(invoiceAmtTotal) + " 元", sub: invSubParts.join(" · ") },
    { cls: "none", label: "无发票金额", value: fmt(sum(noneItems)) + " 元", sub: `共 ${noneItems.length} 笔` },
  ];
  if (dipiaoItems.length > 0) {
    cards.push({
      cls: "tpiao",
      label: "抵票金额",
      value: fmt(sum(dipiaoItems)) + " 元",
      sub: `共 ${dipiaoItems.length} 笔`,
    });
  }

  document.getElementById("summary-cards").innerHTML = cards
    .map(
      (c) => `
      <div class="card ${c.cls}">
        <div class="label">${c.label}</div>
        <div class="value">${c.value}</div>
        <div class="sub">${c.sub}</div>
      </div>`
    )
    .join("");

  // 一键下载所有发票（打包 zip）
  const zipBox = document.getElementById("download-all");
  if (zipBox && typeof invoiceZip !== "undefined") {
    const count = typeof invoiceZipCount !== "undefined" ? invoiceZipCount : baseInvoiceCount || "";
    zipBox.innerHTML = `<a class="btn" href="${esc(invoiceZip)}" download>⬇ 一键下载所有发票${count ? "（" + count + " 张，zip）" : "（zip）"}</a>`;
  }
}

// ---- 导出：把当前数据（含备注、分类改动）生成新的 data.js 文本 ----
function generateDataJs() {
  const info = reportInfo;
  const opts = typeof categoryOptions !== "undefined" ? categoryOptions : [];
  const tickets = typeof tpiaoList !== "undefined" ? tpiaoList : [];
  const J = (v) => JSON.stringify(v == null ? "" : v);

  let out = "// 报销单数据文件 —— 含页面上编辑的备注\n\n";
  out += "const reportInfo = {\n";
  out += `  reportTitle: ${J(info.reportTitle)},\n`;
  out += `  submitter: ${J(info.submitter)},\n`;
  out += `  department: ${J(info.department)},\n`;
  out += `  period: ${J(info.period)},\n`;
  out += `  reportDate: ${J(info.reportDate)},\n};\n\n`;
  out += "const categoryOptions = [\n" + opts.map((c) => "  " + J(c)).join(",\n") + ",\n];\n\n";
  out += "const expenseItems = [\n";
  out += expenseItems
    .map((it) =>
      [
        "  {",
        `    id: ${it.id},`,
        `    category: ${J(it.category)},`,
        `    description: ${J(it.description)},`,
        `    date: ${J(it.date)},`,
        `    amount: ${Number(it.amount || 0)},`,
        `    voucherType: ${J(it.voucherType)},`,
        `    invoiceFile: ${J(it.invoiceFile)},`,
        `    invoiceFiles: ${JSON.stringify(it.invoiceFiles || [])},`,
        `    invoiceCategory: ${J(it.invoiceCategory)},`,
        `    invoiceAmount: ${it.invoiceAmount === "" || it.invoiceAmount == null ? '""' : Number(it.invoiceAmount)},`,
        `    tpiaoIds: ${JSON.stringify(it.tpiaoIds || [])},`,
        `    remark: ${J(it.remark)},`,
        "  }",
      ].join("\n")
    )
    .join(",\n");
  out += "\n];\n\n";
  out += "const tpiaoList = " + JSON.stringify(tickets, null, 2) + ";\n";
  return out;
}

function setupExport() {
  const btn = document.getElementById("export-btn");
  if (!btn) return;
  btn.addEventListener("click", () => {
    const text = generateDataJs();
    const blob = new Blob([text], { type: "text/javascript;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "data.js";
    a.click();
    URL.revokeObjectURL(a.href);
  });
}

// 挂发票弹窗：从已托管发票库里选，或本地上传，挂到这一笔
function openInvoicePicker(itemId) {
  const item = expenseItems.find((i) => i.id === itemId);
  const library = typeof invoiceList !== "undefined" ? invoiceList : [];
  const already = new Set(itemInvoices(item));

  let overlay = document.getElementById("inv-picker");
  if (overlay) overlay.remove();
  overlay = document.createElement("div");
  overlay.id = "inv-picker";
  overlay.className = "picker-overlay";
  overlay.innerHTML = `
    <div class="picker-box">
      <div class="picker-head">
        <div>给 <b>#${item.id} ${esc(item.description || "")}</b>（¥${fmt(item.amount)}）挂发票</div>
        <button class="picker-close">×</button>
      </div>
      <div class="picker-tools">
        <input class="picker-search" placeholder="搜商户 / 日期 / 金额…" />
        <label class="btn-outline upload-lbl">上传发票/行程单<input type="file" class="upload-input" data-kind="invoice" accept=".pdf,.png,.jpg,.jpeg,.ofd,image/*" multiple hidden /></label>
        <label class="btn-outline upload-lbl">上传抵票<input type="file" class="upload-input" data-kind="dipiao" accept=".pdf,.png,.jpg,.jpeg,.ofd,image/*" multiple hidden /></label>
        <label class="btn-outline upload-lbl">上传付款截图<input type="file" class="upload-input" data-kind="screenshot" accept=".pdf,.png,.jpg,.jpeg,image/*" multiple hidden /></label>
      </div>
      <label class="picker-loose-toggle muted" style="display:${library.some(isUnassignedInvoice) ? "flex" : "none"}"><input type="checkbox" class="picker-loose" /> 也显示未分配的票（${library.filter(isUnassignedInvoice).length} 张）</label>
      <div class="picker-hint muted">打车/机票可把发票和行程单一起选（可多选）。抵票和付款截图会分别标注，抵票下载时文件名带「抵票」前缀。</div>
      <div class="picker-list"></div>
    </div>`;
  document.body.appendChild(overlay);

  const listBox = overlay.querySelector(".picker-list");
  const search = overlay.querySelector(".picker-search");
  const looseBox = overlay.querySelector(".picker-loose");
  const hint = overlay.querySelector(".picker-hint");
  if (!library.length) hint.textContent = "这份报销单还没有托管发票库，可用上面的「上传…」按钮直接挂本地文件（可多选）。";

  // 本地上传（三种类型）。有 GitHub 令牌时直接提交进仓库发票库（不占浏览器空间，所有人可见）；
  // 没令牌才退回存浏览器 localStorage 的老方式（约 5MB 上限）。
  overlay.querySelectorAll(".upload-input").forEach((input) =>
    input.addEventListener("change", async (e) => {
      const kind = input.getAttribute("data-kind");
      const kindLabel = kind === "dipiao" ? "抵票" : kind === "screenshot" ? "付款截图" : "发票/行程单";
      const filesSel = Array.from(e.target.files || []);
      input.value = "";
      if (!filesSel.length) return;
      // 没配令牌就当场弹框要一次（取消则退回浏览器本地存储的老方式）
      let ghToken = (localStorage.getItem("gh-upload-token") || "").trim();
      if (!ghToken && typeof askGhToken !== "undefined") ghToken = askGhToken(false);
      const canRepo = typeof enqueueLibraryUpload !== "undefined" && ghToken;
      let repoFail = "";
      if (canRepo) {
        try {
          // 入库前先按规范自动重命名：日期_说明_[抵票/付款截图]_实付金额
          const stamp = (item.date || "").trim() || "无日期";
          const base = ((item.description || item.category || "").trim().slice(0, 20)) || "凭证";
          const kindTag = kind === "dipiao" ? "_抵票" : kind === "screenshot" ? "_付款截图" : "";
          const renamed = filesSel.map((f, i) => {
            const ext = (f.name.split(".").pop() || "pdf").toLowerCase();
            const stem = (stamp + "_" + base + kindTag + "_实付" + (item.amount != null ? item.amount : "") + (filesSel.length > 1 ? "-" + (i + 1) : "")).replace(/[\\/:*?"<>|\s]+/g, "_");
            return new File([f], stem + "." + ext, { type: f.type });
          });
          // 立刻挂上并加入后台队列，不用等上传完成
          const names = enqueueLibraryUpload(renamed, kind, itemId);
          names.forEach((name) => already.add((typeof sheetLibDir === "function" ? sheetLibDir() : "invoices/extra") + "/" + name));
          hint.textContent = `已挂上 ${names.length} 个${kindLabel} ✓ 文件在后台排队上传（进度见表格上方蓝色状态行），可以继续操作。`;
          draw();
          renderFilterBar();
          renderExpenseTable();
          renderSummaryCards();
          renderInvoiceList();
          return;
        } catch (err) {
          repoFail = err.message;
          hint.textContent = `挂载没存上：${repoFail}`;
        }
      }
      let done = 0;
      filesSel.forEach((file) => {
        if (file.size > 4 * 1024 * 1024) {
          hint.textContent = `「${file.name}」超过 4MB，存不进浏览器；请先在工具栏「传发票进库」配置令牌后再传，或把文件发我。`;
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          try {
            const ref = addUpload(file.name, reader.result, kind);
            attachInvoice(itemId, ref);
            already.add(ref);
            done++;
            hint.textContent = `已上传并挂上 ${done} 个${kindLabel}。仅存本浏览器；点「导出全部改动」发我可永久托管。`;
            draw();
            renderFilterBar();
            renderExpenseTable();
            renderSummaryCards();
          } catch (err) {
            hint.textContent = repoFail
              ? "直传仓库失败：" + repoFail + "。且浏览器本地存储已满，这张暂时传不了。"
              : "浏览器本地存储已满。用工具栏「传发票进库」粘一次 GitHub 令牌，之后这里上传会直接进仓库、不占浏览器空间。";
          }
        };
        reader.readAsDataURL(file);
      });
    })
  );

  function draw() {
    const q = search.value.trim().toLowerCase();
    const rows = library
      .slice()
      // 金额吻合的排最前，其次本表的排在未分配的前面，再按日期
      .sort((a, b) => {
        const am = Math.abs((a.amount || 0) - item.amount) < 0.01 ? 0 : 1;
        const bm = Math.abs((b.amount || 0) - item.amount) < 0.01 ? 0 : 1;
        if (am !== bm) return am - bm;
        const au = isUnassignedInvoice(a) ? 1 : 0;
        const bu = isUnassignedInvoice(b) ? 1 : 0;
        if (au !== bu) return au - bu;
        return (a.date || "").localeCompare(b.date || "");
      })
      .filter((v) => {
        if (isUnassignedInvoice(v) && !already.has(v.file) && !looseBox.checked) return false;
        if (!q) return true;
        return ((v.merchant || "") + " " + (v.date || "") + " " + (v.amount != null ? v.amount : "") + " " + (v.kind || "")).toLowerCase().includes(q);
      });
    listBox.innerHTML = rows
      .map((v) => {
        const on = already.has(v.file);
        const near =
          (Math.abs((v.amount || 0) - item.amount) < 0.01 ? ' <span class="pick-near">金额吻合</span>' : "") +
          (isUnassignedInvoice(v) ? ' <span class="pick-unassigned" title="还没归到任何报销单；挂上后就归到这张表">未分配</span>' : "");
        return `<div class="pick-row">
          <div class="pick-info"><b>${esc(v.merchant || "发票")}</b>${near}<br><span class="muted">${esc(v.date || "")} · ${esc(v.kind || "")} · ${v.amount != null ? "¥" + fmt(v.amount) : "金额见文件"}</span></div>
          <a class="btn" href="${esc(invoiceHref(v.file))}" download target="_blank" rel="noopener">看</a>
          <button class="btn pick-add" data-file="${esc(v.file)}" ${on ? "disabled" : ""}>${on ? "已挂" : "选"}</button>
        </div>`;
      })
      .join("");
    listBox.querySelectorAll(".pick-add").forEach((b) => {
      b.addEventListener("click", () => {
        attachInvoice(itemId, b.getAttribute("data-file"));
        already.add(b.getAttribute("data-file"));
        draw();
        renderFilterBar();
        renderExpenseTable();
        renderSummaryCards();
      });
    });
  }
  // 金额吻合的发票会自动排在最前并标「金额吻合」
  draw();
  search.addEventListener("input", draw);
  looseBox.addEventListener("change", draw);
  overlay.querySelector(".picker-close").addEventListener("click", () => overlay.remove());
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) overlay.remove();
  });
}

// 导出人工挂载映射（发我可永久写进 data 文件）
function setupAttachExport() {
  const btn = document.getElementById("attach-export-btn");
  if (!btn) return;
  btn.addEventListener("click", () => {
    const map = loadAttach();
    // 把被挂上的本地上传文件（data URL）也一起导出，这样我能永久托管
    const uploads = loadUploads();
    const usedUploads = {};
    Object.values(map).forEach((files) => {
      files.forEach((f) => {
        if (f.indexOf("upload:") === 0) {
          const id = f.slice("upload:".length);
          if (uploads[id]) usedUploads[id] = uploads[id];
        }
      });
    });
    const out = { report: reportInfo.reportTitle, attachments: map, detached: loadDetach(), uploads: usedUploads };
    const blob = new Blob([JSON.stringify(out, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "invoice-attach.json";
    a.click();
    URL.revokeObjectURL(a.href);
  });
}

// 一键导出全部改动：明细（含编辑/合并/删除后的最终状态）+ 发票挂载/移除 + 本地上传的文件 + 顺序等，
// 一个文件发我即可永久写进网站，不用再分开导两次。
function setupExportAll() {
  const btn = document.getElementById("export-all-btn");
  if (!btn) return;
  btn.addEventListener("click", () => {
    const uploads = loadUploads();
    const usedUploads = {};
    const collect = (f) => {
      if (f && f.indexOf("upload:") === 0) {
        const id = f.slice("upload:".length);
        if (uploads[id]) usedUploads[id] = uploads[id];
      }
    };
    Object.values(loadAttach()).forEach((files) => files.forEach(collect));
    expenseItems.forEach((it) => itemInvoices(it).forEach(collect));
    let meta = {};
    try {
      meta = JSON.parse(localStorage.getItem(META_KEY) || "{}");
    } catch (e) {}
    const out = {
      version: 2,
      report: reportInfo.reportTitle,
      exportedAt: new Date().toISOString(),
      items: expenseItems,
      attachments: loadAttach(),
      detached: loadDetach(),
      uploads: usedUploads,
      order: loadOrder(),
      deleted: loadDeleted(),
      dipiao: loadDipiaoFlags(),
      categoryDipiao: typeof catdpMap === "function" ? catdpMap() : {},
      meta: meta,
    };
    const blob = new Blob([JSON.stringify(out, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    // 文件名用英文，中文名在部分浏览器会被改成 "download"
    const slug = (location.pathname.split("/").pop() || "report").replace(/\.html?$/, "") || "report";
    a.download = "changes-" + slug + "-" + new Date().toISOString().slice(0, 10) + ".json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(a.href);
  });
}

// 发票清单：把托管在 invoices/ 里的所有发票列出来，方便人工对应/下载
function renderInvoiceList() {
  const box = document.getElementById("invoice-list-section");
  if (!box || typeof invoiceList === "undefined") return;
  const rowsOf = (list) =>
    list
      .slice()
      .sort((a, b) => (a.date || "").localeCompare(b.date || ""))
      .map(
        (v) => `
      <tr>
        <td>${esc(v.date || "-")}</td>
        <td>${esc(v.merchant || "-")}</td>
        <td>${esc(v.kind || "-")}</td>
        <td class="amount-cell">${v.amount != null ? fmt(v.amount) : "-"}</td>
        <td><a class="btn inv-list-link" href="${esc(v.file)}" download target="_blank" rel="noopener">下载</a></td>
      </tr>`
      )
      .join("");
  const table = (list) => `<div style="overflow-x:auto"><table>
      <thead><tr><th>日期</th><th>商户</th><th>类型</th><th>金额（元）</th><th>操作</th></tr></thead>
      <tbody>${rowsOf(list)}</tbody>
    </table></div>`;
  const mine = invoiceList.filter((v) => !isUnassignedInvoice(v));
  const loose = invoiceList.filter(isUnassignedInvoice);
  // 未分配的旧票平时收起；记住这台设备上是开还是关
  let open = false;
  try {
    open = localStorage.getItem("inv-loose-open") === "1";
  } catch (e) {}
  box.innerHTML = `
    <h2>发票清单（本表 ${mine.length} 张）</h2>
    <p class="muted" style="margin-top:-6px;font-size:13px;">这张报销单自己的发票，可直接下载。</p>
    ${mine.length ? table(mine) : '<p class="empty-hint">这张表还没有自己的发票。</p>'}
    ${
      loose.length
        ? `<details class="inv-loose"${open ? " open" : ""}>
      <summary>未分配的票（${loose.length} 张）<span class="muted">· 还没归到任何报销单；在这张表挂上哪张，哪张就归到这张表</span></summary>
      ${table(loose)}
    </details>`
        : ""
    }`;
  const det = box.querySelector(".inv-loose");
  if (det)
    det.addEventListener("toggle", () => {
      try {
        localStorage.setItem("inv-loose-open", det.open ? "1" : "0");
      } catch (e) {}
    });
}

// 鼠标悬停发票 chip 时预览（图片直接显示，PDF 用 iframe 渲染）
function setupPreview() {
  if (document.getElementById("inv-preview")) return;
  const box = document.createElement("div");
  box.id = "inv-preview";
  box.style.display = "none";
  document.body.appendChild(box);

  function extOf(a) {
    const dn = a.getAttribute("download") || "";
    const href = a.getAttribute("href") || "";
    let ext = (dn.split(".").pop() || "").toLowerCase();
    if (!ext || ext.length > 5) ext = (href.split("?")[0].split(".").pop() || "").toLowerCase();
    if (href.indexOf("data:image") === 0) ext = "png";
    if (href.indexOf("data:application/pdf") === 0) ext = "pdf";
    return ext;
  }
  document.addEventListener("mouseover", (e) => {
    const a = e.target.closest && e.target.closest(".inv-chip a, .pick-row a, .inv-list-link");
    if (!a) return;
    const href = a.getAttribute("href");
    if (!href || href === "#") return;
    const ext = extOf(a);
    if (["jpg", "jpeg", "png", "gif", "webp"].includes(ext)) {
      box.innerHTML = `<img src="${href}" alt="预览" />`;
    } else if (ext === "pdf") {
      box.innerHTML = `<iframe src="${href}#toolbar=0&navpanes=0" title="预览"></iframe>`;
    } else {
      box.innerHTML = `<div class="prev-none">此类型（${esc(ext || "?")}）无法预览，点开可下载查看</div>`;
    }
    box.style.display = "block";
    positionPreview(e);
  });
  document.addEventListener("mousemove", (e) => {
    if (box.style.display === "block") positionPreview(e);
  });
  document.addEventListener("mouseout", (e) => {
    const a = e.target.closest && e.target.closest(".inv-chip a, .pick-row a, .inv-list-link");
    if (a) box.style.display = "none";
  });
  function positionPreview(e) {
    const w = 300,
      h = 320;
    let x = e.clientX + 18,
      y = e.clientY + 18;
    if (x + w > window.innerWidth) x = e.clientX - w - 18;
    if (y + h > window.innerHeight) y = window.innerHeight - h - 10;
    if (y < 10) y = 10;
    box.style.left = x + "px";
    box.style.top = y + "px";
  }
}

// 长按拖动排序（同类目内）
function setupDragReorder() {
  const table = document.getElementById("expense-table");
  if (!table) return;
  let dragId = null,
    dragCat = null,
    dragTr = null,
    longTimer = null,
    active = false,
    startY = 0;

  table.addEventListener("pointerdown", (e) => {
    const grip = e.target.closest && e.target.closest(".drag-grip");
    if (!grip) return;
    dragId = Number(grip.getAttribute("data-id"));
    dragTr = grip.closest("tr");
    dragCat = dragTr.getAttribute("data-row-cat");
    startY = e.clientY;
    active = false;
    longTimer = setTimeout(() => {
      active = true;
      dragTr.classList.add("dragging");
    }, 200);
    try {
      grip.setPointerCapture(e.pointerId);
    } catch (err) {}
    e.preventDefault();
  });
  table.addEventListener("pointermove", (e) => {
    if (dragId == null) return;
    if (!active) {
      if (Math.abs(e.clientY - startY) > 6) {
        clearTimeout(longTimer);
        active = true;
        if (dragTr) dragTr.classList.add("dragging");
      } else return;
    }
    e.preventDefault();
    const over = document.elementFromPoint(e.clientX, e.clientY);
    const tr = over && over.closest && over.closest("tr[data-row-id]");
    if (!tr || tr === dragTr) return;
    if (tr.getAttribute("data-row-cat") !== dragCat) return; // 只在同类目内挪
    const rect = tr.getBoundingClientRect();
    const before = e.clientY < rect.top + rect.height / 2;
    const tbody = dragTr.parentNode;
    tbody.insertBefore(dragTr, before ? tr : tr.nextSibling);
  });
  function endDrag() {
    if (dragId == null) return;
    clearTimeout(longTimer);
    if (active) {
      const ids = Array.from(document.querySelectorAll("#expense-table tr[data-row-id]")).map((tr) =>
        Number(tr.getAttribute("data-row-id"))
      );
      const hidden = loadOrder().filter((id) => ids.indexOf(id) === -1);
      saveOrder(ids.concat(hidden));
    }
    if (dragTr) dragTr.classList.remove("dragging");
    dragId = dragCat = dragTr = null;
    active = false;
    renderExpenseTable();
  }
  table.addEventListener("pointerup", endDrag);
  table.addEventListener("pointercancel", endDrag);
}

function renderHeader() {
  const set = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.textContent = v;
  };
  set("report-title", reportInfo.reportTitle || "报销单");
  set("submitter", reportInfo.submitter || "-");
  set("department", reportInfo.department || "-");
  set("period", reportInfo.period || "-");
  set("report-date", reportInfo.reportDate || "-");
  document.title = (reportInfo.reportTitle || "报销单") + " - " + (reportInfo.submitter || "");

  // 表头补充：公司 / 报销人 / 项目 / 借款金额（借款可编辑）
  const box = document.getElementById("report-meta");
  if (box) {
    box.innerHTML =
      `<span>公司：<b>${esc(reportInfo.company || "-")}</b></span>` +
      `<span>报销人：<b>${esc(reportInfo.submitter || "-")}</b></span>` +
      `<span>项目名称：<b>${esc(reportInfo.project || "-")}</b></span>` +
      `<span>报销周期：<b>${esc(reportInfo.period || "-")}</b></span>` +
      `<span>预支（借款）：¥<input id="loan-input" class="loan-input" value="${reportInfo.loan != null ? reportInfo.loan : 0}" inputmode="decimal" /></span>` +
      `<span>实际花销：<b id="meta-total">-</b></span>` +
      `<span id="meta-diff-wrap">差额：<b id="meta-diff">-</b></span>`;
    const loanInp = document.getElementById("loan-input");
    if (loanInp) {
      loanInp.addEventListener("change", () => {
        const v = parseFloat(String(loanInp.value).replace(/[,，¥￥\s]/g, ""));
        reportInfo.loan = isNaN(v) ? 0 : v;
        setMeta("loan", reportInfo.loan);
        renderSummaryCards();
        updateMetaTotals();
      });
    }
    updateMetaTotals();
  }
}
// 表头的 实际花销/差额 自动跟着表格内容算：差额 = 实际花销 − 预支。
// 正数=公司还要补给报销人，负数=报销人要退回公司。
function updateMetaTotals() {
  const totalEl = document.getElementById("meta-total");
  const diffEl = document.getElementById("meta-diff");
  if (!totalEl) return;
  const total = expenseItems.reduce((s, i) => s + Number(i.amount || 0), 0);
  const loan = Number(reportInfo.loan || 0);
  const diff = total - loan;
  totalEl.textContent = "¥" + fmt(total);
  // 有预算的表：在表头加一条「预算 / 已花 / 剩余」
  const sec = typeof budgetSection === "function" ? budgetSection() : null;
  const wrap = document.getElementById("meta-diff-wrap");
  if (sec && wrap && !document.getElementById("meta-budget")) {
    const span = document.createElement("span");
    span.id = "meta-budget";
    wrap.parentNode.insertBefore(span, wrap.nextSibling);
  }
  const bEl = document.getElementById("meta-budget");
  if (bEl && sec) {
    const left = sec.total - total;
    bEl.innerHTML =
      `预算（${esc(sec.code)} ${esc(sec.name)}）：<b>¥${fmt(sec.total)}</b>` +
      `　<b style="color:${left < 0 ? "#dc2626" : "#16a34a"}">${left < 0 ? "超支 ¥" + fmt(-left) : "剩余 ¥" + fmt(left)}</b>`;
  }
  diffEl.innerHTML =
    "¥" + fmt(Math.abs(diff)) +
    (diff > 0.004 ? '<span class="muted">（应补付报销人）</span>' : diff < -0.004 ? '<span class="muted">（报销人退回）</span>' : '<span class="muted">（两清）</span>');
  diffEl.style.color = diff > 0.004 ? "#16a34a" : diff < -0.004 ? "#dc2626" : "";
}
// 表头字段（借款）本地存储
const META_KEY = "expense-meta:" + (typeof reportInfo !== "undefined" ? reportInfo.reportTitle : "default");
function setMeta(field, value) {
  let map = {};
  try {
    map = JSON.parse(localStorage.getItem(META_KEY) || "{}");
  } catch (e) {}
  map[field] = value;
  localStorage.setItem(META_KEY, JSON.stringify(map));
}
(function applyMeta() {
  try {
    const map = JSON.parse(localStorage.getItem(META_KEY) || "{}");
    if (map.loan != null) reportInfo.loan = map.loan;
  } catch (e) {}
})();

function renderEverything() {
  renderSummaryCards();
  renderFilterBar();
  renderExpenseTable();
  renderCategoryTable();
  renderTpiaoTable();
  updateMetaTotals();
}
// 添加一笔 / 合并所选 按钮
function setupRowOps() {
  const addBtn = document.getElementById("add-row-btn");
  if (addBtn)
    addBtn.addEventListener("click", () => {
      addBlankRow();
      renderEverything();
    });
  const mergeBtn = document.getElementById("merge-btn");
  if (mergeBtn)
    mergeBtn.addEventListener("click", () => {
      const mid = mergeSelected();
      renderEverything();
      if (mid) {
        const row = document.querySelector(`#expense-table tr[data-row-id="${mid}"]`);
        if (row) {
          row.scrollIntoView({ behavior: "smooth", block: "center" });
          row.classList.add("flash");
          setTimeout(() => row.classList.remove("flash"), 2000);
        }
      }
    });
  const restoreBtn = document.getElementById("restore-deleted-btn");
  if (restoreBtn)
    restoreBtn.addEventListener("click", () => {
      restoreDeleted();
      renderEverything();
    });
}

rebuildItems();
renderHeader();
renderSummaryCards();
renderFilterBar();
renderExpenseTable();
renderCategoryTable();
renderTpiaoTable();
renderInvoiceList();
setupExport();
setupAttachExport();
setupExportAll();

// ---- 待办提示条：显示 reminders.js 里属于本报销单的提醒，可一键导出到手机日历/提醒事项 ----
function renderReminders() {
  const box = document.getElementById("reminder-bar");
  if (!box || typeof reminderList === "undefined") return;
  const slug = (location.search.match(/[?&]r=([\w-]+)/) || [])[1] ||
    (location.pathname.split("/").pop() || "").replace(/\.html$/, "");
  const mine = reminderList.filter((r) => !r.done && (r.scope === "all" || r.scope === slug));
  if (!mine.length) {
    box.innerHTML = "";
    return;
  }
  const today = new Date().toISOString().slice(0, 10);
  box.innerHTML = mine
    .map((r) => {
      const over = r.due && r.due <= today;
      return `<div class="reminder-item${over ? " due" : ""}">
        <span>⏳ ${esc(r.text)}${r.due ? `<span class="muted">（${esc(r.due)}${over ? " 已到期" : ""}）</span>` : ""}</span>
        <a class="btn-outline reminder-ics" href="#" data-id="${esc(r.id)}">加到手机提醒</a>
      </div>`;
    })
    .join("");
  box.querySelectorAll(".reminder-ics").forEach((a) =>
    a.addEventListener("click", (e) => {
      e.preventDefault();
      const r = mine.find((x) => x.id === a.getAttribute("data-id"));
      if (!r) return;
      const d = (r.due || today).replace(/-/g, "");
      const ics = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//expense-report//reminder//CN",
        "BEGIN:VEVENT",
        "UID:" + r.id + "@expense-report",
        "DTSTAMP:" + new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z",
        "DTSTART;VALUE=DATE:" + d,
        "SUMMARY:" + r.text.replace(/[\n,;]/g, " "),
        "DESCRIPTION:来自报销单网站 " + location.href.replace(/[\n,;]/g, " "),
        "BEGIN:VALARM",
        "TRIGGER:PT0S",
        "ACTION:DISPLAY",
        "DESCRIPTION:" + r.text.replace(/[\n,;]/g, " "),
        "END:VALARM",
        "END:VEVENT",
        "END:VCALENDAR",
      ].join("\r\n");
      const blob = new Blob([ics], { type: "text/calendar" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = "reminder-" + r.id + ".ics";
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(link.href);
    })
  );
}
renderReminders();
// 工具栏吸顶后，表头要钉在它下面：实时把工具栏高度写进 --tools-h（状态行文字变化/换行都会自动跟上）
(function setupStickyTools() {
  const tools = document.querySelector(".sticky-tools");
  if (!tools) return;
  const set = () => document.documentElement.style.setProperty("--tools-h", tools.offsetHeight + "px");
  if (window.ResizeObserver) new ResizeObserver(set).observe(tools);
  window.addEventListener("resize", set);
  set();
})();
setupPreview();
setupRowOps();
setupDragReorder();
