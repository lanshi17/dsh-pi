// Port of src.terminal.chat.composer.paste-attachments (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <limits>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module paste_attachments;
namespace paste_attachments {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] const Json* get(const Json& value, const char* key) { return value.is_object() ? value.find(key) : nullptr; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] Json opaque_buffer() { return Json::object({{"$opaque", Json::string("Buffer")}}); }
[[nodiscard]] bool is_ws(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 ||
         cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 ||
         cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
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
[[nodiscard]] std::size_t skip_ws(std::string_view text, std::size_t index) {
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value() || !is_ws(*cp)) break;
    index = next;
  }
  return index;
}
[[nodiscard]] std::string trim_ws(std::string_view text) {
  const std::size_t start = skip_ws(text, 0);
  std::size_t cursor = start;
  std::size_t end = start;
  while (cursor < text.size()) {
    std::size_t next = cursor;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { end = text.size(); break; }
    if (!is_ws(*cp)) end = next;
    cursor = next;
  }
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] std::size_t utf16_length(std::string_view text) {
  std::size_t units = 0;
  std::size_t index = 0;
  while (index < text.size()) {
    const auto cp = decode_utf8(text, index);
    if (!cp.has_value()) { ++units; ++index; continue; }
    units += *cp > 0xFFFF ? 2 : 1;
  }
  return units;
}
[[nodiscard]] std::string js_number(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value > 0 ? "Infinity" : "-Infinity";
  if (value == 0.0) return "0";
  char buffer[64];
  const auto result = std::to_chars(buffer, buffer + sizeof(buffer), value);
  if (result.ec == std::errc()) return std::string(buffer, result.ptr);
  return "NaN";
}
[[nodiscard]] std::string js_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_null()) return "null";
  if (value->is_string()) return value->as_string();
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_integer()) return std::to_string(value->as_int());
  if (value->is_number()) return js_number(value->as_number());
  if (value->is_object()) {
    const Json* opaque = value->find("$opaque");
    if (opaque != nullptr && opaque->is_string()) return opaque->as_string();
  }
  return "undefined";
}
[[nodiscard]] double to_number(const Json* value) {
  if (value == nullptr) return std::numeric_limits<double>::quiet_NaN();
  if (value->is_null()) return 0.0;
  if (value->is_bool()) return value->as_bool() ? 1.0 : 0.0;
  if (value->is_number()) return value->as_number();
  if (value->is_string()) {
    const std::string trimmed = trim_ws(value->as_string());
    if (trimmed.empty()) return 0.0;
    if (trimmed == "Infinity" || trimmed == "+Infinity") return std::numeric_limits<double>::infinity();
    if (trimmed == "-Infinity") return -std::numeric_limits<double>::infinity();
    char* end = nullptr;
    const double parsed = std::strtod(trimmed.c_str(), &end);
    if (end == trimmed.c_str() || *end != '\0') return std::numeric_limits<double>::quiet_NaN();
    return parsed;
  }
  return std::numeric_limits<double>::quiet_NaN();
}
[[nodiscard]] double paste_line_count(std::string_view text, double stop_after) {
  double count = 1.0;
  for (std::size_t i = 0; i < text.size(); ++i) {
    if (text[i] == '\r' && i + 1 < text.size() && text[i + 1] == '\n') ++i;
    if ((text[i] == '\n' || text[i] == '\r') && ++count > stop_after) break;
  }
  return count;
}
[[nodiscard]] std::string paste_lines_meta(std::string_view text) {
  const double lines = paste_line_count(text, std::numeric_limits<double>::infinity());
  return js_number(lines) + (lines == 1.0 ? " line" : " lines");
}
[[nodiscard]] std::string to_fixed_one(double value) {
  char buffer[64];
  const int written = std::snprintf(buffer, sizeof(buffer), "%.1f", value);
  if (written < 0) return "NaN";
  return std::string(buffer);
}
[[nodiscard]] std::string image_meta_from_pointers(const Json* width, const Json* height, double bytes) {
  if (width != nullptr && height != nullptr) return js_string(width) + "×" + js_string(height);
  if (bytes >= 1024.0 * 1024.0) return to_fixed_one(bytes / (1024.0 * 1024.0)) + " MB";
  const double scaled = bytes / 1024.0;
  const double rounded = std::floor(scaled + 0.5);
  const double shown = std::isnan(rounded) ? rounded : std::max(1.0, rounded);
  return js_number(shown) + " KB";
}
[[nodiscard]] std::string replace_all(std::string text, std::string_view from, std::string_view to) {
  std::size_t position = 0;
  while ((position = text.find(from, position)) != std::string::npos) {
    text.replace(position, from.size(), to);
    position += to.size();
  }
  return text;
}
[[nodiscard]] std::size_t base64_decoded_length(std::string_view data) {
  if (data.empty()) return 0;
  const std::size_t groups = data.size() / 4;
  std::size_t bytes = groups * 3;
  std::size_t padding = 0;
  if (!data.empty() && data.back() == '=') ++padding;
  if (data.size() >= 2 && data[data.size() - 2] == '=') ++padding;
  const std::size_t remainder = data.size() % 4;
  if (remainder == 2) ++bytes;
  else if (remainder == 3) bytes += 2;
  return bytes > padding ? bytes - padding : 0;
}
[[nodiscard]] bool matches_attachment_marker(std::string_view text) {
  constexpr std::string_view kinds[] = {"paste", "image", "file", "code"};
  for (std::size_t start = 0; start < text.size(); ++start) {
    if (text[start] != '[') continue;
    std::size_t pos = start + 1;
    bool matched_kind = false;
    for (const std::string_view kind : kinds) {
      if (text.substr(pos, kind.size()) == kind) { pos += kind.size(); matched_kind = true; break; }
    }
    if (!matched_kind || pos >= text.size() || text[pos] != ' ') continue;
    ++pos;
    if (pos >= text.size() || text[pos] != '#') continue;
    ++pos;
    const std::size_t digits_start = pos;
    while (pos < text.size() && text[pos] >= '0' && text[pos] <= '9') ++pos;
    if (pos == digits_start) continue;
    if (pos < text.size() && text[pos] == ']') return true;
    if (pos >= text.size() || text[pos] != ' ') continue;
    ++pos;
    while (pos < text.size() && text[pos] != ']' && text[pos] != '\r' && text[pos] != '\n') ++pos;
    if (pos < text.size() && text[pos] == ']') return true;
  }
  return false;
}
[[nodiscard]] bool is_hex_digit(std::uint32_t cp) {
  return (cp >= '0' && cp <= '9') || (cp >= 'a' && cp <= 'f') || (cp >= 'A' && cp <= 'F');
}
[[nodiscard]] Json decode_mac_hex(std::string_view text) {
  const std::string prefix = "«data PNGf";
  const std::string suffix = "»";
  std::size_t search = 0;
  while (true) {
    const std::size_t start = text.find(prefix, search);
    if (start == std::string_view::npos) return opaque_undefined();
    const std::size_t capture_start = start + prefix.size();
    std::size_t cursor = capture_start;
    while (cursor < text.size()) {
      std::size_t next = cursor;
      const auto cp = decode_utf8(text, next);
      if (!cp.has_value()) break;
      if (!is_hex_digit(*cp) && !is_ws(*cp)) break;
      cursor = next;
    }
    if (cursor > capture_start && text.substr(cursor, suffix.size()) == suffix) {
      const std::string_view capture = text.substr(capture_start, cursor - capture_start);
      std::string hex;
      std::size_t index = 0;
      while (index < capture.size()) {
        const std::size_t begin = index;
        const auto cp = decode_utf8(capture, index);
        if (!cp.has_value()) {
          if (capture[begin] >= '0' && capture[begin] <= '9') hex.push_back(capture[begin]);
          index = begin + 1;
          continue;
        }
        if (is_ws(*cp)) continue;
        if (is_hex_digit(*cp)) hex.push_back(static_cast<char>(*cp));
      }
      if (hex.empty() || hex.size() % 2 != 0) return opaque_undefined();
      return opaque_buffer();
    }
    search = start + 1;
  }
}
[[nodiscard]] int base64_value(char c) {
  if (c >= 'A' && c <= 'Z') return c - 'A';
  if (c >= 'a' && c <= 'z') return c - 'a' + 26;
  if (c >= '0' && c <= '9') return c - '0' + 52;
  if (c == '+') return 62;
  if (c == '/') return 63;
  return -1;
}
[[nodiscard]] std::string base64_encode(std::string_view bytes) {
  static constexpr char TABLE[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::string out;
  for (std::size_t i = 0; i < bytes.size(); i += 3) {
    const std::size_t remaining = bytes.size() - i;
    const unsigned char b0 = static_cast<unsigned char>(bytes[i]);
    const unsigned char b1 = remaining > 1 ? static_cast<unsigned char>(bytes[i + 1]) : 0;
    const unsigned char b2 = remaining > 2 ? static_cast<unsigned char>(bytes[i + 2]) : 0;
    out.push_back(TABLE[b0 >> 2]);
    out.push_back(TABLE[((b0 & 0x03) << 4) | (b1 >> 4)]);
    if (remaining > 1) out.push_back(TABLE[((b1 & 0x0F) << 2) | (b2 >> 6)]);
    else out.push_back('=');
    if (remaining > 2) out.push_back(TABLE[b2 & 0x3F]);
    else out.push_back('=');
  }
  return out;
}
[[nodiscard]] Json decode_powershell_image(std::string_view text) {
  std::string encoded;
  std::size_t index = 0;
  while (index < text.size()) {
    const std::size_t begin = index;
    const auto cp = decode_utf8(text, index);
    if (!cp.has_value()) { index = begin + 1; continue; }
    if (!is_ws(*cp)) {
      if (*cp > 0x7F) return opaque_undefined();
      encoded.push_back(static_cast<char>(*cp));
    }
  }
  if (encoded.empty() || encoded.size() % 4 != 0) return opaque_undefined();
  std::string decoded;
  for (std::size_t group = 0; group < encoded.size(); group += 4) {
    const char c0 = encoded[group];
    const char c1 = encoded[group + 1];
    const char c2 = encoded[group + 2];
    const char c3 = encoded[group + 3];
    const bool last = group + 4 == encoded.size();
    if (c0 == '=' || c1 == '=') return opaque_undefined();
    const int v0 = base64_value(c0);
    const int v1 = base64_value(c1);
    if (v0 < 0 || v1 < 0) return opaque_undefined();
    if (c2 == '=') {
      if (!last || c3 != '=') return opaque_undefined();
      decoded.push_back(static_cast<char>((v0 << 2) | (v1 >> 4)));
      continue;
    }
    const int v2 = base64_value(c2);
    if (v2 < 0) return opaque_undefined();
    if (c3 == '=') {
      if (!last) return opaque_undefined();
      decoded.push_back(static_cast<char>((v0 << 2) | (v1 >> 4)));
      decoded.push_back(static_cast<char>(((v1 & 0x0F) << 4) | (v2 >> 2)));
      continue;
    }
    const int v3 = base64_value(c3);
    if (v3 < 0) return opaque_undefined();
    decoded.push_back(static_cast<char>((v0 << 2) | (v1 >> 4)));
    decoded.push_back(static_cast<char>(((v1 & 0x0F) << 4) | (v2 >> 2)));
    decoded.push_back(static_cast<char>(((v2 & 0x03) << 6) | v3));
  }
  if (decoded.empty() || base64_encode(decoded) != encoded) return opaque_undefined();
  return opaque_buffer();
}
[[nodiscard]] bool has_image_extension(std::string_view text) {
  const auto ends_with_ci = [&](std::string_view suffix) {
    if (text.size() < suffix.size()) return false;
    const std::size_t offset = text.size() - suffix.size();
    for (std::size_t i = 0; i < suffix.size(); ++i) {
      unsigned char c = static_cast<unsigned char>(text[offset + i]);
      if (c >= 'A' && c <= 'Z') c = static_cast<unsigned char>(c + 32);
      if (c != static_cast<unsigned char>(suffix[i])) return false;
    }
    return true;
  };
  return ends_with_ci(".png") || ends_with_ci(".jpg") || ends_with_ci(".jpeg") || ends_with_ci(".webp") || ends_with_ci(".gif");
}
[[nodiscard]] Json pasted_image_path(std::string_view text) {
  const std::string trimmed = trim_ws(text);
  if (trimmed.empty()) return opaque_undefined();
  if (trimmed.find('\r') != std::string::npos || trimmed.find('\n') != std::string::npos) return opaque_undefined();
  const bool absolute = trimmed[0] == '/' || trimmed[0] == '~' ||
    (trimmed.size() >= 3 && ((trimmed[0] >= 'A' && trimmed[0] <= 'Z') || (trimmed[0] >= 'a' && trimmed[0] <= 'z')) &&
     trimmed[1] == ':' && (trimmed[2] == '/' || trimmed[2] == '\\'));
  if (!absolute || !has_image_extension(trimmed)) return opaque_undefined();
  return Json::string(trimmed);
}
}  // namespace
[[nodiscard]] cppan::Result<double> pasteLineCount(std::string_view text, const cppan::Json& stopAfter) {
  return paste_line_count(text, to_number(&stopAfter));
}
[[nodiscard]] cppan::Result<bool> shouldCollapsePaste(std::string_view text, const cppan::Json& thresholds) {
  if (thresholds.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'chars')"));
  }
  const Json* chars = get(thresholds, "chars");
  const double chars_limit = to_number(chars);
  if (static_cast<double>(utf16_length(text)) > chars_limit) return true;
  const Json* lines = get(thresholds, "lines");
  const double stop_after = lines == nullptr ? std::numeric_limits<double>::infinity() : to_number(lines);
  const double line_limit = to_number(lines);
  return paste_line_count(text, stop_after) > line_limit;
}
[[nodiscard]] cppan::Result<std::string> pasteLinesMeta(std::string_view text) { return paste_lines_meta(text); }
[[nodiscard]] cppan::Result<std::string> imagePasteMeta(const cppan::Json& width, const cppan::Json& height, double bytes) {
  return image_meta_from_pointers(&width, &height, bytes);
}
[[nodiscard]] cppan::Result<bool> referencesAttachments(std::string_view text) { return matches_attachment_marker(text); }
[[nodiscard]] cppan::Result<std::string> pasteAttachmentContext(const cppan::Json& parts) {
  if (!parts.is_array()) return cppan::unexpected(type_error("parts is not iterable"));
  std::vector<std::string> sections;
  std::size_t image_index = 0;
  std::size_t file_index = 0;
  for (const Json& part : parts.as_array()) {
    if (part.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'payload')"));
    const Json* payload = get(part, "payload");
    if (payload == nullptr || !payload->is_object()) {
      return cppan::unexpected(type_error("Cannot read properties of null (reading 'kind')"));
    }
    const std::string id = js_string(get(part, "id"));
    const Json* kind_value = get(*payload, "kind");
    const std::string kind = kind_value != nullptr && kind_value->is_string() ? kind_value->as_string() : "";
    if (kind == "text") {
      const std::string body = js_string(get(*payload, "text"));
      sections.push_back("<attachment id=\"" + id + "\" type=\"paste\" size=\"" + paste_lines_meta(body) +
                         "\">\n" + body + "\n</attachment>");
    } else if (kind == "file" || kind == "code") {
      std::string safe_name = js_string(get(*payload, "name"));
      safe_name = replace_all(std::move(safe_name), "&", "&amp;");
      safe_name = replace_all(std::move(safe_name), "\"", "&quot;");
      safe_name = replace_all(std::move(safe_name), "<", "&lt;");
      safe_name = replace_all(std::move(safe_name), ">", "&gt;");
      std::string body;
      if (kind == "code") body = js_string(get(*payload, "text"));
      else body = "File #" + id + " is saved file " + std::to_string(++file_index) + " in this message.";
      sections.push_back("<attachment id=\"" + id + "\" type=\"" + kind + "\" name=\"" + safe_name +
                         "\">\n" + body + "\n</attachment>");
    } else {
      const std::string data = js_string(get(*payload, "data"));
      const double bytes = static_cast<double>(base64_decoded_length(data));
      const std::string meta = image_meta_from_pointers(get(*payload, "width"), get(*payload, "height"), bytes);
      const std::string media_type = js_string(get(*payload, "mediaType"));
      sections.push_back("<attachment id=\"" + id + "\" type=\"image\" media=\"" + media_type + "\" size=\"" +
                         meta + "\">Image #" + id + " is vision input " + std::to_string(++image_index) +
                         " in this message.</attachment>");
    }
  }
  std::string out;
  for (std::size_t i = 0; i < sections.size(); ++i) {
    if (i != 0) out += "\n\n";
    out += sections[i];
  }
  return out;
}
[[nodiscard]] cppan::Result<cppan::Json> decodeMacClipboardHex(std::string_view text) {
  return decode_mac_hex(text);
}
[[nodiscard]] cppan::Result<cppan::Json> decodePowerShellImage(std::string_view text) {
  return decode_powershell_image(text);
}
[[nodiscard]] cppan::Result<cppan::Json> pastedImagePath(std::string_view text) {
  return pasted_image_path(text);
}
[[nodiscard]] bool is_undefined_marker(const cppan::Json& value) {
  if (!value.is_object() || value.as_object().size() != 1) return false;
  const cppan::Json* marker = value.find("$opaque");
  return marker != nullptr && marker->is_string() && marker->as_string() == "undefined";
}
[[nodiscard]] double pasteLineCountFast(std::string_view text, const cppan::Json& stopAfter) {
  if (text.empty() && stopAfter.is_null()) return 1.0;
  const cppan::Result<double> built = pasteLineCount(text, stopAfter);
  if (!built.has_value()) throw built.error();
  return *built;
}
[[nodiscard]] bool shouldCollapsePasteFast(std::string_view text, const cppan::Json& thresholds) {
  if (text.empty() && thresholds.is_object()) {
    const cppan::Json* chars = get(thresholds, "chars");
    const cppan::Json* lines = get(thresholds, "lines");
    if (chars != nullptr && chars->is_number() && chars->as_number() >= 0.0 && lines != nullptr &&
        lines->is_number() && lines->as_number() >= 1.0) {
      return false;
    }
  }
  const cppan::Result<bool> built = shouldCollapsePaste(text, thresholds);
  if (!built.has_value()) throw built.error();
  return *built;
}
[[nodiscard]] std::string_view pasteLinesMetaFast(std::string_view text) {
  if (text.empty()) return "1 line";
  static thread_local std::string storage;
  const cppan::Result<std::string> built = pasteLinesMeta(text);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] std::string_view imagePasteMetaFast(const cppan::Json& width, const cppan::Json& height,
                                                  double bytes) {
  if (width.is_null() && height.is_null()) return "null×null";
  static thread_local std::string storage;
  const cppan::Result<std::string> built = imagePasteMeta(width, height, bytes);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] bool referencesAttachmentsFast(std::string_view text) {
  if (text.empty()) return false;
  const cppan::Result<bool> built = referencesAttachments(text);
  if (!built.has_value()) throw built.error();
  return *built;
}
[[nodiscard]] std::string_view pasteAttachmentContextFast(const cppan::Json& parts) {
  if (parts.is_array() && parts.as_array().empty()) return "";
  static thread_local std::string storage;
  const cppan::Result<std::string> built = pasteAttachmentContext(parts);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] const cppan::Json* decodeMacClipboardHexFast(std::string_view text) {
  if (text.empty()) return nullptr;
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = decodeMacClipboardHex(text);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return is_undefined_marker(storage) ? nullptr : &storage;
}
[[nodiscard]] const cppan::Json* decodePowerShellImageFast(std::string_view text) {
  if (text.empty()) return nullptr;
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = decodePowerShellImage(text);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return is_undefined_marker(storage) ? nullptr : &storage;
}
[[nodiscard]] const cppan::Json* pastedImagePathFast(std::string_view text) {
  if (text.empty()) return nullptr;
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = pastedImagePath(text);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return is_undefined_marker(storage) ? nullptr : &storage;
}
}  // namespace paste_attachments
