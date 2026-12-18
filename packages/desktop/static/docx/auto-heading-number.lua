-- auto-heading-number.lua — docx 导出：标题「有手写编号用手动，否则用自动」。
--
-- 背景：pandoc 的 --number-sections 给每个 Heading 加自动编号，在 docx 里是
-- 烤进标题文本的纯文本（不是 Word 原生 numPr 多级列表）。于是手写了「第1章」
-- 「1.1 研究背景」的文档会得到「1.1第1章」「1.1.11.1 研究背景」这种双重编号。
--
-- 策略：在 AST 阶段逐个标题取纯文本，若已带手写编号就加 unnumbered class，
-- 让 pandoc writer 跳过该标题的自动编号；否则不干预，沿用自动编号。
-- 只挂在 docx 导出链（file.ts 的 prepareDocx），不影响页视图 / PDF。
--
-- 注意：题目 / 摘要 / Abstract / 参考文献这类无手写编号的标题仍走自动编号，
-- 这是 if/else 的 else 分支；想让它们不编号，在 md 里写 {.unnumbered} 即可。

local function has_manual_number(text)
  local s = text:gsub("　", " ") -- 全角空格归一，兼容「第 1 章」
  -- 第1章 / 第 1 章 / 第一章 / 第十章
  if s:match("^第%s*[%d一二三四五六七八九十百零〇]+%s*[章节篇]") then return true end
  -- 1.1 / 1.1.1 / 12.3.4（至少两级数字点号）
  if s:match("^%d+%.%d+") then return true end
  -- 一、二、十、（中文序号 + 顿号）
  if s:match("^[一二三四五六七八九十百零〇]+、") then return true end
  -- （一）/（1）：全角括号必须按字面量匹配——放进字符类 [] 里会被按 UTF-8
  -- 字节拆开（（= EF BC 88），和后面的中文数字字节接不上，匹配失败。
  if s:match("^（[%d一二三四五六七八九十百零〇]+）") then return true end
  -- (一)/(1)：半角括号在 pattern 里要转义
  if s:match("^%([%d一二三四五六七八九十百零〇]+%)") then return true end
  -- 附录A / 附录 A / Appendix A
  if s:match("^附录%s*%a") or s:match("^Appendix%s+%a") then return true end
  return false
end

-- 论文结构性标题：题目 / 摘要 / Abstract / 参考文献 / 致谢 / 附录 一律不编号。
-- 它们不是「手写 vs 自动」的取舍，而是按论文规范根本不进章节编号链；否则
-- 摘要会被自动编成 1.1、参考文献编成 1.3，目录里还挤到页码前。
local function is_structural(text)
  local s = text:gsub("　", ""):gsub("%s", "")
  return s == "摘要" or s == "Abstract"
      or s == "参考文献" or s == "References"
      or s == "致谢" or s == "Acknowledgements"
      or s == "目录" or s == "目　录"
      or s:match("^附录") ~= nil
end

-- 论文题目是文档第一个一级标题（文案每篇不同，无法按字面匹配），按规范不编号。
local seen_h1 = false

function Header(el)
  local text = pandoc.utils.stringify(el.content)
  local is_title = (el.level == 1 and not seen_h1)
  if el.level == 1 then seen_h1 = true end
  if has_manual_number(text) or is_structural(text) or is_title then
    el.classes = pandoc.List(el.classes)
    el.classes:insert("unnumbered")
  end
  return el
end
