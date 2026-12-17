"""build_reference.py — FormatSpec JSON → pandoc reference.docx。

用法：
    python build_reference.py --format format.json --base reference.docx --out reference-built.docx

--base 是 pandoc 默认参考文档（`pandoc --print-default-data-file reference.docx`
现场导出，不随包内置——避免分发 pandoc 的 GPL 资产），只改它的 styles.xml +
sectPr，内容 pandoc 会忽略。样式名全部用 pandoc 官方 styleId
（Normal / Heading1 / BlockText / SourceCode …），不自造。

FormatSpec JSON 形态见 renderer/src/util/formatSpec.ts：
    { "name": "thesis", "styles": { "body": {"font-size": "12pt", ...}, ... } }
"""

import argparse
import json
import re

from docx import Document
from docx.oxml.ns import qn

# 用样式「名」而非 styleId——python-docx 按 style_id 查找已废弃（1.2 起告警）。
# 名字是 pandoc/Word 本地化前的规范名，写进 styles.xml 时仍是对应 styleId。
# 一个 slot 可以对应多个官方样式：pandoc 的 docx writer 写图题用 Image Caption、
# 表题用 Table Caption，Caption 只是它们的父样式；只改 Caption 时 fm 的题注设置
# 看着生效（子样式继承了 pandoc 默认值），实际改字号/缩进完全不起作用。
SLOT_TO_STYLES = {
    "body": ["Normal"],
    "h1": ["Heading 1"],
    "h2": ["Heading 2"],
    "h3": ["Heading 3"],
    "h4": ["Heading 4"],
    "table": ["Table"],
    "caption": ["Caption", "Image Caption", "Table Caption"],
    # pandoc 默认 reference.docx 里引用块样式叫 Block Text，没有 Quote——
    # 写 Quote 会被跳过，docx 引用块拿不到 thesis 样式。
    "blockquote": ["Block Text"],
    # Source Code 是 pandoc docx writer 的官方 styleId（导出时才生成），
    # 默认 reference.docx 里没有；要在模板里补建，字体字号才落得了地。
    "code": ["Source Code"],
}

# 默认 reference.docx 缺、但 pandoc 认得的官方样式——允许在模板里补建。
# 不是自造名词：SourceCode 就是 pandoc 导出代码块时写的 styleId。
CREATE_IF_MISSING = {"Source Code"}


def _get_or_add(parent, tag):
    el = parent.find(qn(tag))
    if el is None:
        el = parent.makeelement(qn(tag), {})
        parent.append(el)
    return el


def _pt_to_half_points(value):
    """'12pt' → 24；'10.5pt' → 21。非 pt 值原样返回。"""
    m = re.fullmatch(r"([\d.]+)pt", str(value).strip(), re.I)
    return int(round(float(m.group(1)) * 2)) if m else None


def _ch_to_100ths(value):
    """'2ch' → 200（百分之一字符）；'0' → 0。非 ch 值返回 None。"""
    s = str(value).strip()
    if s == "0":
        return 0
    m = re.fullmatch(r"([\d.]+)ch", s, re.I)
    return int(round(float(m.group(1)) * 100)) if m else None


def _pt_to_eighths(value):
    """CSS 简写 '1.5pt solid #000' → 12、'0.75pt' → 6（w:sz 单位是 1/8 pt）。"""
    m = re.match(r"^\s*([\d.]+)pt\b", str(value), re.I)
    return int(round(float(m.group(1)) * 8)) if m else None


def apply_table_borders(style_el, props):
    """三线表：顶线/底线用 border-top，栏目线用 border-bottom，竖线全关。

    CSS 的 `border-top: 1.5pt` / `border-bottom: 0.75pt` 是按「表头上下线」
    写的（见 thesis.theme.css）；docx 的 tblBorders 没有 insideH 的 CSS 对应，
    这里约定 bottom 同时落到表格底线和栏间线（insideH），与页视图一致。
    pandoc 会把样式里的 tblBorders 原样带进成品 styles.xml，表格实例继承它。
    """
    top = _pt_to_eighths(props.get("border-top", "")) if "border-top" in props else None
    inner = _pt_to_eighths(props.get("border-bottom", "")) if "border-bottom" in props else None
    if top is None and inner is None:
        return
    tbl_pr = _get_or_add(style_el, "w:tblPr")
    borders = _get_or_add(tbl_pr, "w:tblBorders")
    # w:tblBorders 子元素有固定顺序，按 top/left/bottom/right/insideH/insideV 重建
    for side in ("top", "left", "bottom", "right", "insideH", "insideV"):
        child = borders.find(qn("w:" + side))
        if child is None:
            child = borders.makeelement(qn("w:" + side), {})
            borders.append(child)
        sz = top if side in ("top", "bottom") else inner if side == "insideH" else None
        if sz is None:
            child.set(qn("w:val"), "nil")
            child.attrib.pop(qn("w:sz"), None)
            child.attrib.pop(qn("w:color"), None)
        else:
            child.set(qn("w:val"), "single")
            child.set(qn("w:sz"), str(sz))
            child.set(qn("w:color"), "000000")


