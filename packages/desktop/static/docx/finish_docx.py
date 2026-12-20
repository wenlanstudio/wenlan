r"""finish_docx.py — pandoc 产出的论文 docx 收尾（分节页码 / 目录位置 / 封面字段 / 域更新）。

用法：
    python finish_docx.py --docx out.docx --format format.json

只在声明了 `format` 的 docx 导出链上跑（pandoc 输出后原地改）。pandoc 只管样式、
不管版式结构，这里补齐中国本科论文的硬规范：

1. 分节页码：封面单独一节不编页码；摘要 / Abstract / 目录一节用罗马数字（i 起）；
   正文一节用阿拉伯数字从 1 重新起算。每节页脚居中 PAGE 域（奇偶页都写）。
2. 目录：pandoc 的 TOC 控件默认插在封面与摘要之间、标题是英文 Table of Contents；
   挪到正文第一页之前，标题改「目　录」。TOC 域加 \b 书签把收录范围圈在正文，
   题目/摘要/Abstract 不混进目录（\o "1-3" 按标题样式收，实例 outlineLvl 无效）。
3. 封面学校字段：format.json 的 `cover` 块——`school` 置顶成校名大字，其余按
   COVER_LABELS 译成「标签：值」排在作者与日期之间（键序 = 文档里的声明序）。
4. 一级标题另起一页（章节起始页）；settings.xml 写 w:updateFields，让 Word 打开
   时刷新目录域（pandoc 只写空的 TOC 域，不更新就是一片空白）。
5. `alternate-header` 开启时按论文规范排版：正文每章一个 oddPage 分节符，章标题
   落在奇数页，章末为奇数页时 Word 自动补一张偶数空白页；奇数页（章首页）页眉
   是论文题目，偶数页页眉是 STYLEREF 章名；页码全节连续、阿拉伯从 1 起。

节边界识别全凭内容约定（与 samples/AUTHORING-SPEC.md 一致）：
- 封面 = 文档开头 Title/Subtitle/Author/Date 这几段（有内容在首个一级标题之前）；
- 正文起点 = 第一个带编号的一级标题（--number-sections 给编号标题加「1\t绪论」）；
  摘要 / Abstract / 参考文献 / 致谢写 `{.unnumbered}`，不带编号，归前置/后置部分。
"""

import argparse
import copy
import json
import re

from docx import Document
from docx.enum.style import WD_STYLE_TYPE
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_LINE_SPACING
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt
from docx.text.paragraph import Paragraph

HEADING1_STYLES = {"Heading1", "Heading 1"}
HEADING2_STYLES = {"Heading2", "Heading 2"}
NUMBERED_HEADING = re.compile(r"^\s*\d+(?:\.\d+)*[\s\u3000]")
# 「# 题目 / ## 第1章」模板的章在 h2，且手写章号（第1章）不走 pandoc 自动编号。
CHAPTER_HEADING = re.compile(
    r"^\s*(?:第\s*\d+\s*章|第[一二三四五六七八九十百]+章|\d+[\s\u3000])"
)
STRUCTURAL_HEAD = re.compile(r"^\s*(?:摘\s*要|Abstract|参考文献|致\s*谢|目\s*录|附\s*录)")
CAPTION_RE = re.compile(
    r"^(?:(?:图|表)\s*\d+(?:[.\-－—]\d+)*[\s\u3000]|"
    r"(?:Figure|Table)\s+\d+(?:[.:]\d+)*[\s\u3000])"
)
TOC_TITLE = "目　录"
# TOC 域 \b 开关用的书签名：把目录收录范围圈在正文（排除封面/摘要/Abstract）。
BODY_RANGE_BOOKMARK = "WenlanBodyRange"

COVER_LABELS = {
    "college": "学院",
    "major": "专业",
    "class": "班级",
    "student-id": "学号",
    "advisor": "指导教师",
}

# sectPr 子元素的 schema 顺序（插入 pgSz/pgMar 用；多值类只列首个位置即可）
_SECTPR_ORDER = (
    "headerReference", "footerReference", "footnotePr", "endnotePr", "type",
    "pgSz", "pgMar", "paperSrc", "pgBorders", "lnNumType", "pgNumType", "cols",
    "formProt", "vAlign", "noEndnote", "titlePg", "textDirection", "bidi",
    "rtlGutter", "docGrid", "printerSettings", "sectPrChange",
)
# 纸型（twips）：A4 210×297mm；Letter 8.5×11in
PAGE_SIZES = {"a4": ("11906", "16838"), "letter": ("12240", "15840")}

# 1cm = 1440/2.54 twips ≈ 567；裸数字按 twips 原样收。
_LENGTH_UNITS = {"cm": 1440.0 / 2.54, "mm": 144.0 / 2.54, "pt": 20.0, "in": 1440.0}


def _length_to_twips(value):
    """'2.5cm' / '25mm' / '36pt' / '1in' / '1417' → twips；不认识返回 None。"""
    s = str(value).strip().lower()
    m = re.fullmatch(r"([\d.]+)\s*(cm|mm|pt|in)?", s)
    if not m:
        return None
    n = float(m.group(1))
    if m.group(2):
        n *= _LENGTH_UNITS[m.group(2)]
    return int(round(n))


def _font_size_pt(value):
    """'10.5pt' → 10.5；不认识返回 None。"""
    match = re.fullmatch(r"([\d.]+)\s*pt", str(value).strip(), re.I)
    return float(match.group(1)) if match else None


def _ch_to_twips(value, font_size_pt):
    """'2ch' → 字符宽对应的 twips（参考文献悬挂/制表位用）。"""
    m = re.fullmatch(r"([\d.]+)ch", str(value).strip(), re.I)
    if not m:
        return None
    return int(round(float(m.group(1)) * float(font_size_pt) * 20))


def _sectpr_child(sect_pr, tag):
    el = sect_pr.find(qn(tag))
    if el is not None:
        return el
    el = OxmlElement(tag)
    local = tag.split(":")[1]
    idx = _SECTPR_ORDER.index(local) if local in _SECTPR_ORDER else len(_SECTPR_ORDER)
    for child in list(sect_pr):
        clocal = child.tag.split("}")[1]
        cidx = _SECTPR_ORDER.index(clocal) if clocal in _SECTPR_ORDER else len(_SECTPR_ORDER)
        if cidx > idx:
            child.addprevious(el)
            return el
    sect_pr.append(el)
    return el


_PAGE_ATTRS = {
    "margin-top": "top",
    "margin-right": "right",
    "margin-bottom": "bottom",
    "margin-left": "left",
    "gutter": "gutter",
    "header-distance": "header",
    "footer-distance": "footer",
}


