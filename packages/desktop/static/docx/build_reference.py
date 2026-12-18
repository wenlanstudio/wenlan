"""build_reference.py — FormatSpec JSON → pandoc reference.docx。

用法：
    python build_reference.py --format format.json --base reference.docx --out reference-built.docx

--base 是 pandoc 默认参考文档（`pandoc --print-default-data-file reference.docx`
现场导出，不随包内置——避免分发 pandoc 的 GPL 资产），只改它的 styles.xml，
内容 pandoc 会忽略。页面几何（w:pgMar 等）由 finish_docx.py 在分节后统一写，
避免两个脚本各写一遍。样式名全部用 pandoc 官方 styleId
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
    # pandoc 默认模板有 Bibliography，但 w:pPr 是空的——继承 Normal 的
    # 首行缩进会让参考文献变成「正缩进」，必须在样式里显式钉成悬挂。
    "bibliography": ["Bibliography"],
    # 关键词段没有官方 styleId；finish_docx.py 按固定前缀在段落上直接修正，
    # 这里只把 slot 的字号/行距写进一个补建的 Keyword 样式供 Word 侧查看。
    "keyword": ["Keyword"],
}

# 默认 reference.docx 缺、但 pandoc 认得的官方样式——允许在模板里补建。
# 不是自造名词：SourceCode 就是 pandoc 导出代码块时写的 styleId。
CREATE_IF_MISSING = {"Source Code", "Keyword"}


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


def _ch_to_twips(value, font_size_pt=12.0):
    """'2ch' → 字符宽换算成 twips：2 × 12pt × 20 = 480（1pt = 20 twips）。"""
    m = re.fullmatch(r"([\d.]+)ch", str(value).strip(), re.I)
    if not m:
        return None
    try:
        return int(round(float(m.group(1)) * float(font_size_pt) * 20))
    except (TypeError, ValueError):
        return None


# OOXML pPr 子元素顺序（子集）：tabs 必须排在 spacing/ind/jc 之前，乱序写
# Word 有时容错、有时直接报「内容有问题」。现有属性顺序本来正确，新增
# w:tabs 后统一走这个有序插入口。
_PPR_ORDER = (
    "pStyle", "keepNext", "keepLines", "pageBreakBefore", "framePr",
    "widowControl", "numPr", "suppressLineNumbers", "pBdr", "shd", "tabs",
    "suppressAutoHyphens", "kinsoku", "wordWrap", "overflowPunct",
    "topLinePunct", "autoSpaceDE", "autoSpaceDN", "bidi", "adjustRightInd",
    "snapToGrid", "spacing", "ind", "contextualSpacing", "mirrorIndents",
    "suppressOverlap", "jc", "textDirection", "textAlignment",
    "textboxTightWrap", "outlineLvl", "divId", "cnfStyle", "rPr", "sectPr",
    "pPrChange",
)


def _ppr_child(ppr, tag):
    """按 pPr schema 顺序取/插子元素。"""
    el = ppr.find(qn(tag))
    if el is not None:
        return el
    el = ppr.makeelement(qn(tag), {})
    local = tag.split(":")[1]
    idx = _PPR_ORDER.index(local) if local in _PPR_ORDER else len(_PPR_ORDER)
    for child in list(ppr):
        clocal = child.tag.split("}")[1]
        cidx = _PPR_ORDER.index(clocal) if clocal in _PPR_ORDER else len(_PPR_ORDER)
        if cidx > idx:
            child.addprevious(el)
            return el
    ppr.append(el)
    return el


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


def apply_style(style_el, props, default_latin=None):
    """把一个 slot 的 CSS 属性字典写进 w:style 的 rPr/pPr。

    `default_latin` 取自 spec 的 body 西文字体：标题只声明了中文字体（SimHei）
    时，西文槽要显式用它，而不是留在 pandoc 主题的 asciiTheme 上。本科论文
    的英文/数字按惯例走 Times New Roman，中文才用黑体/宋体。
    """
    rpr = style_el.get_or_add_rPr()
    ppr = style_el.get_or_add_pPr()

    # 字体：font-family 列表首项 → ascii/hAnsi，首项中文 → eastAsia。
    family = props.get("font-family", "")
    fonts = [f.strip() for f in family.split(",") if f.strip()]
    if fonts or default_latin:
        rf = _rpr_child(rpr, "w:rFonts")
        cjk = next((f for f in fonts if _is_cjk_name(f)), None)
        latin = next((f for f in fonts if not _is_cjk_name(f)), None)
        if not latin and default_latin:
            latin = default_latin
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

    # 正文体：pandoc 默认 Caption 是斜体，论文图题/表题要正体。写 normal 就
    # 显式删掉 w:i/w:iCs（只删不加，避免给本来就正的样式凭空补属性）。
    if str(props.get("font-style", "")).strip().lower() == "normal":
        for tag in ("w:i", "w:iCs"):
            el = rpr.find(qn(tag))
            if el is not None:
                rpr.remove(el)

    size_pt = 12.0
    m_size = re.fullmatch(r"([\d.]+)pt", str(props.get("font-size", "")).strip(), re.I)
    if m_size:
        size_pt = float(m_size.group(1))

    if "line-height" in props:
        m = re.fullmatch(r"([\d.]+)", str(props["line-height"]).strip())
        if m:
            spacing = _ppr_child(ppr, "w:spacing")
            spacing.set(qn("w:line"), str(int(round(float(m.group(1)) * 240))))
            spacing.set(qn("w:lineRule"), "auto")

    indent = _ch_to_100ths(props.get("text-indent")) if "text-indent" in props else None
    if indent is not None:
        _ppr_child(ppr, "w:ind").set(qn("w:firstLineChars"), str(indent))

    # 悬挂缩进：CSL 已给出 [n] + 制表符，这里补反向缩进与制表位，让内容对齐。
    # firstLineChars=0 必须保留（覆盖 Normal 继承的首行缩进），hanging 与之
    # 并存时 Word 以 hanging 为准。
    if "hanging" in props:
        hang = _ch_to_twips(props["hanging"], size_pt)
        if hang is not None:
            ind = _ppr_child(ppr, "w:ind")
            ind.set(qn("w:left"), str(hang))
            ind.set(qn("w:hanging"), str(hang))
            ind.set(qn("w:firstLineChars"), "0")
            ind.set(qn("w:firstLine"), "0")

    if "tab-stop" in props:
        pos = _ch_to_twips(props["tab-stop"], size_pt)
        if pos is not None:
            tabs = _ppr_child(ppr, "w:tabs")
            for old in tabs.findall(qn("w:tab")):
                tabs.remove(old)
            tab = tabs.makeelement(qn("w:tab"), {})
            tab.set(qn("w:val"), "left")
            tab.set(qn("w:pos"), str(pos))
            tabs.append(tab)

    align = str(props.get("text-align", "")).strip()
    if align == "justify" and style_el.get(qn("w:styleId")) == "Normal":
        # Word 坑：Normal 样式同时带 w:jc=justify 与 w:ind firstLineChars 会让
        # 部分 Word 版本直接判「文件损坏」拒开。正文两端对齐改在 finish_docx.py
        # 逐段落写 w:jc（段落级不受此限制）；样式级只保留其它对齐值。
        pass
    elif align in ("center", "left", "right", "justify"):
        _ppr_child(ppr, "w:jc").set(qn("w:val"), align)

    # 段前段后：'24pt 0 18pt' → before=480 after=360（CSS margin 四值取上下）
    margin = props.get("margin", "")
    parts = str(margin).split()
    if len(parts) == 3:
        before, after = _pt_to_half_points(parts[0]), _pt_to_half_points(parts[2])
        spacing = _ppr_child(ppr, "w:spacing")
        if before is not None:
            spacing.set(qn("w:before"), str(before))
        if after is not None:
            spacing.set(qn("w:after"), str(after))

    # 表格铺满版心：pct 单位以 1/50 百分比计，5000 = 100%。tblW 排在
    # tblBorders 之前，apply_style 先于 apply_table_borders 调用，顺序天然正确。
    if str(props.get("width", "")).strip() == "100%":
        tbl_w = _get_or_add(_get_or_add(style_el, "w:tblPr"), "w:tblW")
        tbl_w.set(qn("w:type"), "pct")
        tbl_w.set(qn("w:w"), "5000")


def apply_cell_font(style_el, props):
    """给 pandoc 简单表格的单元格段落样式 Compact 套字号/字体。

    pandoc 把 pipe 表格的单元格写成 Compact 段落（basedOn BodyText→Normal），
    字号继承自正文 12pt；Table 样式只管表格边框/宽度，管不到单元格文字。
    这里只写字号与字体，绝不碰边框/宽度（那是 Table 样式的事）。
    """
    rpr = style_el.get_or_add_rPr()
    size = _pt_to_half_points(props.get("font-size")) if "font-size" in props else None
    if size is not None:
        _rpr_child(rpr, "w:sz").set(qn("w:val"), str(size))
        _rpr_child(rpr, "w:szCs").set(qn("w:val"), str(size))
    family = props.get("font-family", "")
    fonts = [f.strip() for f in family.split(",") if f.strip()]
    if fonts:
        rf = _rpr_child(rpr, "w:rFonts")
        cjk = next((f for f in fonts if _is_cjk_name(f)), None)
        latin = next((f for f in fonts if not _is_cjk_name(f)), None)
        if latin:
            rf.set(qn("w:ascii"), latin)
            rf.set(qn("w:hAnsi"), latin)
            rf.attrib.pop(qn("w:asciiTheme"), None)
            rf.attrib.pop(qn("w:hAnsiTheme"), None)
        if cjk:
            rf.set(qn("w:eastAsia"), cjk)
            rf.attrib.pop(qn("w:eastAsiaTheme"), None)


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
    body_family = (styles.get("body") or {}).get("font-family", "")
    default_latin = next(
        (f.strip() for f in body_family.split(",") if f.strip() and not _is_cjk_name(f.strip())),
        None
    )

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
            apply_style(style_el, props, default_latin)
            if slot == "table":
                apply_table_borders(style_el, props)

    # 表格单元格字号：单独落到 Compact 段落样式，不走 SLOT_TO_STYLES
    # （那会给 Compact 附带表格边框/宽度，且 Caption 子样式链用不到）。
    cell_props = styles.get("table")
    if cell_props:
        compact = next(
            (s._element for s in doc.styles if s.name == "Compact" or s.style_id == "Compact"),
            None,
        )
        if compact is not None:
            apply_cell_font(compact, cell_props)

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