# OOXML rPr 子元素的模式顺序（子集，够用即可）；乱序写 Word 有时容错、有时直接当损坏。
_RPR_ORDER = (
    "rStyle", "rFonts", "b", "bCs", "i", "iCs", "caps", "smallCaps", "strike",
    "dstrike", "outline", "shadow", "emboss", "imprint", "noProof", "snapToGrid",
    "vanish", "webHidden", "color", "spacing", "w", "kern", "position", "sz",
    "szCs", "highlight", "u", "effect", "bdr", "shd", "fitText", "vertAlign",
    "rtl", "cs", "em", "lang", "eastAsianLayout", "specVanish", "oMath",
)


def _rpr_child(rpr, tag):
    """按 rPr 模式顺序取/插子元素（不会把 w:color 追加到 w:sz 后面）。"""
    el = rpr.find(qn(tag))
    if el is not None:
        return el
    el = rpr.makeelement(qn(tag), {})
    local = tag.split(":")[1]
    idx = _RPR_ORDER.index(local) if local in _RPR_ORDER else len(_RPR_ORDER)
    for child in list(rpr):
        clocal = child.tag.split("}")[1]
        cidx = _RPR_ORDER.index(clocal) if clocal in _RPR_ORDER else len(_RPR_ORDER)
        if cidx > idx:
            child.addprevious(el)
            return el
    rpr.append(el)
    return el


def apply_style(style_el, props):
    """把一个 slot 的 CSS 属性字典写进 w:style 的 rPr/pPr。"""
    rpr = style_el.get_or_add_rPr()
    ppr = style_el.get_or_add_pPr()

    # 字体：font-family 列表首项 → ascii/hAnsi，首项中文 → eastAsia。
    family = props.get("font-family", "")
    fonts = [f.strip() for f in family.split(",") if f.strip()]
    if fonts:
        rf = _rpr_child(rpr, "w:rFonts")
        cjk = next((f for f in fonts if _is_cjk_name(f)), None)
        latin = next((f for f in fonts if not _is_cjk_name(f)), None)
        # 只有 CJK 字体（如标题 SimHei）时，西文槽不显式设值——保留 pandoc
        # 默认主题的 asciiTheme，否则西文也被画成黑体（西文没有黑体字面）。
        if latin:
            rf.set(qn("w:ascii"), latin)
            rf.set(qn("w:hAnsi"), latin)
            rf.attrib.pop(qn("w:asciiTheme"), None)
            rf.attrib.pop(qn("w:hAnsiTheme"), None)
        if cjk:
            rf.set(qn("w:eastAsia"), cjk)
            rf.attrib.pop(qn("w:eastAsiaTheme"), None)
        rf.attrib.pop(qn("w:cstheme"), None)

    # 颜色：写了 color 就落到 w:color；没写就删掉 pandoc 默认模板带进来的主题色
    # （h1/h2 默认是强调蓝 accent1），让标题继承正文黑——论文标题不该是蓝的。
    if "color" in props:
        hexv = str(props["color"]).strip().lstrip("#")
        if re.fullmatch(r"[0-9A-Fa-f]{3}", hexv):
            hexv = "".join(c * 2 for c in hexv)
        if re.fullmatch(r"[0-9A-Fa-f]{6}", hexv):
            color_el = _rpr_child(rpr, "w:color")
            color_el.set(qn("w:val"), hexv.upper())
            for attr in ("themeColor", "themeShade", "themeTint"):
                color_el.attrib.pop(qn("w:" + attr), None)
    else:
        stale = rpr.find(qn("w:color"))
        if stale is not None:
            rpr.remove(stale)

    size = _pt_to_half_points(props.get("font-size")) if "font-size" in props else None
    if size is not None:
        _rpr_child(rpr, "w:sz").set(qn("w:val"), str(size))
        _rpr_child(rpr, "w:szCs").set(qn("w:val"), str(size))

    if "font-weight" in props and str(props["font-weight"]).lower() in ("bold", "700"):
        _rpr_child(rpr, "w:b")

    if "line-height" in props:
        m = re.fullmatch(r"([\d.]+)", str(props["line-height"]).strip())
        if m:
            spacing = _get_or_add(ppr, "w:spacing")
            spacing.set(qn("w:line"), str(int(round(float(m.group(1)) * 240))))
            spacing.set(qn("w:lineRule"), "auto")

    indent = _ch_to_100ths(props.get("text-indent")) if "text-indent" in props else None
    if indent is not None:
        _get_or_add(ppr, "w:ind").set(qn("w:firstLineChars"), str(indent))

    align = str(props.get("text-align", "")).strip()
    if align in ("center", "left", "right", "justify"):
        _get_or_add(ppr, "w:jc").set(qn("w:val"), align)

    # 段前段后：'24pt 0 18pt' → before=480 after=360（CSS margin 四值取上下）
    margin = props.get("margin", "")
    parts = str(margin).split()
    if len(parts) == 3:
        before, after = _pt_to_half_points(parts[0]), _pt_to_half_points(parts[2])
        if before is not None:
            _get_or_add(ppr, "w:spacing").set(qn("w:before"), str(before))
        if after is not None:
            _get_or_add(ppr, "w:spacing").set(qn("w:after"), str(after))


