-- 普通图/表题注自动编号。
--
-- 面向「符合文览规范、由 AI 生成、题注不写编号」的 md：
--   **图　系统总体架构**      → 图 4-3　系统总体架构
--   **表　系统技术选型**      → 表 2-1　系统技术选型
-- 已手写编号的题注（图 3-1 / 图3-1 / 图一 …）原样保留。
--
-- 配置来自 frontmatter：
--   format:
--     crossref:
--       numbering: chapter   # 默认；global = 全文顺序编号
--       chapter-level: 2     # 章标题的 markdown 级别
-- 由 prepareDocxPipeline 转成 -M caption-numbering / -M caption-chapter-level。

local numbering = "chapter"
local chapter_level = 2
local chapter = 0
local fig_seq = 0
local tbl_seq = 0

local STRUCTURAL = {
  "摘要", "目　录", "目录", "abstract", "参考文献", "致谢", "附录", "索引",
  "图目录", "表目录", " Symbols", "符号说明"
}

local CN_DIGITS = {
  ["一"] = 1, ["二"] = 2, ["三"] = 3, ["四"] = 4, ["五"] = 5,
  ["六"] = 6, ["七"] = 7, ["八"] = 8, ["九"] = 9
}

local function meta_string(meta, hyphen, camel)
  local v = meta[hyphen] or meta[camel]
  if not v then return nil end
  return pandoc.utils.stringify(v)
end

local function apply_meta(meta)
  local n = meta_string(meta, "caption-numbering", "captionNumbering") or "chapter"
  numbering = (n == "global") and "global" or "chapter"
  local level = tonumber(meta_string(meta, "caption-chapter-level", "captionChapterLevel") or "2")
  chapter_level = (level and level >= 1 and level <= 6) and math.floor(level) or 2
end

-- 跳过 prefix 后的分隔符：ASCII 空白/冒号、全角空格、全角冒号。
-- 返回 rest, has_sep。Lua 模式按字节跑，中文标点按整串字面量处理。
local function after_sep(text, prefix)
  if text:sub(1, #prefix) ~= prefix then return nil, false end
  local i = #prefix + 1
  local has_sep = false
  while i <= #text do
    local b = text:sub(i, i)
    if b:match("%s") or b == ":" then
      i = i + 1
      has_sep = true
    elseif text:sub(i, i + 2) == "　" or text:sub(i, i + 2) == "：" then
      i = i + 3
      has_sep = true
    else
      break
    end
  end
  return text:sub(i), has_sep
end

local function is_structural(text)
  local t = text:lower():gsub("%s", "")
  for _, s in ipairs(STRUCTURAL) do
    if t == s:lower():gsub("%s", "") then return true end
  end
  return false
end

local function cn_to_number(s)
  if not s then return nil end
  if s == "十" then return 10 end
  local a, b = s:match("^([一二三四五六七八九]?)十([一二三四五六七八九]?)$")
  if a then
    local hi = (a == "") and 1 or CN_DIGITS[a]
    local lo = (b == "") and 0 or CN_DIGITS[b]
    return hi * 10 + lo
  end
  return CN_DIGITS[s]
end

local function update_chapter(header)
  if header.level ~= chapter_level then return end
  local text = pandoc.utils.stringify(header.content):gsub("%s", "")
  if is_structural(text) then return end

  local rest = after_sep(text, "第")
  local n
  if rest then
    n = tonumber((rest:match("^(%d+)")))
    if not n then n = cn_to_number(rest:match("^([一二三四五六七八九十]+)")) end
  end
  if not n then n = tonumber(text:match("^(%d+)")) end
  if not n then n = cn_to_number(text:match("^([一二三四五六七八九十]+)")) end
  if not n then
    chapter = chapter + 1
  else
    chapter = n
  end
  if numbering == "chapter" then fig_seq, tbl_seq = 0, 0 end
end

-- 题注候选：返回 kind("图"/"表"), rest(标题部分)；已编号/非题注返回 nil。
local function caption_kind(inlines)
  local text = pandoc.utils.stringify(inlines):gsub("^%s+", ""):gsub("%s+$", "")
  local kind = text:sub(1, 3)
  if kind ~= "图" and kind ~= "表" then return nil end
  local rest, has_sep = after_sep(text, kind)
  if not has_sep or not rest or rest == "" then return nil end
  -- 已有编号：阿拉伯数字 / 中文数字 / 罗马数字开头都视为手写编号。
  if rest:match("^%d") or rest:match("^[一二三四五六七八九十]") or rest:match("^[IVXLC]") then
    return nil
  end
  if #rest > 300 then return nil end
  return kind, rest
end

local function is_bold_caption(inlines)
  local meaningful = 0
  for _, il in ipairs(inlines) do
    if il.t ~= "Space" then meaningful = meaningful + 1 end
  end
  if meaningful ~= 1 then return false end
  for _, il in ipairs(inlines) do
    if il.t == "Strong" then return true end
  end
  return false
end

local function is_image_para(block)
  if not block or block.t ~= "Para" then return false end
  local images = 0
  local others = 0
  local function walk(ils)
    for _, il in ipairs(ils) do
      if il.t == "Image" then images = images + 1
      elseif il.t == "Str" or il.t == "Space" then
        if pandoc.utils.stringify(il):gsub("%s", "") ~= "" then others = others + 1 end
      elseif il.content then
        walk(il.content)
      end
    end
  end
  walk(block.content)
  return images > 0 and others == 0
end

local function next_number(kind)
  if kind == "图" then fig_seq = fig_seq + 1 else tbl_seq = tbl_seq + 1 end
  local seq = (kind == "图") and fig_seq or tbl_seq
  if numbering == "global" or chapter == 0 then return tostring(seq) end
  return chapter .. "-" .. seq
end

local function rewrite(inlines, kind, rest, num)
  local text = kind .. " " .. num .. "　" .. rest
  local strong = is_bold_caption(inlines)
  local inline = pandoc.Str(text)
  if strong then inline = pandoc.Strong({ inline }) end
  return pandoc.List({ inline })
end

local function process_blocks(blocks)
  local out = pandoc.List()
  local prev_image = false
  local prev_table = false

  for i, block in ipairs(blocks) do
    if block.t == "Header" then
      update_chapter(block)
      prev_image, prev_table = false, false
    elseif block.t == "Para" then
      local kind, rest = caption_kind(block.content)
      if kind then
        local next_is_table = blocks[i + 1] and blocks[i + 1].t == "Table"
        local adjacent = (kind == "图" and prev_image) or
          (kind == "表" and (next_is_table or prev_table))
        if adjacent or is_bold_caption(block.content) then
          block.content = rewrite(block.content, kind, rest, next_number(kind))
        end
      end
      prev_image = is_image_para(block)
      prev_table = false
    elseif block.t == "Table" then
      -- 支持 pandoc 原生表格题注（`: 标题` / `Table: 标题`）。
      local kind, rest = caption_kind(block.caption or {})
      if kind then
        block.caption = rewrite(block.caption, kind, rest, next_number(kind))
      end
      prev_image, prev_table = false, true
    else
      prev_image, prev_table = false, false
    end
    out:insert(block)
  end
  return out
end

-- Meta filter 在遍历 block 之后才跑，读配置必须在 Pandoc 顶层一次性完成。
function Pandoc(doc)
  apply_meta(doc.meta)
  doc.blocks = process_blocks(doc.blocks)
  return doc
end
