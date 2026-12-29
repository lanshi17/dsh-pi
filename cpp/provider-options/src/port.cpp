// Port of src.shared.contracts.provider-options (ts) as a C++20 module implementation unit.
//
// The declarations come from src/port.cppm; do not include a port header here.
//
// This implementation targets C++23 and reproduces the original synchronous behaviour.
module;
#include <array>
#include <charconv>
#include <cmath>
#include <cstdint>
#include <limits>
#include <map>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <tuple>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"

module provider_options;

namespace provider_options {
namespace {

using cppan::Json;

constexpr std::string_view kMineruDefaultKeyRef = "MINERU_API_KEY";
constexpr std::string_view kPaddleDefaultKeyRef = "PADDLEOCR_API_KEY";
constexpr std::string_view kMineruPreciseEndpoint = "https://mineru.net/api/v4/file-urls/batch";
constexpr std::string_view kMineruAgentEndpoint = "https://mineru.net/api/v1/agent/parse/file";
constexpr std::string_view kPaddleCloudEndpoint = "https://paddleocr.aistudio-app.com/api/v2/ocr/jobs";

[[nodiscard]] Json undefined_marker() {
  Json::Object object;
  object.emplace_back("$opaque", Json::string("undefined"));
  return Json::object(std::move(object));
}

[[nodiscard]] const Json* property(const Json& value, std::string_view key) {
  if (!value.is_object()) return nullptr;
  return value.find(key);
}

[[nodiscard]] std::optional<std::string_view> string_field(const Json& value, std::string_view key) {
  const Json* field = property(value, key);
  if (field == nullptr || !field->is_string()) return std::nullopt;
  return std::string_view(field->as_string());
}

[[nodiscard]] bool truthy(const Json* value) {
  if (value == nullptr) return false;
  switch (value->kind()) {
    case Json::Kind::Null: return false;
    case Json::Kind::Bool: return value->as_bool();
    case Json::Kind::Int: return value->as_int() != 0;
    case Json::Kind::Real: {
      const double number = value->as_real();
      return number != 0.0 && !std::isnan(number);
    }
    case Json::Kind::String: return !value->as_string().empty();
    case Json::Kind::Array:
    case Json::Kind::Object: return true;
  }
  return false;
}

[[nodiscard]] bool ascii_alpha(char value) {
  return (value >= 'a' && value <= 'z') || (value >= 'A' && value <= 'Z');
}

[[nodiscard]] bool ascii_digit(char value) { return value >= '0' && value <= '9'; }

[[nodiscard]] bool ascii_alnum(char value) { return ascii_alpha(value) || ascii_digit(value); }

[[nodiscard]] char ascii_lower(char value) {
  return value >= 'A' && value <= 'Z' ? static_cast<char>(value - 'A' + 'a') : value;
}

[[nodiscard]] bool hex_digit(char value) {
  return (value >= '0' && value <= '9') || (value >= 'a' && value <= 'f') ||
         (value >= 'A' && value <= 'F');
}

[[nodiscard]] int hex_value(char value) {
  if (value >= '0' && value <= '9') return value - '0';
  if (value >= 'a' && value <= 'f') return value - 'a' + 10;
  return value - 'A' + 10;
}

[[nodiscard]] bool is_ecmascript_whitespace(std::uint32_t codepoint) {
  switch (codepoint) {
    case 0x0009:
    case 0x000A:
    case 0x000B:
    case 0x000C:
    case 0x000D:
    case 0x0020:
    case 0x00A0:
    case 0x1680:
    case 0x2028:
    case 0x2029:
    case 0x202F:
    case 0x205F:
    case 0x3000:
    case 0xFEFF: return true;
    default: return codepoint >= 0x2000 && codepoint <= 0x200A;
  }
}

[[nodiscard]] std::optional<std::uint32_t> decode_utf8(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const unsigned char first = static_cast<unsigned char>(text[index]);
  if (first < 0x80) {
    ++index;
    return static_cast<std::uint32_t>(first);
  }
  std::size_t length = 0;
  std::uint32_t codepoint = 0;
  if ((first & 0xE0) == 0xC0) {
    length = 2;
    codepoint = static_cast<std::uint32_t>(first & 0x1F);
  } else if ((first & 0xF0) == 0xE0) {
    length = 3;
    codepoint = static_cast<std::uint32_t>(first & 0x0F);
  } else if ((first & 0xF8) == 0xF0) {
    length = 4;
    codepoint = static_cast<std::uint32_t>(first & 0x07);
  } else {
    return std::nullopt;
  }
  if (index + length > text.size()) return std::nullopt;
  for (std::size_t offset = 1; offset < length; ++offset) {
    const unsigned char next = static_cast<unsigned char>(text[index + offset]);
    if ((next & 0xC0) != 0x80) return std::nullopt;
    codepoint = (codepoint << 6) | static_cast<std::uint32_t>(next & 0x3F);
  }
  index += length;
  return codepoint;
}

[[nodiscard]] bool has_non_whitespace(std::string_view text) {
  std::size_t index = 0;
  while (index < text.size()) {
    const auto codepoint = decode_utf8(text, index);
    if (!codepoint.has_value()) return true;
    if (!is_ecmascript_whitespace(*codepoint)) return true;
  }
  return false;
}

[[nodiscard]] std::string js_number_text(double number) {
  if (std::isnan(number)) return "NaN";
  if (std::isinf(number)) return number > 0 ? "Infinity" : "-Infinity";
  if (number == 0.0) return "0";
  char buffer[64];
  const auto result = std::to_chars(buffer, buffer + sizeof buffer, number);
  if (result.ec != std::errc{}) return "NaN";
  return std::string(buffer, result.ptr);
}

[[nodiscard]] std::string js_value_text(const Json* value);

[[nodiscard]] std::string js_array_text(const Json& value) {
  std::string out;
  const auto& items = value.as_array();
  for (std::size_t index = 0; index < items.size(); ++index) {
    if (index > 0) out += ',';
    const Json& item = items[index];
    if (item.is_null()) continue;
    out += js_value_text(&item);
  }
  return out;
}

[[nodiscard]] std::string js_value_text(const Json* value) {
  if (value == nullptr) return "undefined";
  switch (value->kind()) {
    case Json::Kind::Null: return "null";
    case Json::Kind::Bool: return value->as_bool() ? "true" : "false";
    case Json::Kind::Int: return std::to_string(value->as_int());
    case Json::Kind::Real: return js_number_text(value->as_real());
    case Json::Kind::String: return value->as_string();
    case Json::Kind::Array: return js_array_text(*value);
    case Json::Kind::Object: return "[object Object]";
  }
  return "undefined";
}

[[nodiscard]] std::optional<std::string_view> mineru_effective_endpoint(const Json& values) {
  const Json* endpoint = property(values, "ocrMineruEndpoint");
  if (truthy(endpoint)) {
    if (endpoint->is_string()) return std::string_view(endpoint->as_string());
    return std::nullopt;
  }
  const Json* preset = property(values, "ocrMineruPreset");
  if (preset == nullptr || !preset->is_string()) return std::nullopt;
  const std::string_view name = preset->as_string();
  if (name == "custom") return std::string_view{};
  if (name == "precise") return kMineruPreciseEndpoint;
  if (name == "agent") return kMineruAgentEndpoint;
  return std::nullopt;
}

[[nodiscard]] std::optional<std::string_view> paddle_effective_endpoint(const Json& values) {
  const Json* endpoint = property(values, "ocrPaddleEndpoint");
  if (truthy(endpoint)) {
    if (endpoint->is_string()) return std::string_view(endpoint->as_string());
    return std::nullopt;
  }
  const Json* preset = property(values, "ocrPaddlePreset");
  if (preset == nullptr || !preset->is_string()) return std::nullopt;
  const std::string_view name = preset->as_string();
  if (name == "custom") return std::string_view{};
  if (name == "cloud") return kPaddleCloudEndpoint;
  return std::nullopt;
}

[[nodiscard]] std::string preprocess_url(std::string_view input) {
  while (!input.empty() && static_cast<unsigned char>(input.front()) <= 0x20) {
    input.remove_prefix(1);
  }
  while (!input.empty() && static_cast<unsigned char>(input.back()) <= 0x20) {
    input.remove_suffix(1);
  }
  std::string out;
  out.reserve(input.size());
  for (const char value : input) {
    if (value != '\t' && value != '\n' && value != '\r') out.push_back(value);
  }
  return out;
}

[[nodiscard]] std::optional<std::uint64_t> parse_ipv4_number(std::string_view part) {
  if (part.empty()) return std::nullopt;
  std::uint64_t radix = 10;
  std::size_t start = 0;
  if (part.size() >= 2 && part[0] == '0' && (part[1] == 'x' || part[1] == 'X')) {
    radix = 16;
    start = 2;
  } else if (part.size() > 1 && part[0] == '0') {
    radix = 8;
    start = 1;
  }
  if (start >= part.size()) return std::nullopt;
  std::uint64_t value = 0;
  for (std::size_t index = start; index < part.size(); ++index) {
    const char ch = part[index];
    std::uint64_t digit = 0;
    if (ch >= '0' && ch <= '9') {
      digit = static_cast<std::uint64_t>(ch - '0');
    } else if (ch >= 'a' && ch <= 'f') {
      digit = static_cast<std::uint64_t>(ch - 'a' + 10);
    } else if (ch >= 'A' && ch <= 'F') {
      digit = static_cast<std::uint64_t>(ch - 'A' + 10);
    } else {
      return std::nullopt;
    }
    if (digit >= radix) return std::nullopt;
    if (value > (0xFFFFFFFFull - digit) / radix) return std::nullopt;
    value = value * radix + digit;
  }
  return value;
}

[[nodiscard]] bool looks_like_ipv4_number(std::string_view host) {
  std::size_t start = 0;
  std::size_t parts = 0;
  while (true) {
    const std::size_t dot = host.find('.', start);
    const std::string_view part =
        dot == std::string_view::npos ? host.substr(start) : host.substr(start, dot - start);
    if (!part.empty()) {
      if (!parse_ipv4_number(part).has_value()) return false;
    } else if (dot != std::string_view::npos && dot + 1 != host.size()) {
      return false;
    }
    ++parts;
    if (dot == std::string_view::npos) break;
    start = dot + 1;
  }
  return parts > 0;
}

[[nodiscard]] std::optional<std::string> parse_ipv4_host(std::string_view host) {
  std::vector<std::string_view> parts;
  std::size_t start = 0;
  while (true) {
    const std::size_t dot = host.find('.', start);
    parts.push_back(dot == std::string_view::npos ? host.substr(start)
                                                   : host.substr(start, dot - start));
    if (dot == std::string_view::npos) break;
    start = dot + 1;
  }
  if (!parts.empty() && parts.back().empty()) parts.pop_back();
  if (parts.empty() || parts.size() > 4) return std::nullopt;
  std::vector<std::uint64_t> numbers;
  numbers.reserve(parts.size());
  for (const std::string_view part : parts) {
    if (part.empty()) return std::nullopt;
    const auto number = parse_ipv4_number(part);
    if (!number.has_value()) return std::nullopt;
    numbers.push_back(*number);
  }
  for (std::size_t index = 0; index + 1 < numbers.size(); ++index) {
    if (numbers[index] > 255) return std::nullopt;
  }
  const std::size_t remaining = 5 - numbers.size();
  const std::uint64_t limit = 1ull << (8 * remaining);
  if (numbers.back() >= limit) return std::nullopt;
  std::uint64_t ipv4 = numbers.back();
  for (std::size_t index = 0; index + 1 < numbers.size(); ++index) {
    ipv4 += numbers[index] << (8 * (3 - index));
  }
  std::string out;
  out.reserve(15);
  for (std::size_t octet = 0; octet < 4; ++octet) {
    if (octet > 0) out.push_back('.');
    const std::uint64_t value = (ipv4 >> (8 * (3 - octet))) & 0xFF;
    out += std::to_string(value);
  }
  return out;
}

[[nodiscard]] std::optional<std::array<unsigned, 4>> parse_ipv4_octets(std::string_view text) {
  std::array<unsigned, 4> octets{};
  std::size_t count = 0;
  std::size_t start = 0;
  while (true) {
    const std::size_t dot = text.find('.', start);
    const std::string_view part =
        dot == std::string_view::npos ? text.substr(start) : text.substr(start, dot - start);
    if (count >= octets.size() || part.empty() || part.size() > 3) return std::nullopt;
    unsigned value = 0;
    for (const char ch : part) {
      if (!ascii_digit(ch)) return std::nullopt;
      value = value * 10 + static_cast<unsigned>(ch - '0');
      if (value > 255) return std::nullopt;
    }
    octets[count++] = value;
    if (dot == std::string_view::npos) break;
    start = dot + 1;
  }
  if (count != octets.size()) return std::nullopt;
  return octets;
}

[[nodiscard]] bool parse_ipv6_groups(std::string_view part, std::vector<std::uint16_t>& groups,
                                     bool allow_embedded_ipv4) {
  if (part.empty()) return true;
  std::size_t start = 0;
  while (true) {
    const std::size_t colon = part.find(':', start);
    const std::string_view token =
        colon == std::string_view::npos ? part.substr(start) : part.substr(start, colon - start);
    if (token.empty()) return false;
    if (token.find('.') != std::string_view::npos) {
      if (!allow_embedded_ipv4 || colon != std::string_view::npos) return false;
      const auto octets = parse_ipv4_octets(token);
      if (!octets.has_value()) return false;
      groups.push_back(static_cast<std::uint16_t>(((*octets)[0] << 8) | (*octets)[1]));
      groups.push_back(static_cast<std::uint16_t>(((*octets)[2] << 8) | (*octets)[3]));
    } else {
      if (token.size() > 4) return false;
      std::uint16_t value = 0;
      for (const char ch : token) {
        if (!hex_digit(ch)) return false;
        value = static_cast<std::uint16_t>(value * 16 + hex_value(ch));
      }
      groups.push_back(value);
    }
    if (colon == std::string_view::npos) break;
    start = colon + 1;
  }
  return true;
}

[[nodiscard]] bool parse_ipv6(std::string_view text, std::array<std::uint16_t, 8>& address) {
  if (text.empty()) return false;
  const std::size_t compression = text.find("::");
  if (compression != std::string_view::npos &&
      text.find("::", compression + 2) != std::string_view::npos) {
    return false;
  }
  std::vector<std::uint16_t> head;
  std::vector<std::uint16_t> tail;
  if (compression == std::string_view::npos) {
    if (!parse_ipv6_groups(text, head, true) || head.size() != address.size()) return false;
    for (std::size_t index = 0; index < address.size(); ++index) address[index] = head[index];
    return true;
  }
  const std::string_view left = text.substr(0, compression);
  const std::string_view right = text.substr(compression + 2);
  if (!parse_ipv6_groups(left, head, false) || !parse_ipv6_groups(right, tail, true)) return false;
  if (head.size() + tail.size() >= address.size()) return false;
  address.fill(0);
  for (std::size_t index = 0; index < head.size(); ++index) address[index] = head[index];
  const std::size_t tail_start = address.size() - tail.size();
  for (std::size_t index = 0; index < tail.size(); ++index) {
    address[tail_start + index] = tail[index];
  }
  return true;
}

[[nodiscard]] bool ipv6_is_loopback(const std::array<std::uint16_t, 8>& address) {
  for (std::size_t index = 0; index + 1 < address.size(); ++index) {
    if (address[index] != 0) return false;
  }
  return address.back() == 1;
}

[[nodiscard]] bool valid_host_name(std::string_view host) {
  if (host.empty()) return false;
  for (std::size_t index = 0; index < host.size();) {
    const unsigned char ch = static_cast<unsigned char>(host[index]);
    if (ch <= 0x20 || ch == 0x7F) return false;
    switch (ch) {
      case '#':
      case '/':
      case ':':
      case '<':
      case '>':
      case '?':
      case '@':
      case '[':
      case '\\':
      case ']':
      case '^':
      case '|': return false;
      case '%':
        if (index + 2 >= host.size() || !hex_digit(host[index + 1]) ||
            !hex_digit(host[index + 2])) {
          return false;
        }
        index += 3;
        continue;
      default: break;
    }
    if (ch >= 0x80) {
      std::size_t length = 0;
      if ((ch & 0xE0) == 0xC0) length = 2;
      else if ((ch & 0xF0) == 0xE0) length = 3;
      else if ((ch & 0xF8) == 0xF0) length = 4;
      if (length == 0 || index + length > host.size()) return false;
      for (std::size_t offset = 1; offset < length; ++offset) {
        const unsigned char next = static_cast<unsigned char>(host[index + offset]);
        if ((next & 0xC0) != 0x80) return false;
      }
      index += length;
      continue;
    }
    ++index;
  }
  return true;
}

[[nodiscard]] bool valid_port(std::string_view port) {
  if (port.empty()) return true;
  std::uint32_t value = 0;
  for (const char ch : port) {
    if (!ascii_digit(ch)) return false;
    const std::uint32_t digit = static_cast<std::uint32_t>(ch - '0');
    if (value > (65535u - digit) / 10u) return false;
    value = value * 10u + digit;
  }
  return true;
}

[[nodiscard]] bool validate_ocr_endpoint(std::string_view raw) {
  const std::string normalized = preprocess_url(raw);
  const std::string_view s(normalized);
  const std::size_t colon = s.find(':');
  if (colon == std::string_view::npos || colon == 0 || !ascii_alpha(s[0])) return false;
  for (std::size_t index = 1; index < colon; ++index) {
    const char ch = s[index];
    if (!(ascii_alnum(ch) || ch == '+' || ch == '-' || ch == '.')) return false;
  }
  std::string scheme;
  scheme.reserve(colon);
  for (std::size_t index = 0; index < colon; ++index) scheme.push_back(ascii_lower(s[index]));
  if (scheme != "http" && scheme != "https") return false;

  std::string_view rest = s.substr(colon + 1);
  std::size_t skip = 0;
  while (skip < rest.size() && (rest[skip] == '/' || rest[skip] == '\\')) ++skip;
  rest.remove_prefix(skip);
  if (rest.empty()) return false;

  std::size_t authority_end = 0;
  while (authority_end < rest.size() && rest[authority_end] != '/' &&
         rest[authority_end] != '\\' && rest[authority_end] != '?' && rest[authority_end] != '#') {
    ++authority_end;
  }
  const std::string_view authority = rest.substr(0, authority_end);
  const std::string_view after = rest.substr(authority_end);
  if (authority.empty()) return false;

  std::string_view hostport = authority;
  const std::size_t at = authority.rfind('@');
  if (at != std::string_view::npos) {
    const std::string_view userinfo = authority.substr(0, at);
    hostport = authority.substr(at + 1);
    const std::size_t userinfo_colon = userinfo.find(':');
    const std::string_view username =
        userinfo_colon == std::string_view::npos ? userinfo : userinfo.substr(0, userinfo_colon);
    const std::string_view password = userinfo_colon == std::string_view::npos
                                          ? std::string_view{}
                                          : userinfo.substr(userinfo_colon + 1);
    if (!username.empty() || !password.empty()) return false;
  }
  if (hostport.empty()) return false;

  bool loopback = false;
  if (hostport.front() == '[') {
    const std::size_t close = hostport.find(']');
    if (close == std::string_view::npos) return false;
    if (!(close + 1 == hostport.size() || hostport[close + 1] == ':')) return false;
    std::array<std::uint16_t, 8> address{};
    if (!parse_ipv6(hostport.substr(1, close - 1), address)) return false;
    loopback = ipv6_is_loopback(address);
    const std::string_view port =
        close + 1 < hostport.size() ? hostport.substr(close + 2) : std::string_view{};
    if (!valid_port(port)) return false;
  } else {
    std::string_view host = hostport;
    const std::size_t port_colon = hostport.find(':');
    if (port_colon != std::string_view::npos) {
      host = hostport.substr(0, port_colon);
      const std::string_view port = hostport.substr(port_colon + 1);
      if (port.find(':') != std::string_view::npos || !valid_port(port)) return false;
    }
    if (host.empty()) return false;
    if (looks_like_ipv4_number(host)) {
      const auto ipv4 = parse_ipv4_host(host);
      if (!ipv4.has_value()) return false;
      loopback = *ipv4 == "127.0.0.1";
    } else {
      if (!valid_host_name(host)) return false;
      std::string lowered;
      lowered.reserve(host.size());
      for (const char ch : host) lowered.push_back(ascii_lower(ch));
      loopback = lowered == "localhost";
    }
  }

  const std::size_t hash = after.find('#');
  if (hash != std::string_view::npos && hash + 1 < after.size()) return false;
  const std::string_view before_hash = hash == std::string_view::npos ? after : after.substr(0, hash);
  const std::size_t question = before_hash.find('?');
  if (question != std::string_view::npos && question + 1 < before_hash.size()) return false;

  if (scheme == "https") return true;
  return loopback;
}

}  // namespace

// mineruEffectiveEndpoint: Effective MinerU endpoint: explicit override wins over the preset default.
[[nodiscard]] cppan::Result<std::string> mineruEffectiveEndpoint(const cppan::Json& values) {
  if (values.is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot read properties of null (reading 'ocrMineruEndpoint')"});
  }
  const auto endpoint = mineru_effective_endpoint(values);
  if (!endpoint.has_value()) return std::string{};
  return std::string(*endpoint);
}

// mineruKeyRef: Effective MinerU credential reference; the precise preset defaults to MINERU_API_KEY.
[[nodiscard]] cppan::Result<std::string> mineruKeyRef(const cppan::Json& values) {
  if (values.is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot read properties of null (reading 'ocrMineruPreset')"});
  }
  const auto preset = string_field(values, "ocrMineruPreset");
  const auto key_ref = string_field(values, "ocrMineruApiKeyEnv");
  if (preset.has_value()) {
    if (*preset == "agent") return std::string{};
    if (*preset == "precise") {
      if (key_ref.has_value() && !key_ref->empty()) return std::string(*key_ref);
      return std::string(kMineruDefaultKeyRef);
    }
  }
  if (key_ref.has_value()) return std::string(*key_ref);
  return std::string{};
}

[[nodiscard]] cppan::Result<bool> mineruConfigured(const cppan::Json& values) {
  if (values.is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot read properties of null (reading 'ocrMineruEndpoint')"});
  }
  const auto endpoint = mineru_effective_endpoint(values);
  return !endpoint.has_value() || !endpoint->empty();
}

// paddleEffectiveEndpoint: Effective PaddleOCR endpoint: explicit override wins over the preset default.
[[nodiscard]] cppan::Result<std::string> paddleEffectiveEndpoint(const cppan::Json& values) {
  if (values.is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot read properties of null (reading 'ocrPaddleEndpoint')"});
  }
  const auto endpoint = paddle_effective_endpoint(values);
  if (!endpoint.has_value()) return std::string{};
  return std::string(*endpoint);
}

// paddleKeyRef: Effective PaddleOCR credential reference; the cloud preset defaults to PADDLEOCR_API_KEY.
[[nodiscard]] cppan::Result<std::string> paddleKeyRef(const cppan::Json& values) {
  if (values.is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot read properties of null (reading 'ocrPaddlePreset')"});
  }
  const auto preset = string_field(values, "ocrPaddlePreset");
  const auto key_ref = string_field(values, "ocrPaddleApiKeyEnv");
  if (preset.has_value() && *preset == "cloud") {
    if (key_ref.has_value() && !key_ref->empty()) return std::string(*key_ref);
    return std::string(kPaddleDefaultKeyRef);
  }
  if (key_ref.has_value()) return std::string(*key_ref);
  return std::string{};
}

[[nodiscard]] cppan::Result<bool> paddleConfigured(const cppan::Json& values) {
  if (values.is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot read properties of null (reading 'ocrPaddleEndpoint')"});
  }
  const auto endpoint = paddle_effective_endpoint(values);
  return !endpoint.has_value() || !endpoint->empty();
}

// isValidOcrEndpoint: Validate an external OCR URL: HTTPS or loopback HTTP without credentials, query, or fragment.
[[nodiscard]] cppan::Result<bool> isValidOcrEndpoint(std::string_view endpoint) {
  return validate_ocr_endpoint(endpoint);
}

[[nodiscard]] cppan::Result<cppan::Json> routeOf(const cppan::Json& value) {
  const Json* provider = property(value, "provider");
  const Json* model = property(value, "model");
  if (provider == nullptr || model == nullptr || !provider->is_string() || !model->is_string()) {
    return undefined_marker();
  }
  const std::string_view provider_text = provider->as_string();
  const std::string_view model_text = model->as_string();
  if (!has_non_whitespace(provider_text) || !has_non_whitespace(model_text)) {
    return undefined_marker();
  }
  Json::Object object;
  object.emplace_back("provider", Json::string(std::string(provider_text)));
  object.emplace_back("model", Json::string(std::string(model_text)));
  return Json::object(std::move(object));
}

// parseAuxiliarySelection: Normalize one stored `model` value; raw model field absent when the row follows its default; returns the typed selection, or undefined when absent or malformed.
[[nodiscard]] cppan::Result<cppan::Json> parseAuxiliarySelection(const cppan::Json& value) {
  if (value.is_string()) {
    const std::string_view text = value.as_string();
    if (text == "automatic" || text == "primary" || text == "auxiliary") {
      return Json::string(std::string(text));
    }
    return undefined_marker();
  }
  return routeOf(value);
}

// describeAuxiliarySelection: Human-readable label for one selection; normalized selection becomes a short status label.
[[nodiscard]] cppan::Result<std::string> describeAuxiliarySelection(const cppan::Json& selection) {
  if (selection.is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot read properties of null (reading 'provider')"});
  }
  if (selection.is_string()) return selection.as_string();
  const Json* provider = property(selection, "provider");
  const Json* model = property(selection, "model");
  return js_value_text(provider) + "/" + js_value_text(model);
}

[[nodiscard]] bool is_undefined_marker(const cppan::Json& value) { if (!value.is_object() || value.as_object().size() != 1) return false; const cppan::Json* marker = value.find("$opaque"); return marker != nullptr && marker->is_string() && marker->as_string() == "undefined"; }
[[nodiscard]] std::string_view mineruEffectiveEndpointFast(const cppan::Json& values) { if (values.is_object()) { const cppan::Json* preset = values.find("ocrMineruPreset"); const cppan::Json* endpoint = values.find("ocrMineruEndpoint"); if (preset != nullptr && preset->is_string() && preset->as_string() == "precise" && (endpoint == nullptr || endpoint->is_null())) return kMineruPreciseEndpoint; } static thread_local std::string storage; const cppan::Result<std::string> built = mineruEffectiveEndpoint(values); if (!built.has_value()) throw built.error(); storage = *built; return storage; }
[[nodiscard]] std::string_view mineruKeyRefFast(const cppan::Json& values) { if (values.is_object()) { const cppan::Json* preset = values.find("ocrMineruPreset"); if (preset != nullptr && preset->is_string() && preset->as_string() == "agent") return {}; } static thread_local std::string storage; const cppan::Result<std::string> built = mineruKeyRef(values); if (!built.has_value()) throw built.error(); storage = *built; return storage; }
[[nodiscard]] bool mineruConfiguredFast(const cppan::Json& values) { if (values.is_object()) { const cppan::Json* preset = values.find("ocrMineruPreset"); const cppan::Json* endpoint = values.find("ocrMineruEndpoint"); if (preset != nullptr && preset->is_string() && preset->as_string() == "precise" && (endpoint == nullptr || endpoint->is_null())) return true; } const cppan::Result<bool> built = mineruConfigured(values); if (!built.has_value()) throw built.error(); return *built; }
[[nodiscard]] std::string_view paddleEffectiveEndpointFast(const cppan::Json& values) { if (values.is_object()) { const cppan::Json* preset = values.find("ocrPaddlePreset"); const cppan::Json* endpoint = values.find("ocrPaddleEndpoint"); if (preset != nullptr && preset->is_string() && preset->as_string() == "cloud" && (endpoint == nullptr || endpoint->is_null())) return kPaddleCloudEndpoint; } static thread_local std::string storage; const cppan::Result<std::string> built = paddleEffectiveEndpoint(values); if (!built.has_value()) throw built.error(); storage = *built; return storage; }
[[nodiscard]] std::string_view paddleKeyRefFast(const cppan::Json& values) { if (values.is_object()) { const cppan::Json* preset = values.find("ocrPaddlePreset"); if (preset != nullptr && preset->is_string() && preset->as_string() == "cloud") { const cppan::Json* key_ref = values.find("ocrPaddleApiKeyEnv"); if (key_ref == nullptr || key_ref->is_null() || (key_ref->is_string() && key_ref->as_string().empty())) return kPaddleDefaultKeyRef; } } static thread_local std::string storage; const cppan::Result<std::string> built = paddleKeyRef(values); if (!built.has_value()) throw built.error(); storage = *built; return storage; }
[[nodiscard]] bool paddleConfiguredFast(const cppan::Json& values) { if (values.is_object()) { const cppan::Json* preset = values.find("ocrPaddlePreset"); const cppan::Json* endpoint = values.find("ocrPaddleEndpoint"); if (preset != nullptr && preset->is_string() && preset->as_string() == "cloud" && (endpoint == nullptr || endpoint->is_null())) return true; } const cppan::Result<bool> built = paddleConfigured(values); if (!built.has_value()) throw built.error(); return *built; }
[[nodiscard]] bool isValidOcrEndpointFast(std::string_view endpoint) { if (endpoint.empty()) return false; const cppan::Result<bool> built = isValidOcrEndpoint(endpoint); if (!built.has_value()) throw built.error(); return *built; }
[[nodiscard]] const cppan::Json* routeOfFast(const cppan::Json& value) { if (value.is_null()) return nullptr; static thread_local cppan::Json storage; const cppan::Result<cppan::Json> built = routeOf(value); if (!built.has_value()) throw built.error(); storage = *built; return is_undefined_marker(storage) ? nullptr : &storage; }
[[nodiscard]] const cppan::Json* parseAuxiliarySelectionFast(const cppan::Json& value) { if (value.is_null()) return nullptr; static thread_local cppan::Json storage; const cppan::Result<cppan::Json> built = parseAuxiliarySelection(value); if (!built.has_value()) throw built.error(); storage = *built; return is_undefined_marker(storage) ? nullptr : &storage; }
[[nodiscard]] std::string_view describeAuxiliarySelectionFast(const cppan::Json& selection) { if (selection.is_string()) return selection.as_string(); static thread_local std::string storage; const cppan::Result<std::string> built = describeAuxiliarySelection(selection); if (!built.has_value()) throw built.error(); storage = *built; return storage; }
}  // namespace provider_options
