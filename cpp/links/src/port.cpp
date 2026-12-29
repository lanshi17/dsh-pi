// Port of src.terminal.chat.workspace.links (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module links;
namespace links {
namespace {
using cppan::Json;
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
  index += length; return cp;
}
[[nodiscard]] char ascii_lower(char value) {
  return value >= 'A' && value <= 'Z' ? static_cast<char>(value - 'A' + 'a') : value;
}
[[nodiscard]] bool starts_ci(std::string_view text, std::string_view prefix) {
  if (text.size() < prefix.size()) return false;
  for (std::size_t index = 0; index < prefix.size(); ++index) {
    if (ascii_lower(text[index]) != ascii_lower(prefix[index])) return false;
  }
  return true;
}
[[nodiscard]] bool is_word(char ch) {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '_';
}
[[nodiscard]] Json undefined_marker() {
  Json::Object object;
  object.emplace_back("$opaque", Json::string("undefined"));
  return Json::object(std::move(object));
}
[[nodiscard]] Json opaque_marker(std::string_view kind) {
  Json::Object object;
  object.emplace_back("$opaque", Json::string(std::string(kind)));
  return Json::object(std::move(object));
}
[[nodiscard]] std::size_t utf16_length(std::string_view text) {
  std::size_t units = 0, index = 0;
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    units += !cp.has_value() ? 1 : (*cp > 0xFFFF ? 2 : 1);
    index = !cp.has_value() ? index + 1 : next;
  }
  return units;
}
[[nodiscard]] bool valid_port(std::string_view port);
[[nodiscard]] bool valid_url(std::string_view raw) {
  for (const char ch : raw) {
    const unsigned char byte = static_cast<unsigned char>(ch);
    if (byte <= 0x1F || byte == 0x7F) return false;
  }
  while (!raw.empty() && raw.front() == ' ') raw.remove_prefix(1);
  while (!raw.empty() && raw.back() == ' ') raw.remove_suffix(1);
  const std::size_t colon = raw.find(':');
  if (colon == std::string_view::npos || colon == 0) return false;
  const char first = raw[0];
  if (!((first >= 'a' && first <= 'z') || (first >= 'A' && first <= 'Z'))) return false;
  for (std::size_t index = 1; index < colon; ++index) {
    const char ch = raw[index];
    if (!((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') ||
          ch == '+' || ch == '-' || ch == '.')) return false;
  }
  std::string scheme;
  for (std::size_t index = 0; index < colon; ++index) scheme.push_back(ascii_lower(raw[index]));
  if (scheme != "http" && scheme != "https") return false;
  std::string_view rest = raw.substr(colon + 1);
  std::size_t skip = 0;
  while (skip < rest.size() && (rest[skip] == '/' || rest[skip] == '\\')) ++skip;
  rest.remove_prefix(skip);
  if (rest.empty()) return false;
  std::size_t end = 0;
  while (end < rest.size() && rest[end] != '/' && rest[end] != '\\' && rest[end] != '?' && rest[end] != '#') ++end;
  const std::string_view authority = rest.substr(0, end);
  if (authority.empty()) return false;
  std::string_view hostport = authority;
  const std::size_t at = authority.rfind('@');
  if (at != std::string_view::npos) hostport = authority.substr(at + 1);
  if (hostport.empty()) return false;
  bool ipv6 = false;
  std::string host;
  if (hostport.front() == '[') {
    ipv6 = true;
    const std::size_t close = hostport.find(']');
    if (close == std::string_view::npos || close == 1) return false;
    if (close + 1 < hostport.size() && hostport[close + 1] != ':') return false;
    if (close + 2 < hostport.size() && !valid_port(hostport.substr(close + 2))) return false;
    host = std::string(hostport.substr(1, close - 1));
    hostport = std::string_view{};
  } else {
    const std::size_t port = hostport.rfind(':');
    if (port != std::string_view::npos) {
      if (hostport.find(':') != port) return false;
      if (!valid_port(hostport.substr(port + 1))) return false;
      hostport = hostport.substr(0, port);
    }
    host = std::string(hostport);
  }
  if (host.empty()) return false;
  if (ipv6) {
    for (const char ch : host) {
      if (!((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F') ||
            ch == ':' || ch == '.')) return false;
    }
    return true;
  }
  for (const char ch : host) {
    const unsigned char byte = static_cast<unsigned char>(ch);
    if (byte <= 0x20 || byte == 0x7F || ch == '#' || ch == '/' || ch == '<' || ch == '>' || ch == '?' ||
        ch == '@' || ch == '[' || ch == '\\' || ch == ']' || ch == '^' || ch == '|') return false;
  }
  return true;
}
[[nodiscard]] bool valid_port(std::string_view port) {
  if (port.empty()) return true;
  std::uint32_t value = 0;
  for (const char ch : port) {
    if (ch < '0' || ch > '9') return false;
    const std::uint32_t digit = static_cast<std::uint32_t>(ch - '0');
    if (value > (65535u - digit) / 10u) return false;
    value = value * 10u + digit;
  }
  return true;
}
[[nodiscard]] bool is_openable(std::string_view value) {
  if (value.empty() || utf16_length(value) > 2048) return false;
  for (const char ch : value) {
    const unsigned char byte = static_cast<unsigned char>(ch);
    if (byte <= 0x1F || byte == 0x7F) return false;
  }
  return valid_url(value);
}
[[nodiscard]] std::string trim_trailing(std::string_view value) {
  std::string current(value);
  while (!current.empty()) {
    bool stripped = false;
    for (const std::string_view mark : {".", ",", ";", ":", "!", "?", "]", "}", ">", "\"", "'", "”", "’", "。", "，", "；", "：", "！", "？", "、", "）", "】", "》"}) {
      if (std::string_view(current).ends_with(mark)) {
        current.resize(current.size() - mark.size());
        stripped = true;
        break;
      }
    }
    if (stripped) continue;
    if (!current.empty() && current.back() == ')') {
      std::size_t opens = 0, closes = 0;
      for (const char ch : current) {
        if (ch == '(') ++opens;
        else if (ch == ')') ++closes;
      }
      if (closes <= opens) break;
      current.pop_back();
      continue;
    }
    break;
  }
  return current;
}
}  // namespace
[[nodiscard]] cppan::Result<std::vector<std::string>> extractLinks(std::string_view text) {
  std::vector<std::string> links;
  std::size_t index = 0;
  while (index < text.size()) {
    const bool boundary = index == 0 || !is_word(text[index - 1]);
    if (boundary && (starts_ci(text.substr(index), "http://") || starts_ci(text.substr(index), "https://"))) {
      const std::size_t protocol = starts_ci(text.substr(index), "https://") ? 8 : 7;
      std::size_t end = index + protocol;
      while (end < text.size()) {
        std::size_t next = end;
        const auto cp = decode_utf8(text, next);
        if (!cp.has_value()) { ++end; continue; }
        const std::uint32_t value = *cp;
        if (is_ws(value) || value <= 0x1F || value == 0x7F || value == '<' || value == '>' ||
            value == '"' || value == '\'' || value == '`') break;
        end = next;
      }
      const std::string candidate = trim_trailing(text.substr(index, end - index));
      if (utf16_length(candidate) <= 2048 && is_openable(candidate)) links.push_back(candidate);
      index = end;
      continue;
    }
    ++index;
  }
  return links;
}
[[nodiscard]] cppan::Result<bool> isOpenableUrl(std::string_view value) {
  return is_openable(value);
}
[[nodiscard]] cppan::Result<cppan::Json> lastSessionLink(const cppan::Json& events) {
  if (!events.is_array()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'length')"});
  }
  const auto& entries = events.as_array();
  for (std::size_t index = entries.size(); index > 0; --index) {
    const Json& event = entries[index - 1];
    if (!event.is_object()) continue;
    const Json* data = event.find("data");
    if (data == nullptr || !data->is_object()) continue;
    const Json* type = event.find("type");
    const bool user = type != nullptr && type->is_string() && type->as_string() == "user/message";
    const Json* message = user ? data : data->find("message");
    if (message == nullptr || !message->is_object()) continue;
    const Json* content = message->find("content");
    if (content == nullptr || !content->is_array()) continue;
    std::vector<std::string> texts;
    for (const Json& part : content->as_array()) {
      if (!part.is_object()) continue;
      const Json* part_type = part.find("type");
      if (part_type == nullptr || !part_type->is_string() || part_type->as_string() != "text") continue;
      const Json* text = part.find("text");
      if (text != nullptr && text->is_string() && !text->as_string().empty()) texts.push_back(text->as_string());
    }
    for (std::size_t position = texts.size(); position > 0; --position) {
      const auto links = extractLinks(texts[position - 1]).value();
      if (!links.empty()) return Json::string(links.back());
    }
  }
  return undefined_marker();
}
[[nodiscard]] cppan::Result<cppan::Json> openerCommandFor(const cppan::Json& platform,
                                                         std::string_view url) {
  const bool darwin = platform.is_string() && platform.as_string() == "darwin";
  const bool win32 = platform.is_string() && platform.as_string() == "win32";
  Json::Object object;
  Json::Array args;
  if (darwin) {
    object.emplace_back("command", Json::string("open"));
    args.push_back(Json::string(std::string(url)));
  } else if (win32) {
    object.emplace_back("command", Json::string("rundll32.exe"));
    args.push_back(Json::string("url.dll,FileProtocolHandler"));
    args.push_back(Json::string(std::string(url)));
  } else {
    object.emplace_back("command", Json::string("xdg-open"));
    args.push_back(Json::string(std::string(url)));
  }
  object.emplace_back("args", Json::array(std::move(args)));
  return Json::object(std::move(object));
}
[[nodiscard]] cppan::Result<cppan::Json> createUrlOpener() { return opaque_marker("function"); }
[[nodiscard]] bool is_undefined_marker(const cppan::Json& value) {
  if (!value.is_object() || value.as_object().size() != 1) return false;
  const cppan::Json* marker = value.find("$opaque");
  return marker != nullptr && marker->is_string() && marker->as_string() == "undefined";
}
[[nodiscard]] const std::vector<std::string>* extractLinksFast(std::string_view text) {
  if (text.empty()) {
    static const std::vector<std::string> empty;
    return &empty;
  }
  static thread_local std::vector<std::string> storage;
  const cppan::Result<std::vector<std::string>> built = extractLinks(text);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] bool isOpenableUrlFast(std::string_view value) {
  if (value.empty()) return false;
  const cppan::Result<bool> built = isOpenableUrl(value);
  if (!built.has_value()) throw built.error();
  return *built;
}
[[nodiscard]] const cppan::Json* lastSessionLinkFast(const cppan::Json& events) {
  if (events.is_array() && events.as_array().empty()) return nullptr;
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = lastSessionLink(events);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return is_undefined_marker(storage) ? nullptr : &storage;
}
[[nodiscard]] OpenerFast openerCommandForFast(const cppan::Json& platform, std::string_view url) {
  if (platform.is_string() && platform.as_string() == "darwin") return OpenerFast{"open", nullptr, url};
  if (platform.is_string() && platform.as_string() == "win32") {
    return OpenerFast{"rundll32.exe", "url.dll,FileProtocolHandler", url};
  }
  return OpenerFast{"xdg-open", nullptr, url};
}
[[nodiscard]] UrlOpenerFast createUrlOpenerFast() { return UrlOpenerFast{true}; }
}  // namespace links