def _ensure_page_setup(sect_pr, paper, page=None):
    """pandoc 默认 reference.docx 的 sectPr 只有 footnotePr、没有纸型——不补的话
    Word 按默认 Letter 出纸。paper 决定 w:pgSz；format.page 的边距/装订线/页眉
    页脚距离写 w:pgMar（声明了就覆盖模板值，没声明用 Word 常规值兜底）。"""
    w, h = PAGE_SIZES.get((paper or "a4").lower(), PAGE_SIZES["a4"])
    if sect_pr.find(qn("w:pgSz")) is None:
        el = _sectpr_child(sect_pr, "w:pgSz")
        el.set(qn("w:w"), w)
        el.set(qn("w:h"), h)
    values = {
        "top": "1440", "right": "1800", "bottom": "1440", "left": "1800",
        "header": "709", "footer": "709", "gutter": "0",
    }
    if page:
        for key, attr in _PAGE_ATTRS.items():
            if key not in page:
                continue
            tw = _length_to_twips(page[key])
            if tw is not None:
                values[attr] = str(tw)
    mar = _sectpr_child(sect_pr, "w:pgMar")
    for key, value in values.items():
        mar.set(qn("w:" + key), value)


# sectPr 里排在 w:pgNumType 之后的元素（按 schema 顺序；pgNumType 要插在它们前面）
_SECTPR_AFTER_PGNUMTYPE = (
    "cols", "formProt", "vAlign", "noEndnote", "titlePg", "textDirection",
    "bidi", "rtlGutter", "docGrid", "printerSettings", "sectPrChange",
)
# settings.xml 里排在 w:updateFields 之后的元素（子集，够定位即可）
_SETTINGS_AFTER_UPDATE_FIELDS = (
    "hdrShapeDefaults", "footnotePr", "endnotePr", "compat", "docVars", "rsids",
    "mathPr", "attachedSchema", "themeFontLang", "clrSchemeMapping",
    "doNotIncludeSubdocsInStats", "doNotAutoCompressPictures", "forceUpgrade",
    "captions", "readModeInkLockDown", "smartTagType", "schemaLibrary",
    "shapeDefaults", "doNotEmbedSmartTags", "decimalSymbol", "listSeparator",
)


# ---------------------------------------------------------------------------
# 基础读取
# ---------------------------------------------------------------------------


def _style_id(p_el):
    ppr = p_el.find(qn("w:pPr"))
    if ppr is None:
        return None
    ps = ppr.find(qn("w:pStyle"))
    return ps.get(qn("w:val")) if ps is not None else None


def _text_of(el):
    r"""段落文本（w:tab 也算 \t——pandoc --number-sections 的标题是「1<tab>绪论」）。"""
    parts = []
    for node in el.iter():
        if node.tag == qn("w:t"):
            parts.append(node.text or "")
        elif node.tag == qn("w:tab"):
            parts.append("\t")
    return "".join(parts)


def _is_bookmark(el):
    return el.tag in (qn("w:bookmarkStart"), qn("w:bookmarkEnd"))


def _prev_p(el):
    """前一个兄弟里的 w:p（跳过书签、sdt、表格等非段落块）。"""
    prev = el.getprevious()
    while prev is not None:
        if prev.tag == qn("w:p"):
            return prev
        prev = prev.getprevious()
    return None


def _prev_content(el):
    """前一个内容块（只跳书签；sdt / 表格 / 段落都算内容）。"""
    prev = el.getprevious()
    while prev is not None and _is_bookmark(prev):
        prev = prev.getprevious()
    return prev


def _insertion_anchor(el):
    r"""在 el 之前插入时，锚点要落在紧邻的 bookmarkStart 之前——否则书签会把
    插进来的内容圈进去，交叉引用（[@fig:x] 的 \h 链接）就指到了错误的位置。"""
    anchor = el
    prev = el.getprevious()
    while prev is not None and _is_bookmark(prev):
        anchor = prev
        prev = prev.getprevious()
    return anchor


# ---------------------------------------------------------------------------
# 分节
# ---------------------------------------------------------------------------


def _has_sectpr(p_el):
    ppr = p_el.find(qn("w:pPr"))
    return ppr is not None and ppr.find(qn("w:sectPr")) is not None


def _attach_sectpr(p_el, template):
    """把节属性副本挂进段落 pPr（该段即成为这一节的最后一段）。"""
    ppr = p_el.find(qn("w:pPr"))
    if ppr is None:
        ppr = OxmlElement("w:pPr")
        p_el.insert(0, ppr)
    ppr.append(copy.deepcopy(template))


def _break_paragraph(template):
    """独立的分节空段：用压缩到 1 磅的空段承载 sectPr。

    节属性不能挂在正文段落上——Word 会把带 sectPr 的段落末行当作「非末行」
    两端对齐，短行被撑成一字一空格（真机截图：1.3 末段「第7章总结…」散开）。
    独立空段既避免这个渲染 bug，又不会在章末多出可见空行。
    """
    p = OxmlElement("w:p")
    ppr = OxmlElement("w:pPr")
    spacing = OxmlElement("w:spacing")
    spacing.set(qn("w:before"), "0")
    spacing.set(qn("w:after"), "0")
    spacing.set(qn("w:line"), "1")
    spacing.set(qn("w:lineRule"), "exact")
    ppr.append(spacing)
    rpr = OxmlElement("w:rPr")
    for tag in ("w:sz", "w:szCs"):
        el = OxmlElement(tag)
        el.set(qn("w:val"), "2")
        rpr.append(el)
    ppr.append(rpr)
    ppr.append(copy.deepcopy(template))
    p.append(ppr)
    return p


def _find_toc(body):
    for sdt in body.findall(qn("w:sdt")):
        pr = sdt.find(qn("w:sdtPr"))
        if pr is None:
            continue
        obj = pr.find(qn("w:docPartObj"))
        if obj is None:
            continue
        gallery = obj.find(qn("w:docPartGallery"))
        if gallery is not None and gallery.get(qn("w:val")) == "Table of Contents":
            return sdt
    return None


def _localize_toc(toc, page_break=True):
    """把 pandoc 的英文目录标题换成「目　录」，并让目录另起一页
    （TOC 控件不是标题段，不会吃到章节的 pageBreakBefore）。"""
    for t in toc.iter(qn("w:t")):
        if t.text and "Table of Contents" in t.text:
            t.text = TOC_TITLE
    heading = next(
        (p for p in toc.iter(qn("w:p")) if _style_id(p) == "TOCHeading"),
        next(toc.iter(qn("w:p")), None),
    )
    if heading is not None and page_break:
        _page_break_before(heading)


def _set_page_numbering(sect_pr, fmt, start=None):
    """写节的页码格式与起始值；start=None 时省略 w:start（继承前一节编号）。"""
    for old in sect_pr.findall(qn("w:pgNumType")):
        sect_pr.remove(old)
    el = OxmlElement("w:pgNumType")
    el.set(qn("w:fmt"), fmt)
    if start is not None:
        el.set(qn("w:start"), str(start))
    for child in list(sect_pr):
        local = child.tag.split("}")[1]
        if local in _SECTPR_AFTER_PGNUMTYPE:
            child.addprevious(el)
            return
    sect_pr.append(el)


