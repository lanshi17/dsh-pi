// Port of src.terminal.chat.session.queue (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module queue;
namespace queue {
namespace {
using cppan::Json;
[[nodiscard]] bool is_js_whitespace(std::uint32_t cp) {
  switch (cp) {
    case 0x09: case 0x0A: case 0x0B: case 0x0C: case 0x0D: case 0x20: case 0xA0:
    case 0x1680: case 0x2028: case 0x2029: case 0x202F: case 0x205F: case 0x3000: case 0xFEFF:
      return true;
    default: return cp >= 0x2000 && cp <= 0x200A;
  }
}
[[nodiscard]] std::optional<std::uint32_t> decode_utf8(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const unsigned char first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2
                          : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
  if (length == 0 || index + length > text.size()) return std::nullopt;
  std::uint32_t cp = length == 1 ? static_cast<std::uint32_t>(first)
                   : static_cast<std::uint32_t>(first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t offset = 1; offset < length; ++offset) {
    const unsigned char next = static_cast<unsigned char>(text[index + offset]);
    if ((next & 0xC0) != 0x80) return std::nullopt;
    cp = (cp << 6) | static_cast<std::uint32_t>(next & 0x3F);
  }
  index += length;
  return cp;
}
[[nodiscard]] std::string_view trim_start(std::string_view text) {
  std::size_t index = 0; while (index < text.size()) {
    std::size_t next = index; const auto cp = decode_utf8(text, next);
    if (!cp.has_value() || !is_js_whitespace(*cp)) break;
    index = next;
  }
  return text.substr(index);
}
[[nodiscard]] std::string trim_js(std::string_view text) {
  text = trim_start(text);
  std::size_t cursor = 0, end = 0;
  while (cursor < text.size()) {
    std::size_t next = cursor; const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { end = text.size(); break; }
    if (!is_js_whitespace(*cp)) end = next;
    cursor = next;
  }
  return std::string(text.substr(0, end));
}
[[nodiscard]] std::size_t utf16_length(std::string_view text) {
  std::size_t units = 0, index = 0;
  while (index < text.size()) {
    std::size_t next = index; const auto cp = decode_utf8(text, next);
    units += !cp.has_value() ? 1 : (*cp > 0xFFFF ? 2 : 1);
    index = !cp.has_value() ? index + 1 : next;
  }
  return units;
}
[[nodiscard]] std::string utf16_prefix(std::string_view text, std::size_t target) {
  std::string out; std::size_t used = 0, index = 0;
  while (index < text.size() && used < target) {
    std::size_t next = index; const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { if (used + 1 > target) break; out.push_back(text[index]); ++used; ++index; continue; }
    const std::size_t units = *cp > 0xFFFF ? 2 : 1;
    if (used + units > target) break;
    out.append(text.substr(index, next - index)); used += units; index = next;
  }
  return out;
}
[[nodiscard]] bool is_attachment_context(std::string_view text) {
  const std::string_view s = trim_start(text);
  constexpr std::string_view prefix = "<attachment id=\"";
  if (!s.starts_with(prefix)) return false;
  std::size_t pos = prefix.size();
  const std::size_t digits = pos;
  while (pos < s.size() && s[pos] >= '0' && s[pos] <= '9') ++pos;
  if (pos == digits) return false;
  constexpr std::string_view middle = "\" type=\"";
  if (!s.substr(pos).starts_with(middle)) return false;
  pos += middle.size();
  const std::string_view tail = s.substr(pos);
  for (const std::string_view kind : {"paste", "image", "code", "file"}) {
    if (!tail.starts_with(kind)) continue;
    std::string_view rest = tail.substr(kind.size());
    if (!rest.starts_with('"')) return false;
    rest.remove_prefix(1);
    if (rest.empty()) return false;
    if (rest.front() == '>') return true;
    std::size_t next = 0; const auto cp = decode_utf8(rest, next);
    return cp.has_value() && is_js_whitespace(*cp);
  }
  return false;
}
[[nodiscard]] bool ascii_digit(char value) { return value >= '0' && value <= '9'; }
[[nodiscard]] const Json* field(const Json& value, std::string_view name) {
  return value.is_object() ? value.find(name) : nullptr;
}
[[nodiscard]] bool block_is(const Json& block, std::string_view type) {
  const Json* value = field(block, "type");
  return value != nullptr && value->is_string() && value->as_string() == type;
}
[[nodiscard]] std::string replace_markers(std::string_view text, bool missing) {
  std::string out;
  out.reserve(text.size());
  std::size_t index = 0;
  while (index < text.size()) {
    if (text[index] != '[') { out.push_back(text[index++]); continue; }
    std::size_t pos = index + 1;
    std::string_view kind;
    for (const std::string_view candidate : {"paste", "image", "file", "code"}) {
      if ((missing || candidate == "paste" || candidate == "image") &&
          text.substr(pos).starts_with(candidate)) {
        kind = candidate; pos += candidate.size(); break;
      }
    }
    if (kind.empty() || !text.substr(pos).starts_with(" #")) {
      out.push_back(text[index++]); continue;
    }
    pos += 2;
    const std::size_t id_start = pos;
    while (pos < text.size() && ascii_digit(text[pos])) ++pos;
    if (pos == id_start) { out.push_back(text[index++]); continue; }
    const std::string_view id = text.substr(id_start, pos - id_start);
    if (missing) {
      constexpr std::string_view suffix = " — attachment missing]";
      if (!text.substr(pos).starts_with(suffix)) { out.push_back(text[index++]); continue; }
      out += '['; out += kind; out += " #"; out += id; out += " — missing]";
      index = pos + suffix.size();
      continue;
    }
    constexpr std::string_view middle = " — attachment ";
    if (!text.substr(pos).starts_with(middle)) { out.push_back(text[index++]); continue; }
    pos += middle.size();
    const std::size_t count_start = pos;
    while (pos < text.size() && ascii_digit(text[pos])) ++pos;
    if (pos == count_start || pos >= text.size() || text[pos] != ']') {
      out.push_back(text[index++]); continue;
    }
    out += '['; out += kind; out += " #"; out += id; out.push_back(']');
    index = pos + 1;
  }
  return out;
}
[[nodiscard]] bool transcript_user_text(const Json& content, std::string& out) {
  if (content.is_string()) { out.clear(); return true; }
  if (!content.is_array()) return false;
  std::string joined;
  bool first = true;
  for (const Json& block : content.as_array()) {
    if (block.is_null()) return false;
    if (!block_is(block, "text")) continue;
    const Json* text = field(block, "text");
    if (text == nullptr || !text->is_string()) return false;
    if (is_attachment_context(text->as_string())) continue;
    if (!first) joined += "\n\n";
    joined += text->as_string();
    first = false;
  }
  out = replace_markers(replace_markers(joined, false), true);
  return true;
}
[[nodiscard]] Json js_numbers(Json value) {
  if (value.is_integer()) return Json::real(static_cast<double>(value.as_int()));
  if (value.is_array()) {
    Json::Array items;
    for (const Json& item : value.as_array()) items.push_back(js_numbers(item));
    return Json::array(std::move(items));
  }
  if (value.is_object()) {
    Json::Object fields;
    for (const auto& [name, item] : value.as_object()) fields.emplace_back(name, js_numbers(item));
    return Json::object(std::move(fields));
  }
  return value;
}
[[nodiscard]] Json undefined_marker() {
  Json::Object object;
  object.emplace_back("$opaque", Json::string("undefined"));
  return Json::object(std::move(object));
}
[[nodiscard]] Json opaque_map() {
  Json::Object object;
  object.emplace_back("$opaque", Json::string("Map"));
  return Json::object(std::move(object));
}
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
[[nodiscard]] bool is_editable(const Json& message, bool& invalid) {
  if (!message.is_object()) { invalid = true; return false; }
  const Json* source = message.find("source");
  if (source == nullptr || source->is_null()) { invalid = true; return false; }
  if (!source->is_object()) return false;
  const Json* kind = source->find("kind");
  return kind != nullptr && kind->is_string() && kind->as_string() == "user";
}
[[nodiscard]] std::optional<Json> entry(const char* target, const Json& message) {
  std::string text;
  const Json* content = message.is_object() ? message.find("content") : nullptr;
  if (content == nullptr || !transcript_user_text(*content, text)) return std::nullopt;
  Json::Object out;
  const Json* id = message.is_object() ? message.find("id") : nullptr;
  out.emplace_back("id", id != nullptr ? *id : Json::null());
  out.emplace_back("target", Json::string(target));
  out.emplace_back("message", js_numbers(message));
  out.emplace_back("text", Json::string(trim_js(text)));
  return Json::object(std::move(out));
}
[[nodiscard]] const Json* list_field(const Json& inbox, std::string_view name, bool& invalid) {
  if (!inbox.is_object()) { invalid = true; return nullptr; }
  const Json* list = inbox.find(name);
  if (list == nullptr || !list->is_array()) { invalid = true; return nullptr; }
  return list;
}
[[nodiscard]] std::string collapse_preview(std::string_view input) {
  std::string text(input);
  for (char& ch : text) if (ch == '\t') ch = ' ';
  std::string stage; std::size_t index = 0;
  while (index < text.size()) {
    std::size_t next = index; const auto cp = decode_utf8(text, next);
    if (cp.has_value() && is_js_whitespace(*cp)) {
      std::size_t cursor = index; bool newline = false;
      while (cursor < text.size()) {
        std::size_t step = cursor;
        const auto current = decode_utf8(text, step);
        if (!current.has_value() || !is_js_whitespace(*current)) break;
        if (*current == '\n') newline = true;
        cursor = step;
      }
      if (newline) stage += " ↵ ";
      else stage.append(text, index, cursor - index);
      index = cursor;
    } else if (!cp.has_value()) { stage.push_back(text[index]); ++index; }
    else { stage.append(text, index, next - index); index = next; }
  }
  std::string collapsed;
  for (const char ch : stage)
    if (!(ch == ' ' && !collapsed.empty() && collapsed.back() == ' ')) collapsed.push_back(ch);
  return trim_js(collapsed);
}
[[nodiscard]] std::optional<double> parse_digits(std::string_view text, std::size_t& pos) {
  const std::size_t start = pos; double value = 0;
  while (pos < text.size() && ascii_digit(text[pos])) {
    value = value * 10.0 + static_cast<double>(text[pos] - '0'); ++pos;
  }
  if (pos == start) return std::nullopt;
  return value;
}
void scan_marker_ids(std::string_view text, std::vector<double>& ids) {
  std::size_t index = 0;
  while (index < text.size()) {
    if (text[index] != '[') { ++index; continue; }
    std::size_t pos = index + 1;
    bool kind = false;
    for (const std::string_view candidate : {"paste", "image", "file", "code"}) {
      if (text.substr(pos).starts_with(candidate)) { pos += candidate.size(); kind = true; break; }
    }
    if (!kind || !text.substr(pos).starts_with(" #")) { ++index; continue; }
    pos += 2;
    std::size_t end = pos;
    const auto id = parse_digits(text, end);
    if (!id.has_value()) { ++index; continue; }
    ids.push_back(*id);
    index = end;
  }
}
[[nodiscard]] bool match_section(std::string_view text, std::size_t start, double& id,
                                 std::size_t& end) {
  constexpr std::string_view prefix = "<attachment id=\"";
  if (!text.substr(start).starts_with(prefix)) return false;
  std::size_t pos = start + prefix.size();
  const auto parsed_id = parse_digits(text, pos);
  constexpr std::string_view middle = "\" type=\"";
  if (!parsed_id.has_value() || !text.substr(pos).starts_with(middle)) return false;
  pos += middle.size();
  bool found = false;
  for (const std::string_view candidate : {"paste", "image", "file", "code"}) {
    if (text.substr(pos).starts_with(candidate) && pos + candidate.size() < text.size() &&
        text[pos + candidate.size()] == '"') {
      pos += candidate.size() + 1; found = true; break;
    }
  }
  if (!found) return false;
  const std::size_t close_header = text.find('>', pos);
  if (close_header == std::string_view::npos) return false;
  const std::size_t close_tag = text.find("</attachment>", close_header + 1);
  if (close_tag == std::string_view::npos) return false;
  id = *parsed_id;
  end = close_tag + std::string_view("</attachment>").size();
  return true;
}
[[nodiscard]] std::string keep_referenced_sections(std::string_view text,
                                                   const std::vector<double>& referenced,
                                                   bool& any) {
  std::string out; std::size_t index = 0;
  while (index < text.size()) {
    if (text[index] == '<') {
      double id = 0;
      std::size_t end = 0;
      if (match_section(text, index, id, end)) {
        bool found = false;
        for (const double item : referenced) if (item == id) { found = true; break; }
        if (found) { any = true; out.append(text.substr(index, end - index)); }
        index = end;
        continue;
      }
    }
    out.push_back(text[index]); ++index;
  }
  return out;
}
[[nodiscard]] std::string collapse_newlines(std::string_view text) {
  std::string out; out.reserve(text.size());
  for (std::size_t index = 0; index < text.size();) {
    if (text[index] != '\n') { out.push_back(text[index++]); continue; }
    const std::size_t start = index;
    while (index < text.size() && text[index] == '\n') ++index;
    if (index - start >= 3) out += "\n\n";
    else out.append(text, start, index - start);
  }
  return out;
}
[[nodiscard]] bool contains(const std::vector<double>& values, double value) {
  for (const double item : values) if (item == value) return true;
  return false;
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> editableQueueText(const cppan::Json& content) {
  std::string text;
  if (!transcript_user_text(content, text)) return cppan::unexpected(type_error("content is not iterable"));
  return trim_js(text);
}
[[nodiscard]] cppan::Result<std::string> recalledQueueDraft(const cppan::Json& texts,
                                                            std::string_view draft) {
  if (!texts.is_array()) return cppan::unexpected(type_error("texts.filter is not a function"));
  std::string queued;
  bool first = true;
  for (const Json& item : texts.as_array()) {
    if (!item.is_string()) return cppan::unexpected(type_error("text.trim is not a function"));
    if (trim_js(item.as_string()).empty()) continue;
    if (!first) queued += "\n\n";
    queued += item.as_string();
    first = false;
  }
  if (queued.empty()) return std::string(draft);
  if (trim_js(draft).empty()) return queued;
  return queued + "\n\n" + std::string(draft);
}
[[nodiscard]] cppan::Result<std::string> queuedPreviewText(std::string_view text,
                                                           std::optional<double> limit) {
  std::string collapsed = collapse_preview(text);
  if (!limit.has_value()) return collapsed;
  const std::size_t length = utf16_length(collapsed);
  if (static_cast<double>(length) <= *limit) return collapsed;
  const double raw_end = *limit - 1.0;
  const double end = std::isnan(raw_end) || raw_end <= 0.0 ? 0.0 : raw_end;
  return utf16_prefix(collapsed, static_cast<std::size_t>(end)) + "…";
}
[[nodiscard]] cppan::Result<cppan::Json> queuedUserMessages(const cppan::Json& inbox) {
  bool invalid = false;
  const Json* next_step = list_field(inbox, "nextStep", invalid);
  if (invalid) return cppan::unexpected(type_error("inbox is not valid"));
  const Json* next_turn = list_field(inbox, "nextTurn", invalid);
  if (invalid) return cppan::unexpected(type_error("inbox is not valid"));
  Json::Array entries;
  for (const auto& item : {std::pair<const Json*, const char*>{next_step, "next-step"},
                           {next_turn, "next-turn"}}) {
    if (!item.first->is_array()) return cppan::unexpected(type_error("inbox is not valid"));
    for (const Json& message : item.first->as_array()) {
      bool bad = false;
      const bool editable = is_editable(message, bad);
      if (bad) return cppan::unexpected(type_error("message is not valid"));
      if (!editable) continue;
      auto value = entry(item.second, message);
      if (!value.has_value()) return cppan::unexpected(type_error("message content is invalid"));
      entries.push_back(std::move(*value));
    }
  }
  return Json::array(std::move(entries));
}
[[nodiscard]] cppan::Result<cppan::Json> lastQueuedUserMessage(const cppan::Json& inbox) {
  bool invalid = false;
  const Json* next_step = list_field(inbox, "nextStep", invalid);
  if (invalid) return cppan::unexpected(type_error("inbox is not valid"));
  const Json* next_turn = list_field(inbox, "nextTurn", invalid);
  if (invalid) return cppan::unexpected(type_error("inbox is not valid"));
  for (const auto& item : {std::pair<const Json*, const char*>{next_step, "next-step"},
                           {next_turn, "next-turn"}}) {
    const auto& list = item.first->as_array();
    for (std::size_t index = list.size(); index > 0; --index) {
      const Json& message = list[index - 1];
      bool bad = false;
      const bool editable = is_editable(message, bad);
      if (bad) return cppan::unexpected(type_error("message is not valid"));
      if (!editable) continue;
      auto value = entry(item.second, message);
      if (!value.has_value()) return cppan::unexpected(type_error("message content is invalid"));
      return std::move(*value);
    }
  }
  return undefined_marker();
}
[[nodiscard]] cppan::Result<cppan::Json> recalledExtraBlocks(const cppan::Json& content) {
  if (!content.is_array()) return cppan::unexpected(type_error("content.filter is not a function"));
  Json::Array kept;
  for (const Json& block : content.as_array()) {
    if (block.is_null()) return cppan::unexpected(type_error("cannot read properties of null"));
    if (!block_is(block, "text")) { kept.push_back(js_numbers(block)); continue; }
    const Json* text = field(block, "text");
    if (text == nullptr || !text->is_string()) {
      return cppan::unexpected(type_error("block.text is not a string"));
    }
    if (is_attachment_context(text->as_string())) kept.push_back(js_numbers(block));
  }
  return Json::array(std::move(kept));
}
[[nodiscard]] cppan::Result<std::vector<double>> queuedAttachmentIds(const cppan::Json& content) {
  if (!content.is_array()) return cppan::unexpected(type_error("content is not iterable"));
  std::vector<double> ids;
  for (const Json& block : content.as_array()) {
    if (block.is_null()) return cppan::unexpected(type_error("cannot read properties of null"));
    if (!block_is(block, "text")) continue;
    const Json* text = field(block, "text");
    if (text == nullptr || !text->is_string()) {
      return cppan::unexpected(type_error("block.text.matchAll is not a function"));
    }
    scan_marker_ids(text->as_string(), ids);
  }
  return ids;
}
[[nodiscard]] cppan::Result<cppan::Json> recalledMarkerKinds(const cppan::Json& extras) {
  if (!extras.is_array()) return cppan::unexpected(type_error("extras is not iterable"));
  // The JSON wire records a ReadonlyMap as {"$opaque":"Map"}; its entries are not observable there.
  return opaque_map();
}
[[nodiscard]] cppan::Result<cppan::Json> mergeRecalledBlocks(const cppan::Json& blocks,
                                                             const cppan::Json& extras) {
  if (!blocks.is_array()) return cppan::unexpected(type_error("blocks is not iterable"));
  if (!extras.is_array()) return cppan::unexpected(type_error("extras is not iterable"));
  if (extras.as_array().empty()) return js_numbers(blocks);
  std::vector<double> referenced;
  for (const Json& block : blocks.as_array()) {
    if (block.is_null()) return cppan::unexpected(type_error("cannot read properties of null"));
    if (!block_is(block, "text")) continue;
    const Json* text = field(block, "text");
    if (text == nullptr || !text->is_string()) {
      return cppan::unexpected(type_error("block.text.matchAll is not a function"));
    }
    scan_marker_ids(text->as_string(), referenced);
  }
  if (referenced.empty()) return js_numbers(blocks);
  std::vector<double> image_ids;
  std::vector<double> file_ids;
  for (const Json& block : extras.as_array()) {
    if (block.is_null()) return cppan::unexpected(type_error("cannot read properties of null"));
    if (!block_is(block, "text")) continue;
    const Json* text = field(block, "text");
    if (text == nullptr || !text->is_string()) {
      return cppan::unexpected(type_error("block.text is not a string"));
    }
    if (!is_attachment_context(text->as_string())) continue;
    const std::string_view value = text->as_string();
    std::size_t index = 0;
    constexpr std::string_view prefix = "<attachment id=\"";
    while (index < value.size()) {
      if (!value.substr(index).starts_with(prefix)) { ++index; continue; }
      std::size_t pos = index + prefix.size();
      const auto id = parse_digits(value, pos);
      constexpr std::string_view middle = "\" type=\"";
      if (!id.has_value() || !value.substr(pos).starts_with(middle)) { ++index; continue; }
      pos += middle.size();
      for (const std::string_view candidate : {"paste", "image", "file", "code"}) {
        if (value.substr(pos).starts_with(candidate) && pos + candidate.size() < value.size() &&
            value[pos + candidate.size()] == '"') {
          if (candidate == "image") image_ids.push_back(*id);
          else if (candidate == "file") file_ids.push_back(*id);
          pos += candidate.size() + 1;
          break;
        }
      }
      index = pos;
    }
  }
  Json::Array kept;
  std::size_t images = 0;
  std::size_t files = 0;
  for (const Json& block : extras.as_array()) {
    if (block.is_null()) return cppan::unexpected(type_error("cannot read properties of null"));
    if (block_is(block, "text")) {
      const Json* text = field(block, "text");
      if (text == nullptr || !text->is_string()) {
        return cppan::unexpected(type_error("block.text is not a string"));
      }
      if (!is_attachment_context(text->as_string())) continue;
      bool any = false;
      const std::string replaced = keep_referenced_sections(text->as_string(), referenced, any);
      const std::string trimmed = trim_js(collapse_newlines(replaced));
      if (any && !trimmed.empty()) {
        Json::Object object;
        object.emplace_back("type", Json::string("text"));
        object.emplace_back("text", Json::string(trimmed));
        kept.push_back(Json::object(std::move(object)));
      }
      continue;
    }
    if (block_is(block, "image")) {
      const bool has_id = images < image_ids.size();
      const double id = has_id ? image_ids[images] : 0.0;
      ++images;
      if (!has_id || contains(referenced, id)) kept.push_back(js_numbers(block));
      continue;
    }
    if (block_is(block, "file")) {
      const bool has_id = files < file_ids.size();
      const double id = has_id ? file_ids[files] : 0.0;
      ++files;
      if (!has_id || contains(referenced, id)) kept.push_back(js_numbers(block));
      continue;
    }
    kept.push_back(js_numbers(block));
  }
  Json::Array out = js_numbers(blocks).as_array();
  for (Json& item : kept) out.push_back(std::move(item));
  return Json::array(std::move(out));
}
}  // namespace queue
