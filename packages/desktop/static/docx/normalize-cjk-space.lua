-- 中文/西文混排空格清理（可选，默认关闭）。
--
-- frontmatter:
--   format:
--     typography:
--       cjk-latin-space: remove   # keep（默认）| remove
--
-- 只处理正文 Para：删除「中文 ↔ 英文/数字块」之间的空格：
--   Spring Boot 是基于 Spring 生态  → Spring Boot是基于Spring生态
--   独立成 jar 包运行               → 独立成jar包运行
-- 英文之间的空格（Spring Boot）保留；图/表题注、标题、代码块不动。

local enabled = false

local function meta_string(meta, hyphen, camel)
  local v = meta[hyphen] or meta[camel]
  if not v then return nil end
  return pandoc.utils.stringify(v)
end

-- UTF-8 首/末码点。Lua 模式按字节跑，手写解码避免中文范围误判。
local function codepoint_at(s, i)
  local b1 = s:byte(i)
  if not b1 then return nil end
  if b1 < 0x80 then return b1 end
  local n = (b1 < 0xE0) and 2 or ((b1 < 0xF0) and 3 or 4)
  local b2, b3, b4 = s:byte(i + 1), s:byte(i + 2), s:byte(i + 3)
  if n == 2 and b2 then return (b1 - 0xC0) * 0x40 + (b2 - 0x80) end
  if n == 3 and b2 and b3 then
    return (b1 - 0xE0) * 0x1000 + (b2 - 0x80) * 0x40 + (b3 - 0x80)
  end
  if n == 4 and b2 and b3 and b4 then
    return (b1 - 0xF0) * 0x40000 + (b2 - 0x80) * 0x1000 + (b3 - 0x80) * 0x40 + (b4 - 0x80)
  end
  return nil
end

local function first_codepoint(s)
  if not s or s == "" then return nil end
  return codepoint_at(s, 1)
end

local function last_codepoint(s)
  if not s or s == "" then return nil end
  local last = nil
  local i = 1
  while i <= #s do
    local cp = codepoint_at(s, i)
    if cp then last = cp end
    local b = s:byte(i)
    i = i + ((b < 0x80) and 1 or ((b < 0xE0) and 2 or ((b < 0xF0) and 3 or 4)))
  end
  return last
end

local function is_cjk(cp)
  if not cp then return false end
  return (cp >= 0x3400 and cp <= 0x4DBF) or
    (cp >= 0x4E00 and cp <= 0x9FFF) or
    (cp >= 0xF900 and cp <= 0xFAFF)
end

local function is_latin(cp)
  if not cp then return false end
  return (cp >= 0x30 and cp <= 0x39) or -- 0-9
    (cp >= 0x41 and cp <= 0x5A) or      -- A-Z
    (cp >= 0x61 and cp <= 0x7A) or      -- a-z
    (cp >= 0xFF10 and cp <= 0xFF19) or  -- 全角数字
    (cp >= 0xFF21 and cp <= 0xFF3A) or
    (cp >= 0xFF41 and cp <= 0xFF5A)
end

local function text_of(inline)
  if inline.t == "Space" then return " " end
  if inline.t == "Str" then return inline.text end
  if inline.content then return pandoc.utils.stringify(inline.content) end
  return ""
end

-- 图/表题注交给 auto-caption-number.lua，别把「图 3-1」压成「图3-1」。
local function is_caption(text)
  local t = text:gsub("^%s+", "")
  local kind = t:sub(1, 3)
  if kind ~= "图" and kind ~= "表" then return false end
  local i = 4
  local has_sep = false
  while i <= #t do
    local b = t:sub(i, i)
    if b:match("%s") or b == ":" then
      i, has_sep = i + 1, true
    elseif t:sub(i, i + 2) == "　" or t:sub(i, i + 2) == "：" then
      i, has_sep = i + 3, true
    else
      break
    end
  end
  return has_sep and i <= #t
end

local function strip_space(para)
  if is_caption(pandoc.utils.stringify(para.content)) then return para end
  local src = para.content
  local out = pandoc.List()
  for i, inline in ipairs(src) do
    if inline.t == "Space" then
      local prev_cp, next_cp
      for j = #out, 1, -1 do
        prev_cp = last_codepoint(text_of(out[j]):gsub("%s+$", ""))
        if prev_cp then break end
      end
      for j = i + 1, #src do
        next_cp = first_codepoint(text_of(src[j]):gsub("^%s+", ""))
        if next_cp then break end
      end
      if (is_latin(prev_cp) and is_cjk(next_cp)) or
        (is_cjk(prev_cp) and is_latin(next_cp)) then
        -- 丢弃这个 Space
      else
        out:insert(inline)
      end
    else
      out:insert(inline)
    end
  end
  para.content = out
  return para
end

function Pandoc(doc)
  local v = meta_string(doc.meta, "cjk-latin-space", "cjkLatinSpace") or "keep"
  enabled = (v == "remove")
  if enabled then
    local blocks = pandoc.List()
    for _, block in ipairs(doc.blocks) do
      -- walk_block 不访问根块本身，顶层 Para 要单独处理。
      local walked = (block.t == "Para") and strip_space(block) or
        pandoc.walk_block(block, { Para = strip_space })
      blocks:insert(walked)
    end
    doc.blocks = blocks
  end
  return doc
end