def _clear_refs(sect_pr, tag):
    """摘掉节的页眉/页脚引用，让该节不显示页眉页脚（也不继承上一节的内容）。

    OOXML 里没有 headerReference 的节会继承前一节；cover 是第一节，chain 到此
    为止。摘要 / 目录节都走这里，正文节再显式写自己的引用。
    """
    for ref in sect_pr.findall(qn(tag)):
        sect_pr.remove(ref)


def _as_bool(value, default=False):
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    return str(value).strip().lower() not in ("", "0", "false", "no", "off")


def _style_run(run, size_pt, east="SimSun", latin="Times New Roman", bold=False):
    run.font.size = Pt(size_pt)
    if bold:
        run.font.bold = True
    run.font.name = latin
    rf = run._r.get_or_add_rPr().get_or_add_rFonts()
    rf.set(qn("w:eastAsia"), east)


def _zero_first_line(paragraph):
    """清掉从 Normal 继承的首行缩进 2 字符（首行缩进是正文专属的）。"""
    ppr = paragraph._p.get_or_add_pPr()
    ind = ppr.get_or_add_ind()
    ind.set(qn("w:firstLineChars"), "0")
    ind.set(qn("w:firstLine"), "0")


def _set_footer_page_number(section, *, even=False):
    """该节取消链接到前一节，页脚居中放 PAGE 域（五号 Times New Roman）。

    `even=True` 写偶数页页脚：开启「奇偶页不同」后 Word 偶数页只认
    w:footerReference w:type="even"，不写就会整页没有页码。
    """
    footer = section.even_page_footer if even else section.footer
    footer.is_linked_to_previous = False
    paragraph = footer.paragraphs[0] if footer.paragraphs else footer.add_paragraph()
    for child in list(paragraph._p):
        if child.tag != qn("w:pPr"):
            paragraph._p.remove(child)
    _zero_first_line(paragraph)
    ppr = paragraph._p.get_or_add_pPr()
    jc = ppr.get_or_add_jc()
    jc.set(qn("w:val"), "center")

    def _run_with(child):
        run = paragraph.add_run()
        _style_run(run, 10.5)
        run._r.append(child)
        return run

    begin = OxmlElement("w:fldChar")
    begin.set(qn("w:fldCharType"), "begin")
    _run_with(begin)
    instr = OxmlElement("w:instrText")
    instr.set(qn("xml:space"), "preserve")
    instr.text = " PAGE "
    _run_with(instr)
    end = OxmlElement("w:fldChar")
    end.set(qn("w:fldCharType"), "end")
    _run_with(end)


def _set_header(section, text, *, even=False, styleref=False, prefix=""):
    """页眉：居中、五号宋体/TNR。

    `even=True` 写偶数页页眉（章标题 STYLEREF），否则写默认/奇数页页眉（题目）；
    `styleref=True` 用 STYLEREF 域自动带出当前章标题，章名改了 Word 会更新。
    封面节不调此函数，天然无页眉。
    """
    header = section.even_page_header if even else section.header
    header.is_linked_to_previous = False
    paragraph = header.paragraphs[0] if header.paragraphs else header.add_paragraph()
    for child in list(paragraph._p):
        if child.tag != qn("w:pPr"):
            paragraph._p.remove(child)
    _zero_first_line(paragraph)
    jc = paragraph._p.get_or_add_pPr().get_or_add_jc()
    jc.set(qn("w:val"), "center")

    if prefix:
        _style_run(paragraph.add_run(f"{prefix}　"), 10.5)

    if styleref:
        runs = [
            _styled_run_skeleton(paragraph),
            _styled_run_skeleton(paragraph),
            _styled_run_skeleton(paragraph),
            _styled_run_skeleton(paragraph)
        ]
        begin, instr, separate, end = runs
        fld = OxmlElement("w:fldChar")
        fld.set(qn("w:fldCharType"), "begin")
        begin._r.append(fld)
        code = OxmlElement("w:instrText")
        code.set(qn("xml:space"), "preserve")
        # 中文 Word 只认本地化样式名「标题 2」；写 Heading 2 会报
        # 「使用开始选项卡将 Heading 2 应用于要在此处显示的文字」。
        code.text = ' STYLEREF "标题 2" \\* MERGEFORMAT '
        instr._r.append(code)
        fld = OxmlElement("w:fldChar")
        fld.set(qn("w:fldCharType"), "separate")
        separate._r.append(fld)
        placeholder = OxmlElement("w:t")
        placeholder.text = "章名"
        separate._r.append(placeholder)
        fld = OxmlElement("w:fldChar")
        fld.set(qn("w:fldCharType"), "end")
        end._r.append(fld)
        return

    if text:
        _style_run(paragraph.add_run(str(text)), 10.5)


def _styled_run_skeleton(paragraph):
    """建一个已设五号字体的空 run，供页眉域结构填充。"""
    run = paragraph.add_run()
    _style_run(run, 10.5)
    return run


def _enable_even_odd_headers(doc):
    """settings.xml 打开「奇偶页不同」；与分节无关，别为页眉拆节。"""
    settings = doc.settings.element
    if settings.find(qn("w:evenAndOddHeaders")) is not None:
        return
    el = OxmlElement("w:evenAndOddHeaders")
    compat = settings.find(qn("w:compat"))
    if compat is not None:
        compat.addprevious(el)
    else:
        settings.append(el)


_KEYWORD_PREFIXES = ("关键词：", "关键词:", "Key words:", "Keywords:")


def _fix_keywords(doc):
    """关键词段：清首行缩进；中文标签落黑体（pandoc 只能出加粗的宋体）。"""
    for p in doc.paragraphs:
        if p._p.getparent() is not doc.element.body or not p.runs:
            continue
        first = (p.runs[0].text or "").strip()
        prefix = next((x for x in _KEYWORD_PREFIXES if first.startswith(x)), None)
        if not prefix:
            continue
        _zero_first_line(p)
        if prefix.startswith("关键"):
            rf = p.runs[0]._r.get_or_add_rPr().get_or_add_rFonts()
            rf.set(qn("w:eastAsia"), "SimHei")
            rf.set(qn("w:ascii"), "Times New Roman")
            rf.set(qn("w:hAnsi"), "Times New Roman")


