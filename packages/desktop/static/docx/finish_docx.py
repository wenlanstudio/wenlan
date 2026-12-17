r"""finish_docx.py — pandoc 产出的论文 docx 收尾（分节页码 / 目录位置 / 封面字段 / 域更新）。

用法：
    python finish_docx.py --docx out.docx --format format.json

只在声明了 `format` 的 docx 导出链上跑（pandoc 输出后原地改）。pandoc 只管样式、
不管版式结构，这里补齐中国本科论文的硬规范：

1. 分节页码：封面单独一节不编页码；摘要 / Abstract / 目录一节用罗马数字（i 起）；
   正文一节用阿拉伯数字从 1 重新起算。每节页脚居中 PAGE 域。
2. 目录：pandoc 的 TOC 控件默认插在封面与摘要之间、标题是英文 Table of Contents；
   挪到正文第一页之前，标题改「目　录」。
3. 封面学校字段：format.json 的 `cover` 块——`school` 置顶成校名大字，其余按
   COVER_LABELS 译成「标签：值」排在作者与日期之间（键序 = 文档里的声明序）。
4. 一级标题另起一页（章节起始页）；settings.xml 写 w:updateFields，让 Word 打开
   时刷新目录域（pandoc 只写空的 TOC 域，不更新就是一片空白）。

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
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Pt
from docx.text.paragraph import Paragraph

HEADING1_STYLES = {"Heading1", "Heading 1"}
NUMBERED_HEADING = re.compile(r"^\s*\d+(?:\.\d+)*[\s\u3000]")
TOC_TITLE = "目　录"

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


def _ensure_page_setup(sect_pr, paper):
    """pandoc 默认 reference.docx 的 sectPr 只有 footnotePr、没有纸型——不补的话
    Word 按默认 Letter 出纸。按 fm 的 paper（缺省 a4）补 w:pgSz；页边距/页眉页脚
    距离未设时补 Word 常规值（上下 2.54cm、左右 3.18cm、页眉页脚 1.25cm）。"""
    w, h = PAGE_SIZES.get((paper or "a4").lower(), PAGE_SIZES["a4"])
    if sect_pr.find(qn("w:pgSz")) is None:
        el = _sectpr_child(sect_pr, "w:pgSz")
        el.set(qn("w:w"), w)
        el.set(qn("w:h"), h)
    if sect_pr.find(qn("w:pgMar")) is None:
        mar = _sectpr_child(sect_pr, "w:pgMar")
        for key, value in (
            ("top", "1440"), ("right", "1800"), ("bottom", "1440"), ("left", "1800"),
            ("header", "709"), ("footer", "709"), ("gutter", "0"),
        ):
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


def _attach_sectpr(p_el, template):
    """把节属性副本挂进段落 pPr（该段即成为这一节的最后一段）。"""
    ppr = p_el.find(qn("w:pPr"))
    if ppr is None:
        ppr = OxmlElement("w:pPr")
        p_el.insert(0, ppr)
    ppr.append(copy.deepcopy(template))


def _break_paragraph(template):
    """独立的分节空段：前一内容块不是段落（如 TOC 控件）时用它收尾上一节。"""
    p = OxmlElement("w:p")
    ppr = OxmlElement("w:pPr")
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


def _localize_toc(toc):
    """把 pandoc 的英文目录标题换成「目　录」，并让目录另起一页
    （TOC 控件不是标题段，不会吃到章节的 pageBreakBefore）。"""
    for t in toc.iter(qn("w:t")):
        if t.text and "Table of Contents" in t.text:
            t.text = TOC_TITLE
    heading = next(
        (p for p in toc.iter(qn("w:p")) if _style_id(p) == "TOCHeading"),
        next(toc.iter(qn("w:p")), None),
    )
    if heading is not None:
        _page_break_before(heading)


def _set_page_numbering(sect_pr, fmt, start):
    for old in sect_pr.findall(qn("w:pgNumType")):
        sect_pr.remove(old)
    el = OxmlElement("w:pgNumType")
    el.set(qn("w:fmt"), fmt)
    el.set(qn("w:start"), str(start))
    for child in list(sect_pr):
        local = child.tag.split("}")[1]
        if local in _SECTPR_AFTER_PGNUMTYPE:
            child.addprevious(el)
            return
    sect_pr.append(el)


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


def _set_footer_page_number(section):
    """该节取消链接到前一节，页脚居中放 PAGE 域（五号 Times New Roman）。"""
    footer = section.footer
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
# 主流程
# ---------------------------------------------------------------------------


def finish(docx_path, format_path):
    with open(format_path, "r", encoding="utf-8") as fh:
        spec = json.load(fh)
    doc = Document(docx_path)
    body = doc.element.body
    body_sectpr = body.find(qn("w:sectPr"))
    _ensure_page_setup(body_sectpr, spec.get("paper"))
    template = copy.deepcopy(body_sectpr)

    blocks = [c for c in body if c.tag != qn("w:sectPr")]
    headings = [
        c for c in blocks if c.tag == qn("w:p") and _style_id(c) in HEADING1_STYLES
    ]
    first_heading = headings[0] if headings else None
    numbered = next((h for h in headings if NUMBERED_HEADING.match(_text_of(h))), None)

    has_cover = False
    if first_heading is not None:
        idx = blocks.index(first_heading)
        has_cover = any(c.tag == qn("w:p") for c in blocks[:idx])
    front_exists = numbered is not None and numbered is not first_heading

    toc = _find_toc(body)
    if toc is not None:
        _localize_toc(toc)
        if front_exists:
            _insertion_anchor(numbered).addprevious(toc)

    skipped_breaks = set()
    if has_cover:
        # 封面结束在首个一级标题之前：节属性挂到前面最后一个段落（通常是 Date）
        prev = _prev_p(first_heading)
        if prev is not None:
            _attach_sectpr(prev, template)
        else:
            _insertion_anchor(first_heading).addprevious(_break_paragraph(template))
    if front_exists:
        # 正文起点在第一个带编号的一级标题之前
        prev = _prev_content(numbered)
        if prev is not None and prev.tag == qn("w:p"):
            _attach_sectpr(prev, template)
        else:
            _insertion_anchor(numbered).addprevious(_break_paragraph(template))

    roles = []
    if has_cover:
        roles.append("cover")
    if front_exists:
        roles.append("front")
    roles.append("body")

    sections = doc.sections
    if len(sections) != len(roles):
        raise RuntimeError(
            "分节失败：期望 %d 节（%s），实际 %d 节" % (len(roles), roles, len(sections))
        )
    for section, role in zip(sections, roles):
        sect_pr = section._sectPr
        if role == "cover":
            for ref in sect_pr.findall(qn("w:footerReference")):
                sect_pr.remove(ref)
            continue
        if role == "front":
            _set_page_numbering(sect_pr, "lowerRoman", 1)
        else:
            _set_page_numbering(sect_pr, "decimal", 1)
        _set_footer_page_number(section)

    # 章节另起一页：已排在节首（前一内容就是带节属性的段落 / 文档开头）的标题
    # 不再补 pageBreakBefore；其余一级标题（Abstract / 各章 / 参考文献 / 致谢）
    # 全部补上。
    for h in headings:
        if _starts_section(h):
            continue
        _page_break_before(h)

    _apply_cover(doc, spec.get("cover"))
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
