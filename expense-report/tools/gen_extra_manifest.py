#!/usr/bin/env python3
# 重建 invoices-extra.js：扫描 invoices/extra/ 里的所有文件，
# 已有条目原样保留（文件还在的话），新文件按文件名/PDF内容猜出 商户/金额/日期/类型 后追加。
# 由 GitHub Actions 在有人往 invoices/extra/ 上传文件后自动运行，也可本地手动跑。
# 按报销单分库：每条带 "sheet"（报销单 slug），页面只显示本表 + 未分配（sheet 为 null）的票。
#   · 新上传的在 invoices/extra/<slug>/ 子文件夹里，sheet = 子文件夹名
#   · 早期平铺在 invoices/extra/ 下的，归属记在 invoices/extra-sheets.json（{"路径": "slug"}），
#     页面上挂票时会自动补进去；没记的就是未分配
#   · POOLS 里的子文件夹是「限定范围的未分配」：sheet 为 null，另带 "pool"（能看到它的报销单 slug 列表），
#     挂到其中一张表后同样在 extra-sheets.json 里记归属
import hashlib
import json
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)  # expense-report/
EXTRA_DIR = os.path.join(ROOT, "invoices", "extra")
MANIFEST = os.path.join(ROOT, "invoices-extra.js")
SHEET_MAP = os.path.join(ROOT, "invoices", "extra-sheets.json")
# 限定范围的未分配票：子文件夹名 → 哪些报销单能看到
POOLS = {"pool-hangzhou": ["hz08", "shoot"]}
EXTS = (".pdf", ".png", ".jpg", ".jpeg", ".ofd")

try:
    import fitz  # PyMuPDF，可选：没装就只按文件名猜
except ImportError:
    fitz = None


def parse_existing():
    if not os.path.exists(MANIFEST):
        return []
    src = open(MANIFEST, encoding="utf-8").read()
    m = re.search(r"invoiceListExtra\s*=\s*(\[.*\]);", src, re.S)
    return json.loads(m.group(1)) if m else []


def md5(path):
    return hashlib.md5(open(path, "rb").read()).hexdigest()


def meta_from_filename(stem):
    amount = None
    m = re.search(r"(?<!\d)(\d{1,6}\.\d{1,2})(?!\d)", stem)
    if m:
        amount = float(m.group(1))
    else:
        m = re.search(r"(?:[¥￥]|[-_（(])(\d{1,6})(?:元)?[)）]?$", stem)
        if m:
            amount = float(m.group(1))
    date = None
    m = re.search(r"(20\d{2})[-_.年]?(0[1-9]|1[0-2])[-_.月]?(0[1-9]|[12]\d|3[01])(?!\d)", stem)
    if m:
        date = f"{m.group(1)}-{m.group(2)}-{m.group(3)}"
    kind = "抵票" if re.search(r"替票|抵票", stem) else ("付款截图" if "截图" in stem else "发票")
    # 商户名 = 文件名去掉 抵票/截图 标记和日期/金额后剩下的部分
    label = re.sub(r"^(?:替票|抵票|付款截图|截图)[-_\s]*", "", stem)
    label = re.sub(r"(20\d{2})[-_.年]?(0[1-9]|1[0-2])[-_.月]?(0[1-9]|[12]\d|3[01])日?(?!\d)", "", label)
    label = re.sub(r"(?<!\d)\d{1,6}\.\d{1,2}(?!\d)", "", label)
    label = re.sub(r"(?:[¥￥]|[-_（(])\d{1,6}(?:元)?[)）]?$", "", label)
    label = re.sub(r"[-_（()）\s]+$", "", re.sub(r"^[-_（()）\s]+", "", label)).strip("-_ ") or stem
    return amount, date, kind, label