def _bibliography_paragraphs(doc):
    """按「参考文献」标题定位文献段落。

    pandoc --citeproc 输出的文献条目样式是 BodyText（不是 Bibliography），只按
    样式名找会整段漏掉；这里以标题分节定位，直到下一个同级或更高级标题为止。
    """
    paragraphs = list(doc.paragraphs)
    titles = {"参考文献", "参考资料", "references", "bibliography"}
    start, level = None, None
    for i, para in enumerate(paragraphs):
        style_id = (_style_id(para._p) or "").replace(" ", "").lower()
        if not style_id.startswith("heading"):
            continue
        match = re.search(r"(\d+)$", style_id)
        this_level = int(match.group(1)) if match else 1
        text = re.sub(r"[\s\u3000]", "", _text_of(para._p)).lower()
        if text in titles:
            start, level = i + 1, this_level
            break
    if start is None:
        return [p for p in paragraphs if p.style is not None and p.style.style_id == "Bibliography"]
    found = []
    for para in paragraphs[start:]:
        style_id = (_style_id(para._p) or "").replace(" ", "").lower()
        if style_id.startswith("heading"):
            match = re.search(r"(\d+)$", style_id)
            this_level = int(match.group(1)) if match else 1
            if this_level <= level:
                break
        if para.text.strip():
            found.append(para)
    return found


def _fix_bibliography(doc, spec):
    """参考文献：段落级悬挂 + 制表位，兜住样式继承被 pandoc 重写的情况。"""
    bib = (spec.get("styles", {}).get("bibliography") or {})
    hang = _ch_to_twips(bib.get("hanging", "2ch"), 10.5)
    tab = _ch_to_twips(bib.get("tab-stop", "2ch"), 10.5)
    if hang is None:
        return
    for p in _bibliography_paragraphs(doc):
        ppr = p._p.get_or_add_pPr()
        ind = ppr.get_or_add_ind()
        ind.set(qn("w:left"), str(hang))
        ind.set(qn("w:hanging"), str(hang))
        ind.set(qn("w:firstLineChars"), "0")
        ind.set(qn("w:firstLine"), "0")
        if tab is not None:
            old = ppr.find(qn("w:tabs"))
            if old is not None:
                ppr.remove(old)
            tabs = OxmlElement("w:tabs")
            t = OxmlElement("w:tab")
            t.set(qn("w:val"), "left")
            t.set(qn("w:pos"), str(tab))
            tabs.append(t)
            # w:tabs 在 pPr schema 中排在 w:ind 之前
            ind.addprevious(tabs)


# ---------------------------------------------------------------------------
# 封面字段
# ---------------------------------------------------------------------------


def _apply_cover(doc, cover):
    if not cover:
        return
    by_style = {}
    for p in doc.paragraphs:
        if p._p.getparent() is not doc.element.body:
            continue
        sid = p.style.style_id if p.style is not None else None
        by_style.setdefault(sid, p)
    title_p = by_style.get("Title")
    if title_p is None:
        # 没写 title 就没有 pandoc 的封面块，封面字段无处可落
        return
    date_p = by_style.get("Date")

    school = cover.get("school")
    if school:
        p = title_p.insert_paragraph_before()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        _zero_first_line(p)
        p.paragraph_format.space_before = Pt(72)
        p.paragraph_format.space_after = Pt(24)
        _style_run(p.add_run(school), 22, east="SimHei", bold=True)

    fields = [(k, v) for k, v in cover.items() if k != "school" and v]
    if not fields:
        return
    anchor_el = (date_p or by_style.get("Author") or title_p)._p
    for key, value in fields:
        label = COVER_LABELS.get(key, key)
        if date_p is not None:
            p = date_p.insert_paragraph_before()
        else:
            new_p = OxmlElement("w:p")
            anchor_el.addnext(new_p)
            anchor_el = new_p
            p = Paragraph(new_p, (date_p or by_style.get("Author") or title_p)._parent)
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        _zero_first_line(p)
        p.paragraph_format.space_before = Pt(3)
        p.paragraph_format.space_after = Pt(3)
        p.paragraph_format.line_spacing = 1.5
        _style_run(p.add_run("%s：%s" % (label, value)), 14)


# ---------------------------------------------------------------------------
# settings.xml / 标题分页
# ---------------------------------------------------------------------------


def _chapter_page_breaks(doc):
    """章标题另起一页：用分页属性，不用分节符。

    分节符会把页码/页眉重新切段，正文页码连续性更难维护；Word 的页眉
    「奇偶页不同」是 settings.xml 的独立开关，也不需要按章分节。
    """
    chapter_styles = {"Heading1", "Heading 1", "Heading2", "Heading 2"}
    for para in doc.paragraphs:
        # 节首标题（如独占封面节的题目）已由分节符换页，再叠 pageBreakBefore
        # 会多出一个空白页。
        if _style_id(para._p) in chapter_styles and not _starts_section(para._p):
            para.paragraph_format.page_break_before = True


