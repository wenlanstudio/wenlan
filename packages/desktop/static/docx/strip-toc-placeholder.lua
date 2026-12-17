-- docx 的目录由 pandoc 的 --toc 生成；[TOC] 是页视图 / PDF 导出链的占位符。
-- 只丢「整段恰好是 [TOC]」的段落，不碰正文里提到的 [TOC] 说明文字。
function Para(el)
  if pandoc.utils.stringify(el) == '[TOC]' then
    return {}
  end
end
