// Port of src.terminal.chat.host.join (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cctype>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module join;
namespace join {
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
[[nodiscard]] std::string trim_ws(std::string_view text) {
  std::size_t start = 0;
  while (start < text.size()) {
    std::size_t next = start;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value() || !is_ws(*cp)) break;
    start = next;
  }
  std::size_t cursor = start, end = start;
  while (cursor < text.size()) {
    std::size_t next = cursor;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { end = text.size(); break; }
    if (!is_ws(*cp)) end = next;
    cursor = next;
  }
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] char ascii_lower(char value) {
  return value >= 'A' && value <= 'Z' ? static_cast<char>(value - 'A' + 'a') : value;
}
[[nodiscard]] Json error_json(std::string message) {
  Json::Object object;
  object.emplace_back("error", Json::string(std::move(message)));
  return Json::object(std::move(object));
}
[[nodiscard]] Json url_json(std::string url) {
  Json::Object object;
  object.emplace_back("url", Json::string(std::move(url)));
  return Json::object(std::move(object));
}
[[nodiscard]] std::string percent_spaces(std::string_view text) {
  std::string out;
  out.reserve(text.size());
  for (const char ch : text) {
    if (ch == ' ') out += "%20";
    else out.push_back(ch);
  }
  return out;
}
[[nodiscard]] bool valid_scheme_char(char ch) {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') ||
         ch == '+' || ch == '-' || ch == '.';
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> parseJoinUrl(std::string_view raw) {
  const std::string value = trim_ws(raw);
  if (value.empty()) return error_json("Usage: /join <http(s) viewer URL>");
  const std::size_t colon = value.find(':');
  if (colon == std::string::npos || colon == 0 || !std::isalpha(static_cast<unsigned char>(value[0]))) {
    return error_json("Not a URL: \"" + value + "\".");
  }
  for (std::size_t index = 1; index < colon; ++index) {
    if (!valid_scheme_char(value[index])) return error_json("Not a URL: \"" + value + "\".");
  }
  std::string scheme;
  scheme.reserve(colon);
  for (std::size_t index = 0; index < colon; ++index) scheme.push_back(ascii_lower(value[index]));
  if (scheme != "http" && scheme != "https") {
    return error_json("Only http(s) links can be joined: \"" + value + "\".");
  }
  std::string_view rest = std::string_view(value).substr(colon + 1);
  std::size_t skip = 0;
  while (skip < rest.size() && (rest[skip] == '/' || rest[skip] == '\\')) ++skip;
  rest.remove_prefix(skip);
  if (rest.empty()) return error_json("Not a URL: \"" + value + "\".");
  std::size_t authority_end = 0;
  while (authority_end < rest.size() && rest[authority_end] != '/' && rest[authority_end] != '\\' &&
         rest[authority_end] != '?' && rest[authority_end] != '#') {
    ++authority_end;
  }
  const std::string_view authority = rest.substr(0, authority_end);
  std::string_view after = rest.substr(authority_end);
  if (authority.empty()) return error_json("Not a URL: \"" + value + "\".");
  std::string_view hostport = authority;
  const std::size_t at = authority.rfind('@');
  if (at != std::string_view::npos) {
    const std::string_view userinfo = authority.substr(0, at);
    hostport = authority.substr(at + 1);
    const std::size_t user_colon = userinfo.find(':');
    const std::string_view username = user_colon == std::string_view::npos ? userinfo : userinfo.substr(0, user_colon);
    const std::string_view password = user_colon == std::string_view::npos ? std::string_view{}
                                                                            : userinfo.substr(user_colon + 1);
    if (!username.empty() || !password.empty()) {
      return error_json("Viewer URLs cannot contain embedded credentials.");
    }
  }
  if (hostport.empty()) return error_json("Not a URL: \"" + value + "\".");
  std::string_view host = hostport;
  std::string port;
  const std::size_t port_colon = hostport.rfind(':');
  if (port_colon != std::string_view::npos && hostport.find(':') == port_colon) {
    host = hostport.substr(0, port_colon);
    port = std::string(hostport.substr(port_colon + 1));
    if (!port.empty()) {
      for (const char ch : port) if (ch < '0' || ch > '9') return error_json("Not a URL: \"" + value + "\".");
      std::uint32_t number = 0;
      for (const char ch : port) {
        const std::uint32_t digit = static_cast<std::uint32_t>(ch - '0');
        if (number > (65535u - digit) / 10u) return error_json("Not a URL: \"" + value + "\".");
        number = number * 10u + digit;
      }
    }
  }
  if (host.empty()) return error_json("Not a URL: \"" + value + "\".");
  std::string normalized_host;
  normalized_host.reserve(host.size());
  for (const char ch : host) {
    if (ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n' || ch == '<' || ch == '>' || ch == '"' ||
        ch == '\'' || ch == '`' || static_cast<unsigned char>(ch) < 0x20) {
      return error_json("Not a URL: \"" + value + "\".");
    }
    normalized_host.push_back(ascii_lower(ch));
  }
  if ((scheme == "http" && port == "80") || (scheme == "https" && port == "443")) port.clear();
  std::string path;
  if (after.empty() || after.front() == '?' || after.front() == '#') path = "/";
  else if (after.front() == '\\') path = "/" + percent_spaces(after.substr(1));
  else path = percent_spaces(after);
  std::string url = scheme + "://" + normalized_host;
  if (!port.empty()) url += ":" + port;
  url += path;
  return url_json(std::move(url));
}
[[nodiscard]] cppan::Result<bool> looksLikeCollabViewer(std::string_view html) {
  return html.find("EventSource") != std::string_view::npos &&
         html.find("/events") != std::string_view::npos;
}
[[nodiscard]] const cppan::Json* parseJoinUrlFast(std::string_view raw) {
  if (raw.empty()) {
    static const cppan::Json value = cppan::Json::object({{"error", cppan::Json::string("Usage: /join <http(s) viewer URL>")}});
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = parseJoinUrl(raw);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] bool looksLikeCollabViewerFast(std::string_view html) {
  if (html.empty()) return false;
  const cppan::Result<bool> built = looksLikeCollabViewer(html);
  if (!built.has_value()) throw built.error();
  return *built;
}
}  // namespace join