def _fit_tables(doc):
    """把 pandoc 写的表格实例铺满版心。

    根因：build_reference.py 只在 Table 样式上写了 tblW=pct 5000，但 pandoc
    在 document.xml 的每个表格实例上直接写 `<w:tblW w:type="auto" w:w="0"/>`
    ——实例值覆盖样式值，Word 按内容宽画表，中文被挤成窄列、词被拆行。
    这里按 sectPr 的 pgSz / pgMar 算出可用宽度（减左右边距与装订线），
    把每个实例的 tblW 改成 pct 5000，并按列数均分 gridCol。
    """
    body = doc.element.body
    sect_pr = body.find(qn("w:sectPr"))
    if sect_pr is None:
        return
    pg_sz = sect_pr.find(qn("w:pgSz"))
    pg_mar = sect_pr.find(qn("w:pgMar"))
    if pg_sz is None or pg_mar is None:
        return
    try:
        page_w = int(pg_sz.get(qn("w:w")))
        left = int(pg_mar.get(qn("w:left")))
        right = int(pg_mar.get(qn("w:right")))
        gutter = int(pg_mar.get(qn("w:gutter"), "0"))
    except (TypeError, ValueError):
        return
    usable = page_w - left - right - gutter
    if usable <= 0:
        return

    for tbl in body.iter(qn("w:tbl")):
        tbl_pr = tbl.find(qn("w:tblPr"))
        if tbl_pr is None:
            continue
        # 实例 tblW：pct 5000 = 100% 版心宽（覆盖 pandoc 的 auto/0）
        tw = tbl_pr.find(qn("w:tblW"))
        if tw is None:
            tw = OxmlElement("w:tblW")
            tbl_pr.insert(0, tw)
        tw.set(qn("w:type"), "pct")
        tw.set(qn("w:w"), "5000")
        # 固定布局：pandoc 默认 autofit，Word 会按内容宽重算、忽略 gridCol
        # （表格于是缩成窄条）。tblLayout 在 tblPr 里排在 tblBorders 后、
        # tblCellMar 前，按 schema 顺序插。
        layout = tbl_pr.find(qn("w:tblLayout"))
        if layout is None:
            layout = OxmlElement("w:tblLayout")
            anchor = None
            for tag in ("w:tblCellMar", "w:tblLook", "w:tblCaption"):
                anchor = tbl_pr.find(qn(tag))
                if anchor is not None:
                    break
            if anchor is not None:
                anchor.addprevious(layout)
            else:
                tbl_pr.append(layout)
        layout.set(qn("w:type"), "fixed")

        # 表格整体水平居中：tblPr/w:jc=center（schema 顺序排在 tblW 之后）。
        # 表格虽是 pct 5000 铺满版心，显式居中仍写入，符合论文规格。
        jc = tbl_pr.find(qn("w:jc"))
        if jc is None:
            jc = OxmlElement("w:jc")
            tw.addnext(jc)
        jc.set(qn("w:val"), "center")

        # 逐行处理：行高 0.6cm、单元格单倍行距；表头行额外加粗文字 +
        # 加粗下框线（三线表的「栏目线」要和顶/底线同粗 1.5pt）。
        # 表头行靠 pandoc 写的 w:tblHeader 标记判定，不靠行序号假定。
        for tr in tbl.findall(qn("w:tr")):
            tr_pr = tr.find(qn("w:trPr"))
            is_header = tr_pr is not None and tr_pr.find(qn("w:tblHeader")) is not None

            # 行高 0.6cm ≈ 340 twips；atLeast 让内容折行时自动撑开，避免裁字。
            if tr_pr is None:
                tr_pr = OxmlElement("w:trPr")
                tr.insert(0, tr_pr)
            tr_h = tr_pr.find(qn("w:trHeight"))
            if tr_h is None:
                tr_h = OxmlElement("w:trHeight")
                hdr = tr_pr.find(qn("w:tblHeader"))
                if hdr is not None:
                    hdr.addprevious(tr_h)  # trHeight 排在 tblHeader 之前
                else:
                    tr_pr.append(tr_h)
            tr_h.set(qn("w:val"), "340")
            tr_h.set(qn("w:hRule"), "atLeast")

            for tc in tr.findall(qn("w:tc")):
                if is_header:
                    # 表头单元格下框线加粗到 1.5pt（sz=12），覆盖继承的
                    # insideH 0.75pt；只写 bottom，其余边继承 tblBorders。
                    tc_pr = tc.find(qn("w:tcPr"))
                    if tc_pr is None:
                        tc_pr = OxmlElement("w:tcPr")
                        tc.insert(0, tc_pr)
                    tcb = tc_pr.find(qn("w:tcBorders"))
                    if tcb is None:
                        tcb = OxmlElement("w:tcBorders")
                        tcw = tc_pr.find(qn("w:tcW"))
                        if tcw is not None:
                            tcw.addnext(tcb)
                        else:
                            tc_pr.insert(0, tcb)
                    bottom = tcb.find(qn("w:bottom"))
                    if bottom is None:
                        bottom = OxmlElement("w:bottom")
                        tcb.append(bottom)
                    bottom.set(qn("w:val"), "single")
                    bottom.set(qn("w:sz"), "12")
                    bottom.set(qn("w:space"), "0")
                    bottom.set(qn("w:color"), "000000")
                # 单元格垂直居中（w:vAlign 在 tcPr 里排在 hideMark 之前）
                tc_pr = tc.find(qn("w:tcPr"))
                if tc_pr is None:
                    tc_pr = OxmlElement("w:tcPr")
                    tc.insert(0, tc_pr)
                v_align = tc_pr.find(qn("w:vAlign"))
                if v_align is None:
                    v_align = OxmlElement("w:vAlign")
                    hide = tc_pr.find(qn("w:hideMark"))
                    if hide is not None:
                        hide.addprevious(v_align)
                    else:
                        tc_pr.append(v_align)
                v_align.set(qn("w:val"), "center")

                # 单元格段落：水平居中、零首行缩进、单倍行距；表头文字加粗。
                # 首行缩进不清会吃掉居中，正文 Normal 的 2 字符缩进不能继承进来。
                for p_el in tc.findall(qn("w:p")):
                    para = Paragraph(p_el, doc)
                    para.paragraph_format.line_spacing = 1.0
                    para.alignment = WD_ALIGN_PARAGRAPH.CENTER
                    _zero_first_line(para)
                    if is_header:
                        for run in para.runs:
                            run.bold = True

        # gridCol 均分：列数从 tblGrid 读，至少一列才改
        grid = tbl.find(qn("w:tblGrid"))
        if grid is None:
            continue
        cols = grid.findall(qn("w:gridCol"))
        if not cols:
            continue
        each = usable // len(cols)
        for col in cols:
            col.set(qn("w:w"), str(each))


def _justify_body(doc):
    """正文段落两端对齐（样式级坑的绕行）。

    Normal 样式不能写 w:jc=justify（与 firstLineChars 同现会让部分 Word 判损坏），
    因此在 finish 阶段按段落写：只处理继承 Normal/BodyText 的普通正文段，
    跳过标题/题注/页眉页脚/参考文献/关键词/表格内段落（它们有各自的对齐）。
    """
    skip_styles = {
        "Title", "Subtitle", "Heading1", "Heading 1", "Heading2", "Heading 2",
        "Heading3", "Heading 3", "Heading4", "Heading 4", "Caption",
        "ImageCaption", "TableCaption", "Bibliography", "Keyword", "Compact",
        "TOC1", "TOC2", "TOC3", "TOCHeading", "Header", "Footer",
        # 代码块两端对齐会把每个空格撑开，整段字母散成一行一字
        "SourceCode", "CodeBlock", "PreformattedText", "Verbatim",
    }
    for para in doc.paragraphs:
        if _style_id(para._p) in skip_styles:
            continue
        para.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY


def _spec_font_pair(spec):
    """从 format.body.font-family 拆出（西文, 中文）；与 build_reference 同口径。"""
    family = ((spec.get("styles") or {}).get("body") or {}).get("font-family", "")
    fonts = [f.strip() for f in family.split(",") if f.strip()]
    cjk_names = {
        "SimSun", "宋体", "SimHei", "黑体", "Microsoft YaHei", "微软雅黑",
        "FangSong", "仿宋", "KaiTi", "楷体", "NSimSun", "新宋体",
    }
    east = next(
        (f for f in fonts if f in cjk_names or re.search(r"[\u4e00-\u9fff]", f)),
        "SimSun"
    )
    latin = next((f for f in fonts if f != east), "Times New Roman")
    return latin, east


