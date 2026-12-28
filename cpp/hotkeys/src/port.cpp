// Port of src.terminal.chat.composer.hotkeys (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module hotkeys;
namespace hotkeys {
namespace {
using cppan::Json;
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
[[nodiscard]] int codepoint_width(std::uint32_t cp) {
  if (cp < 0x20 || (cp >= 0x7F && cp <= 0x9F)) return 0;
  if ((cp >= 0x0300 && cp <= 0x036F) || (cp >= 0x1AB0 && cp <= 0x1AFF) ||
      (cp >= 0x1DC0 && cp <= 0x1DFF) || (cp >= 0x200B && cp <= 0x200F) ||
      (cp >= 0x202A && cp <= 0x202E) || (cp >= 0x2060 && cp <= 0x206F) ||
      (cp >= 0x20D0 && cp <= 0x20FF) || (cp >= 0xFE00 && cp <= 0xFE0F) ||
      (cp >= 0xFE20 && cp <= 0xFE2F) || cp == 0xFEFF) return 0;
  if ((cp >= 0x1100 && cp <= 0x115F) || cp == 0x2329 || cp == 0x232A ||
      (cp >= 0x2E80 && cp <= 0xA4CF && cp != 0x303F) || (cp >= 0xAC00 && cp <= 0xD7A3) ||
      (cp >= 0xF900 && cp <= 0xFAFF) || (cp >= 0xFE10 && cp <= 0xFE19) ||
      (cp >= 0xFE30 && cp <= 0xFE6F) || (cp >= 0xFF00 && cp <= 0xFF60) ||
      (cp >= 0xFFE0 && cp <= 0xFFE6) || (cp >= 0x1F300 && cp <= 0x1FAFF) ||
      (cp >= 0x20000 && cp <= 0x3FFFD)) return 2;
  return 1;
}
[[nodiscard]] int visible_width(std::string_view text) {
  int width = 0;
  std::size_t index = 0;
  while (index < text.size()) {
    const unsigned char byte = static_cast<unsigned char>(text[index]);
    if (byte == 0x1B) {
      ++index;
      if (index >= text.size()) break;
      if (text[index] == '[') {
        ++index;
        while (index < text.size()) {
          const unsigned char final = static_cast<unsigned char>(text[index]);
          ++index;
          if (final >= 0x40 && final <= 0x7E) break;
        }
        continue;
      }
      if (text[index] == ']' || text[index] == 'P' || text[index] == '_' || text[index] == '^') {
        ++index;
        while (index < text.size()) {
          if (text[index] == '\a') { ++index; break; }
          if (text[index] == 0x1B && index + 1 < text.size() && text[index + 1] == '\\') {
            index += 2;
            break;
          }
          ++index;
        }
        continue;
      }
      ++index;
      continue;
    }
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { width += 1; ++index; continue; }
    width += codepoint_width(*cp);
    index = next;
  }
  return width;
}
[[nodiscard]] std::string text_of(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_string()) return value->as_string();
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_number()) return std::to_string(static_cast<std::int64_t>(value->as_number()));
  return "";
}
[[nodiscard]] Json section_row(std::string title) {
  return Json::object({{"text", Json::string(std::move(title))}, {"bold", Json::boolean(true)}, {"selectable", Json::boolean(false)}});
}
[[nodiscard]] Json plain_row(std::string text) {
  return Json::object({{"text", Json::string(std::move(text))}, {"selectable", Json::boolean(false)}});
}
[[nodiscard]] cppan::PortError type_error(std::string message) { return cppan::PortError{"TypeError", std::move(message)}; }
struct Item { std::string keys; std::string action; };
struct Group { std::string title; std::vector<Item> items; };
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> hotkeyRows(const cppan::Json& groups) {
  if (!groups.is_array()) return cppan::unexpected(type_error(groups.is_null() ? "Cannot read properties of null (reading 'flatMap')" : "groups.flatMap is not a function"));
  std::vector<Group> parsed;
  int max_width = 0;
  for (const Json& group : groups.as_array()) {
    if (!group.is_object()) {
      return cppan::unexpected(type_error("Cannot read properties of null (reading 'items')"));
    }
    const Json* title = group.find("title");
    const Json* items = group.find("items");
    if (items == nullptr || !items->is_array()) {
      return cppan::unexpected(type_error("group.items is not iterable"));
    }
    Group parsed_group;
    parsed_group.title = text_of(title);
    for (const Json& item : items->as_array()) {
      if (!item.is_object()) {
        return cppan::unexpected(type_error("Cannot read properties of null (reading 'keys')"));
      }
      const Json* keys = item.find("keys");
      const Json* action = item.find("action");
      parsed_group.items.push_back(Item{text_of(keys), text_of(action)});
      max_width = std::max(max_width, visible_width(parsed_group.items.back().keys));
    }
    parsed.push_back(std::move(parsed_group));
  }
  Json::Array rows;
  for (const Group& group : parsed) {
    if (!rows.empty()) rows.push_back(plain_row(""));
    rows.push_back(section_row(group.title));
    for (const Item& item : group.items) {
      const int padding = std::max(0, max_width - visible_width(item.keys)) + 2;
      rows.push_back(plain_row("  " + item.keys + std::string(static_cast<std::size_t>(padding), ' ') + item.action));
    }
  }
  return Json::array(std::move(rows));
}
}  // namespace hotkeys