def _is_cjk_name(name):
    """字体名里的 CJK 关键词。未在名单里的按西文处理（Times New Roman 等）。"""
    upper = name.lower()
    return any(k in upper for k in ("simsun", "simhei", "songti", "heiti", "sthei", "cjk", "yahei", "kai", "fangsong", "宋", "黑", "楷"))


def clean_toc_heading(doc):
    """目录标题（TOC Heading 样式）回归 h1 观感：pandoc 默认模板给它盖了
    accent1 蓝、取消加粗、主题字体。清掉这些覆盖，让它纯粹继承 Heading 1
    （黑体三号居中——h1 预设改了什么，目录标题跟着变）。"""
    style_el = next(
        (s._element for s in doc.styles if s.name == "TOC Heading" or s.style_id == "TOCHeading"),
        None,
    )
    if style_el is None:
        return
    rpr = style_el.find(qn("w:rPr"))
    if rpr is None:
        return
    for tag in ("w:color", "w:b", "w:bCs", "w:rFonts"):
        el = rpr.find(qn(tag))
        if el is not None:
            rpr.remove(el)


def build_reference(format_path, base_path, out_path):
    with open(format_path, "r", encoding="utf-8") as fh:
        spec = json.load(fh)
    styles = spec.get("styles", {})

    doc = Document(base_path)
    for slot, style_names in SLOT_TO_STYLES.items():
        props = styles.get(slot)
        if not props:
            continue
        for style_name in style_names:
            # 按样式名遍历而非 styles[key]——后者在 1.2 对 style_id 查找告警，
            # 且 Normal 这类 name==styleId 的样式走索引也会被判为 deprecated。
            style_el = next(
                (s._element for s in doc.styles if s.name == style_name or s.style_id == style_name),
                None,
            )
            if style_el is None:
                if style_name in CREATE_IF_MISSING:
                    from docx.enum.style import WD_STYLE_TYPE

                    style_el = doc.styles.add_style(style_name, WD_STYLE_TYPE.PARAGRAPH)._element
                else:
                    # 默认 reference.docx 没这个样式则跳过，不自造样式名
                    continue
            apply_style(style_el, props)
            if slot == "table":
                apply_table_borders(style_el, props)

    clean_toc_heading(doc)
    doc.save(out_path)
    return out_path


def main():
    parser = argparse.ArgumentParser(description="FormatSpec JSON → pandoc reference.docx")
    parser.add_argument("--format", required=True, help="FormatSpec JSON 文件")
    parser.add_argument("--base", required=True, help="pandoc 默认 reference.docx")
    parser.add_argument("--out", required=True, help="输出 reference.docx")
    args = parser.parse_args()
    print("[build] reference.docx:", build_reference(args.format, args.base, args.out))


if __name__ == "__main__":
    main()