def _fix_toc_spacing(doc, spec):
    """目录条目样式补进 styles.xml：单倍行距 + 正文同款中/西文字体。

    pandoc 只写一个 TOC 域，条目是 Word 更新域时生成的；styles.xml 里没有
    TOC1/2/3，Word 用自己的默认样式（约 1.5 倍行距、Calibri 西文），目录显得松
    且编号/西文不是新罗马。这里显式建三个样式，Word 更新域时会沿用。
    """
    latin, east = _spec_font_pair(spec)
    for style_id, name in (("TOC1", "TOC 1"), ("TOC2", "TOC 2"), ("TOC3", "TOC 3")):
        style = next((s for s in doc.styles if s.style_id == style_id), None)
        if style is None:
            style = doc.styles.add_style(name, WD_STYLE_TYPE.PARAGRAPH)
        # 必须是内建名（小写 "toc 1"）且不能带 customStyle，否则 Word 更新目录时
        # 会另建一套内建 TOC 样式覆盖这里的行距/字体。
        el = style._element
        if qn("w:customStyle") in el.attrib:
            del el.attrib[qn("w:customStyle")]
        name_el = el.find(qn("w:name"))
        if name_el is None:
            name_el = OxmlElement("w:name")
            el.insert(0, name_el)
        name_el.set(qn("w:val"), name.lower())
        # 目录条目 run 只带 rStyle=Hyperlink（仅颜色），字体继承 TOC 样式：
        # ascii/hAnsi/cs 写西文（编号、页码、英文），eastAsia 写中文。
        rpr = el.get_or_add_rPr()
        rf = rpr.find(qn("w:rFonts"))
        if rf is None:
            rf = OxmlElement("w:rFonts")
            rpr.insert(0, rf)
        for attr, value in (
            ("w:ascii", latin), ("w:hAnsi", latin), ("w:cs", latin),
            ("w:eastAsia", east)
        ):
            rf.set(qn(attr), value)
        for attr in ("w:asciiTheme", "w:hAnsiTheme", "w:eastAsiaTheme", "w:cstheme"):
            rf.attrib.pop(qn(attr), None)
        pf = style.paragraph_format
        pf.line_spacing_rule = WD_LINE_SPACING.SINGLE
        pf.space_before = Pt(0)
        pf.space_after = Pt(0)
        # Word 重建内建样式时会把层级缩进一起抹掉，显式补回：二级 2 字符、三级 4 字符。
        pf.left_indent = Pt(0 if style_id == "TOC1" else 21 if style_id == "TOC2" else 42)
        pf.first_line_indent = Pt(0)


def _disable_cjk_auto_space(doc):
    """关闭 Word 的中文/西文、中文/数字自动间距。

    pandoc 的 Space 已经由 normalize-cjk-space.lua 删掉，但 Word 默认会按
    East Asian 排版规则再把中文和拉丁字母撑开，PDF 里看起来仍有空格。
    必须写实例级 w:autoSpaceDE / w:autoSpaceDN = 0（pPr 顺序在 spacing 之前）。
    """
    successors = (
        "w:bidi", "w:adjustRightInd", "w:snapToGrid", "w:spacing", "w:ind",
        "w:contextualSpacing", "w:mirrorIndents", "w:suppressOverlap", "w:jc",
        "w:textDirection", "w:textAlignment", "w:textboxTightWrap",
        "w:outlineLvl", "w:divId", "w:cnfStyle", "w:rPr", "w:sectPr", "w:pPrChange"
    )
    for p_el in doc.element.body.iter(qn("w:p")):
        ppr = p_el.get_or_add_pPr()
        for tag in ("w:autoSpaceDE", "w:autoSpaceDN"):
            for old in ppr.findall(qn(tag)):
                ppr.remove(old)
            el = OxmlElement(tag)
            el.set(qn("w:val"), "0")
            ppr.insert_element_before(el, *successors)


def _fix_captions(doc, spec):
    """图题/表题：居中、首行零缩进。

    pandoc-crossref 生成的题注在 docx 里是 BodyText/FirstParagraph 段落，不带
    Caption 样式；reference.docx 里的 Caption 居中规则根本落不到它们头上。
    这里按「图/表 + 编号」文字识别，补上实例级对齐。
    """
    caption_spec = (spec.get("styles", {}).get("caption") or {})
    size = _font_size_pt(caption_spec.get("font-size"))
    for para in doc.paragraphs:
        text = para.text.strip()
        if not CAPTION_RE.match(text):
            continue
        para.alignment = WD_ALIGN_PARAGRAPH.CENTER
        _zero_first_line(para)
        if size is not None:
            for run in para.runs:
                run.font.size = Pt(size)


def _fit_images(doc):
    """图表围栏导出的 PNG 按原始像素嵌入会超出版心：等比缩到版心内并居中。"""
    if not doc.sections or not doc.inline_shapes:
        return
    section = doc.sections[0]
    gutter = section.gutter or 0
    max_width = min(
        section.page_width - section.left_margin - section.right_margin - gutter,
        Cm(15.5)
    )
    max_height = Cm(22)
    if max_width <= 0:
        return
    for shape in doc.inline_shapes:
        width, height = shape.width, shape.height
        if not width or not height:
            continue
        scale = min(max_width / width, max_height / height, 1)
        if scale < 1:
            shape.width = int(width * scale)
            shape.height = int(height * scale)

    for para in doc.paragraphs:
        if para._p.xpath(".//w:drawing"):
            # 只设 jc=center 不够：正文 Normal 的首行缩进会把图片整段推偏，
            # 必须同时把首行缩进归零，图片才是真正的水平居中。
            para.alignment = WD_ALIGN_PARAGRAPH.CENTER
            _zero_first_line(para)


def _strip_title_number(blocks, headings):
    """去掉题目（首个一级标题）上 pandoc 强加的自动编号。

    auto-heading-number.lua 已给题目标 unnumbered，但 pandoc 的 docx writer 对
    standalone 文档的首个 h1 仍写 `SectionNumber` 样式的编号 run（如「1」+ tab）。
    这里在分节识别之前删掉它——顺带避免 NUMBERED_HEADING 把题目误判成正文起点。
    """
    if not headings:
        return
    title = headings[0]
    for run in title.findall(qn("w:r")):
        rpr = run.find(qn("w:rPr"))
        style = rpr.find(qn("w:rStyle")) if rpr is not None else None
        is_number = style is not None and style.get(qn("w:val")) == "SectionNumber"
        is_tab = run.find(qn("w:tab")) is not None
        if is_number or is_tab:
            title.remove(run)


def _add_update_fields(doc):
    settings = doc.settings.element
    if settings.find(qn("w:updateFields")) is not None:
        return
    el = OxmlElement("w:updateFields")
    el.set(qn("w:val"), "true")
    for child in list(settings):
        local = child.tag.split("}")[1]
        if local in _SETTINGS_AFTER_UPDATE_FIELDS:
            child.addprevious(el)
            return
    settings.append(el)


def _starts_section(p_el):
    """该段是否已排在某一节的页首（文档开头 / 前一块是带 sectPr 的分节段）。"""
    prev = p_el.getprevious()
    while prev is not None and _is_bookmark(prev):
        prev = prev.getprevious()
    if prev is None:
        return True
    if prev.tag == qn("w:p"):
        ppr = prev.find(qn("w:pPr"))
        return ppr is not None and ppr.find(qn("w:sectPr")) is not None
    return False


def _page_break_before(p_el):
    ppr = p_el.find(qn("w:pPr"))
    if ppr is None:
        ppr = OxmlElement("w:pPr")
        p_el.insert(0, ppr)
    if ppr.find(qn("w:pageBreakBefore")) is None:
        # pageBreakBefore 在 pPr 里排在 pStyle/keepNext 之后、spacing 之前；
        # 直接插到 pStyle 后面即可（pandoc 的标题段只有 pStyle）。
        style = ppr.find(qn("w:pStyle"))
        el = OxmlElement("w:pageBreakBefore")
        if style is not None:
            style.addnext(el)
        else:
            ppr.insert(0, el)