def meta_from_pdf(path):
    if fitz is None:
        return None, None, None
    try:
        doc = fitz.open(path)
        text = doc[0].get_text()
        doc.close()
    except Exception:
        return None, None, None
    amount = date = seller = None
    m = re.search(r"（小写）\s*[¥￥]?\s*([\d,]+\.\d{2})", text)
    if m:
        amount = float(m.group(1).replace(",", ""))
    m = re.search(r"(\d{4})年(\d{2})月(\d{2})日", text)
    if m:
        date = f"{m.group(1)}-{m.group(2)}-{m.group(3)}"
    for cand in re.findall(r"[^\s：:，,]{2,30}?(?:有限公司|个体工商户）?|商行|便利店|小吃店|饮品店|咖啡[^\s]{0,6}店)", text):
        if "廿一" not in cand and "税务" not in cand and "信用" not in cand:
            seller = cand.strip("（）")
            break
    return amount, date, seller


def load_sheet_map():
    if not os.path.exists(SHEET_MAP):
        return {}
    try:
        return json.load(open(SHEET_MAP, encoding="utf-8"))
    except ValueError:
        return {}


def sheet_of(rel, sheet_map):
    if sheet_map.get(rel) == "_archive":  # 重复副本，哪张表都不显示
        return "_archive"
    parts = rel.split("/")  # invoices/extra/<slug>/file 或 invoices/extra/file
    if len(parts) >= 4 and parts[2] not in POOLS:
        return parts[2]
    return sheet_map.get(rel) or None


def pool_of(rel):
    parts = rel.split("/")
    return POOLS.get(parts[2]) if len(parts) >= 4 else None


def main():
    sheet_map = load_sheet_map()
    existing = parse_existing()
    kept = [e for e in existing if os.path.exists(os.path.join(ROOT, e["file"]))]
    for e in kept:
        e["sheet"] = sheet_of(e["file"], sheet_map)
    known_files = {e["file"] for e in kept}
    # 同一张报销单里重复传的同一个文件跳过；不同报销单各自保留
    known_md5 = {(e["sheet"], md5(os.path.join(ROOT, e["file"]))) for e in kept}
    any_md5 = {h for _, h in known_md5}

    found = []
    for dirpath, dirnames, filenames in os.walk(EXTRA_DIR):
        dirnames.sort()
        for fn in sorted(filenames):
            if fn.lower().endswith(EXTS):
                full = os.path.join(dirpath, fn)
                found.append((full, "invoices/" + os.path.relpath(full, os.path.join(ROOT, "invoices")).replace(os.sep, "/")))

    new_entries = []
    for full, rel in found:
        if rel in known_files:
            continue
        sheet = sheet_of(rel, sheet_map)
        h = (sheet, md5(full))
        # 同一张票换个名字重复传了，跳过；没归属的副本只要库里任何地方已有就跳过
        if h in known_md5 or (sheet is None and h[1] in any_md5):
            continue
        known_md5.add(h)
        any_md5.add(h[1])
        fn = os.path.basename(full)
        stem = fn.rsplit(".", 1)[0]
        amount, date, kind, merchant = meta_from_filename(stem)
        if fn.lower().endswith(".pdf") and (amount is None or date is None):
            p_amount, p_date, p_seller = meta_from_pdf(full)
            amount = amount if amount is not None else p_amount
            date = date or p_date
            if p_seller:
                merchant = p_seller
        new_entries.append({"file": rel, "date": date, "merchant": merchant, "amount": amount, "kind": kind, "sheet": sheet})

    manifest = kept + new_entries
    for e in manifest:
        pool = pool_of(e["file"])
        if pool and not e.get("sheet"):
            e["pool"] = pool
        else:
            e.pop("pool", None)
    out = (
        "// 追加发票库（按报销单分库）：用户分批上传的发票，每条的 sheet = 所属报销单 slug，null = 未分配。\n"
        "// 页面「＋挂发票」只列本表 + 未分配的票。\n"
        "// 本文件由 tools/gen_extra_manifest.py 自动生成：往 invoices/extra/ 传文件或改 invoices/extra-sheets.json 后 GitHub Actions 会自动更新它。\n"
        "const invoiceListExtra = " + json.dumps(manifest, ensure_ascii=False, indent=1) + ";\n"
    )
    open(MANIFEST, "w", encoding="utf-8").write(out)
    assigned = sum(1 for e in manifest if e.get("sheet"))
    print(f"kept {len(kept)}, added {len(new_entries)}, removed {len(existing) - len(kept)} -> total {len(manifest)} (assigned {assigned}, unassigned {len(manifest) - assigned})")


if __name__ == "__main__":
    main()