# ---------------------------------------------------------------------------
# 目录收录范围 / 章节奇数页起
# ---------------------------------------------------------------------------


def _limit_toc_to_body(body, toc, start_el):
    r"""TOC 域加 \b 开关，把收录范围圈在 [start_el, 文档末尾] 的书签内。

    Word 的 `\o "1-3"` 按**内建标题样式**收条目，段落实例写 outlineLvl=9 无效
    （实测题目/摘要/Abstract 仍进目录）；又不能改这些段落的样式——摘要/Abstract
    与章标题同为 Heading2，改样式会连带破坏 STYLEREF 域和章节分页。`\b` 是唯一
    干净的办法：只收书签范围内的标题，参考文献等正文后置标题仍在范围内。
    """
    if toc is None or start_el is None:
        return
    for instr in toc.iter(qn("w:instrText")):
        if instr.text and "TOC" in instr.text and "\\b " not in instr.text:
            instr.text = instr.text.rstrip() + ' \\b "%s"' % BODY_RANGE_BOOKMARK
            break
    else:
        return
    ids = [
        int(el.get(qn("w:id"))) for el in body.iter(qn("w:bookmarkStart"))
        if (el.get(qn("w:id")) or "").isdigit()
    ]
    bid = max(ids, default=0) + 1
    start = OxmlElement("w:bookmarkStart")
    start.set(qn("w:id"), str(bid))
    start.set(qn("w:name"), BODY_RANGE_BOOKMARK)
    end = OxmlElement("w:bookmarkEnd")
    end.set(qn("w:id"), str(bid))
    _insertion_anchor(start_el).addprevious(start)
    sect_pr = body.find(qn("w:sectPr"))
    if sect_pr is not None:
        sect_pr.addprevious(end)
    else:
        body.append(end)


def _odd_page_type(sect_pr):
    """sectPr 写 w:type=oddPage（该节相对前一节从奇数页开始）。"""
    for old in sect_pr.findall(qn("w:type")):
        sect_pr.remove(old)
    el = OxmlElement("w:type")
    el.set(qn("w:val"), "oddPage")
    anchor = next(
        (
            sect_pr.find(qn(tag)) for tag in
            ("w:pgSz", "w:pgMar", "w:paperSrc", "w:pgBorders", "w:lnNumType",
             "w:pgNumType", "w:cols", "w:formProt", "w:vAlign", "w:noEndnote",
             "w:titlePg", "w:textDirection", "w:bidi", "w:rtlGutter", "w:docGrid")
            if sect_pr.find(qn(tag)) is not None
        ),
        None,
    )
    if anchor is not None:
        anchor.addprevious(el)
    else:
        sect_pr.append(el)


def _chapter_odd_page_sections(doc, body, chapters):
    """正文每章一个 oddPage 节，章标题落在奇数页。

    Word 在 oddPage 分节符前自动补一张偶数空白页（该页无页眉页码），正好实现
    「某章结尾在奇数页就在偶数页补空白页」。要点：
    - 只有正文首节写 pgNumType decimal start=1，其余节省略 → 页码连续；
    - 最后一节（body/sectPr）也要设 oddPage，w:type 描述的是**当前节**如何开始；
    - 每节复制已带页眉页脚引用的 body/sectPr，不重新拆 header/footer。
    """
    if len(chapters) < 2:
        return
    body_sectpr = body.find(qn("w:sectPr"))
    tpl = copy.deepcopy(body_sectpr)
    for pg in tpl.findall(qn("w:pgNumType")):
        tpl.remove(pg)
    _odd_page_type(tpl)
    _odd_page_type(body_sectpr)
    for pg in body_sectpr.findall(qn("w:pgNumType")):
        body_sectpr.remove(pg)
    for i, heading in enumerate(chapters[1:]):
        sect = copy.deepcopy(tpl)
        if i == 0:
            _set_page_numbering(sect, "decimal", 1)
        # 节属性一律挂独立空段，不挂章末正文段：后者会让 Word 把末行当非末行
        # 做两端对齐，短行被拉散（见 _break_paragraph 注释）。
        _insertion_anchor(heading).addprevious(_break_paragraph(sect))


# ---------------------------------------------------------------------------
# 主流程
# ---------------------------------------------------------------------------


def finish(docx_path, format_path):
    with open(format_path, "r", encoding="utf-8") as fh:
        spec = json.load(fh)
    doc = Document(docx_path)
    # 奇偶页眉会让「每节从页码 1 重起」的 Word 插空白页来对齐物理页奇偶；
    # 默认关闭，正文页眉改为一条里同时放题目和章名（见下面 prefix）。
    alternate_header = _as_bool((spec.get("page") or {}).get("alternate-header"), False)
    if alternate_header:
        _enable_even_odd_headers(doc)
    body = doc.element.body
    body_sectpr = body.find(qn("w:sectPr"))
    _ensure_page_setup(body_sectpr, spec.get("paper"), spec.get("page"))
    template = copy.deepcopy(body_sectpr)

    blocks = [c for c in body if c.tag != qn("w:sectPr")]
    headings = [
        c for c in blocks if c.tag == qn("w:p") and _style_id(c) in HEADING1_STYLES
    ]
    _strip_title_number(blocks, headings)
    page_spec = spec.get("page") or {}
    # header-text 是显式声明，优先于从首个标题猜出来的题目。
    title_text = str(page_spec.get("header-text") or "").strip() or (
        _text_of(headings[0]).strip() if headings else ""
    )
    first_heading = headings[0] if headings else None
    # 两种模板：① h1 直接是章（# 1 绪论）；② h1 是题目、h2 是章（## 第1章 绪论）。
    # 正文起点取先出现的那个，否则「题目/摘要/目录」会被误留在正文节。
    chapter_start = next(
        (
            c for c in blocks
            if c.tag == qn("w:p")
            and _style_id(c) in HEADING2_STYLES
            and CHAPTER_HEADING.match(_text_of(c))
        ),
        None,
    )
    numbered = next((h for h in headings if NUMBERED_HEADING.match(_text_of(h))), None)
    if numbered is None:
        numbered = chapter_start
    chapter_headings = [
        c for c in body.iter(qn("w:p"))
        if _style_id(c) in HEADING2_STYLES and CHAPTER_HEADING.match(_text_of(c))
    ]

    # 首个 h1 是题目（而非摘要/参考文献这类结构段）时独占封面节；有 cover 字段
    # 也一样要分节——_apply_cover 插进去的校名等会落在这个封面节里。
    # lite（页视图对未声明 format 文档的默认）不走论文结构：首个 h1 是正文
    # 章节，标题直接随正文流排，不拆封面节（否则章节名会独占一页）。
    title_is_cover = (
        not spec.get("lite")
        and first_heading is not None
        and not STRUCTURAL_HEAD.match(_text_of(first_heading))
    )

    has_cover = False
    if first_heading is not None:
        idx = blocks.index(first_heading)
        has_cover = title_is_cover or any(c.tag == qn("w:p") for c in blocks[:idx])
    toc = _find_toc(body)
    # 只有「摘要 + 目录 + 编号正文」齐全才拆四节；缺任一就不硬拆。
    front_exists = numbered is not None and numbered is not first_heading and toc is not None
    if toc is not None:
        # 题目独占封面节时，分节符已经让目录另起页，再叠 pageBreakBefore 会多出空白页。
        _localize_toc(toc, page_break=not title_is_cover)
        if front_exists:
            # 题目在 h1、章在 h2 的模板：pandoc 把 TOC 放在题目后，必须挪到
            # 正文第一章前，否则摘要/目录顺序颠倒。
            _insertion_anchor(numbered).addprevious(toc)
        elif title_is_cover:
            toc.addprevious(first_heading)
        _limit_toc_to_body(body, toc, numbered)

    skipped_breaks = set()
    if has_cover:
        if title_is_cover:
            # 封面 = 题目段，节属性挂到题目之后的独立空段上（封面节在此结束）；
            # 若直接挂题目段，Word 会把紧随的 sdt 目录顶到再下一页，多出一个空白页。
            first_heading.addnext(_break_paragraph(template))
        else:
            # 封面结束在首个一级标题之前：节属性挂到前面最后一个段落（通常是 Date）
            prev = _prev_p(first_heading)
            if prev is not None:
                _attach_sectpr(prev, template)
            else:
                _insertion_anchor(first_heading).addprevious(_break_paragraph(template))
    if front_exists:
        # 摘要节结束在目录之前（通常是英文摘要的 Key words 段）；节属性不能
        # 与封面节挂在同一段，否则摘要会跟着封面一起无页脚。
        prev_toc = _prev_content(toc)
        if prev_toc is not None and prev_toc.tag == qn("w:p"):
            # 该段可能已挂着「目录 → 正文」的节属性；先摘掉再重挂成
            # 「摘要 → 目录」，避免一个段落承载两个节。
            ppr = prev_toc.find(qn("w:pPr"))
            if ppr is not None:
                old = ppr.find(qn("w:sectPr"))
                if old is not None:
                    ppr.remove(old)
            _attach_sectpr(prev_toc, template)
        else:
            _insertion_anchor(toc).addprevious(_break_paragraph(template))
        # 目录节结束在正文起点前：第一节带编号的一级标题之前。
        prev = _prev_content(numbered)
        if prev is not None and prev.tag == qn("w:p") and not _has_sectpr(prev):
            _attach_sectpr(prev, template)
        else:
            _insertion_anchor(numbered).addprevious(_break_paragraph(template))

    roles = []
    if has_cover:
        roles.append("cover")
    if front_exists:
        roles.extend(["abstract", "toc"])
    roles.append("body")

    sections = doc.sections
    if len(sections) != len(roles):
        raise RuntimeError(
            "分节失败：期望 %d 节（%s），实际 %d 节" % (len(roles), roles, len(sections))
        )
    # 摘要默认不显示页码，但仍写 pgNumType，让目录节能接着编号；
    # 目录的页码总是显示，摘要启用页码时默认与摘要连续（否则从 I 重起）。
    abstract_numbering = str(page_spec.get("abstract-page-number") or "none")
    abstract_has_number = abstract_numbering == "upperRoman"
    toc_continues = _as_bool(page_spec.get("toc-continue-abstract"), True)

    def _footers(section):
        _set_footer_page_number(section)
        if alternate_header:
            # 奇偶页页眉开启后，偶数页只认 w:footerReference w:type="even"。
            _set_footer_page_number(section, even=True)

    for section, role in zip(sections, roles):
        sect_pr = section._sectPr
        if role == "cover":
            _clear_refs(sect_pr, "w:footerReference")
            _clear_refs(sect_pr, "w:headerReference")
            continue
        if role in ("abstract", "toc"):
            _clear_refs(sect_pr, "w:headerReference")
            _clear_refs(sect_pr, "w:footerReference")
            if role == "abstract":
                _set_page_numbering(sect_pr, "upperRoman", 1)
                if abstract_has_number:
                    _footers(section)
            else:
                # start 省略 = 继承摘要节的罗马页码；否则从 I 重起。
                start = None if abstract_has_number and toc_continues else 1
                _set_page_numbering(sect_pr, "upperRoman", start)
                _footers(section)
            continue
        _set_page_numbering(sect_pr, "decimal", 1)
        _footers(section)
        # 奇数页（含章首页）页眉 = 论文题目；偶数页页眉 = 当前章标题（STYLEREF 域）。
        # 封面节已在上面 continue，天然无页眉。
        if alternate_header:
            _set_header(section, title_text)
            _set_header(section, "", styleref=True, even=True)
        else:
            _set_header(section, "", styleref=True, prefix=title_text)

    # 奇偶页眉开启时按论文规范把正文按章拆成 oddPage 节：章标题落奇数页，
    # 章末为奇数页时 Word 自动补偶数空白页，页码保持连续。
    if alternate_header:
        _chapter_odd_page_sections(doc, body, chapter_headings)

    # 章节另起一页：已排在节首（前一内容就是带节属性的段落 / 文档开头）的标题
    # 不再补 pageBreakBefore；其余一级标题（Abstract / 各章 / 参考文献 / 致谢）
    # 全部补上。
    for h in headings:
        if _starts_section(h):
            continue
        _page_break_before(h)
    # 模板里「#题目 / ##第N章」把章放到 Heading2，上面的 HEADING1_STYLES 循环
    # 覆盖不到；按样式补级，摘要 / Abstract / 各章 / 参考文献都另起页。
    _chapter_page_breaks(doc)

    _apply_cover(doc, spec.get("cover"))
    _fix_keywords(doc)
    _fix_bibliography(doc, spec)
    _fit_tables(doc)
    _justify_body(doc)
    _fix_captions(doc, spec)
    _fit_images(doc)
    _fix_toc_spacing(doc, spec)
    if (spec.get("typography") or {}).get("cjk-latin-space") == "remove":
        _disable_cjk_auto_space(doc)
    _add_update_fields(doc)
    doc.save(docx_path)
    return docx_path


def main():
    parser = argparse.ArgumentParser(description="论文 docx 收尾（分节页码/目录/封面）")
    parser.add_argument("--docx", required=True, help="pandoc 产出的 docx（原地修改）")
    parser.add_argument("--format", required=True, help="FormatSpec JSON")
    args = parser.parse_args()
    finish(args.docx, args.format)
    print("[finish] docx polished:", args.docx)


if __name__ == "__main__":
    main()
