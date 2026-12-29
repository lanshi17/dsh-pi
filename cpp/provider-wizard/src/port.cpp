// Port of src.terminal.components.dialogs.provider-wizard (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <arpa/inet.h>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module provider_wizard;
namespace provider_wizard {
namespace {
using cppan::Json;
[[nodiscard]] std::string encode_utf8(char32_t cp) {
  std::string out;
  if (cp < 0x80) out.push_back(static_cast<char>(cp));
  else if (cp < 0x800) {
    out.push_back(static_cast<char>(0xC0 | (cp >> 6)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  } else if (cp < 0x10000) {
    out.push_back(static_cast<char>(0xE0 | (cp >> 12)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  } else {
    out.push_back(static_cast<char>(0xF0 | (cp >> 18)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  }
  return out;
}
[[nodiscard]] char32_t lower_cp(char32_t cp) {
  if (cp >= 'A' && cp <= 'Z') return cp + 32;
  if (cp >= 0xC0 && cp <= 0xDE && cp != 0xD7) return cp + 32;
  if ((cp >= 0x100 && cp <= 0x137) || (cp >= 0x14A && cp <= 0x177)) return (cp % 2 == 0) ? cp + 1 : cp;
  if (cp >= 0x391 && cp <= 0x3A9 && cp != 0x3A2) return cp + 32;
  if (cp >= 0x410 && cp <= 0x42F) return cp + 32;
  if (cp >= 0x400 && cp <= 0x40F) return cp + 80;
  return cp;
}
[[nodiscard]] std::vector<char32_t> decode_utf8(std::string_view text) {
  std::vector<char32_t> out;
  std::size_t i = 0;
  while (i < text.size()) {
    const unsigned char first = static_cast<unsigned char>(text[i]);
    std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2
                       : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
    if (length == 0 || i + length > text.size()) { out.push_back(first); ++i; continue; }
    char32_t cp = length == 1 ? first : (first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
    bool ok = true;
    for (std::size_t off = 1; off < length; ++off) {
      const unsigned char next = static_cast<unsigned char>(text[i + off]);
      if ((next & 0xC0) != 0x80) { ok = false; break; }
      cp = (cp << 6) | (next & 0x3F);
    }
    if (!ok) { out.push_back(first); ++i; continue; }
    out.push_back(cp);
    i += length;
  }
  return out;
}
[[nodiscard]] std::string encode_cps(const std::vector<char32_t>& cps) {
  std::string out;
  for (char32_t cp : cps) out += encode_utf8(cp);
  return out;
}
[[nodiscard]] std::string punycode_label(const std::vector<char32_t>& input) {
  constexpr std::uint32_t base = 36, tmin = 1, tmax = 26, skew = 38, damp = 700;
  std::string out;
  std::size_t b = 0;
  for (char32_t cp : input) {
    if (cp < 0x80) {
      out.push_back(static_cast<char>(cp));
      ++b;
    }
  }
  std::size_t h = b;
  if (b > 0) out.push_back('-');
  std::uint32_t n = 128, delta = 0, bias = 72;
  const auto adapt = [&](std::uint32_t d, std::uint32_t numpoints, bool first) -> std::uint32_t {
    d = first ? d / damp : d / 2;
    d += d / numpoints;
    std::uint32_t k = 0;
    while (d > ((base - tmin) * tmax) / 2) {
      d /= base - tmin;
      k += base;
    }
    return k + (base - tmin + 1) * d / (d + skew);
  };
  const auto encode_digit = [](std::uint32_t d) -> char {
    return d < 26 ? static_cast<char>('a' + d) : static_cast<char>('0' + (d - 26));
  };
  while (h < input.size()) {
    std::uint32_t m = std::numeric_limits<std::uint32_t>::max();
    for (char32_t cp : input) {
      if (static_cast<std::uint32_t>(cp) >= n && static_cast<std::uint32_t>(cp) < m) m = static_cast<std::uint32_t>(cp);
    }
    if (m == std::numeric_limits<std::uint32_t>::max()) break;
    delta += (m - n) * static_cast<std::uint32_t>(h + 1);
    n = m;
    for (char32_t cp_value : input) {
      const std::uint32_t cp = static_cast<std::uint32_t>(cp_value);
      if (cp < n) ++delta;
      if (cp == n) {
        std::uint32_t q = delta;
        for (std::uint32_t k = base;; k += base) {
          const std::uint32_t t = k <= bias ? tmin : (k >= bias + tmax ? tmax : k - bias);
          if (q < t) break;
          out.push_back(encode_digit(t + (q - t) % (base - t)));
          q = (q - t) / (base - t);
        }
        out.push_back(encode_digit(q));
        bias = adapt(delta, static_cast<std::uint32_t>(h + 1), h == b);
        delta = 0;
        ++h;
      }
    }
    ++delta;
    ++n;
  }
  return out;
}
[[nodiscard]] bool forbidden_host_cp(char32_t cp) {
  const std::uint32_t value = static_cast<std::uint32_t>(cp);
  if (value <= 0x20 || value == 0x7F) return true;
  switch (cp) {
    case '#': case '/': case ':': case '<': case '>': case '?': case '@':
    case '[': case '\\': case ']': case '^': case '|': case '%':
      return true;
    default:
      return false;
  }
}
[[nodiscard]] std::optional<std::string> percent_decode_host(std::string_view raw) {
  std::string out;
  auto hex = [](char ch) -> int {
    if (ch >= '0' && ch <= '9') return ch - '0';
    if (ch >= 'a' && ch <= 'f') return ch - 'a' + 10;
    if (ch >= 'A' && ch <= 'F') return ch - 'A' + 10;
    return -1;
  };
  for (std::size_t i = 0; i < raw.size(); ++i) {
    if (raw[i] == '%') {
      if (i + 2 >= raw.size()) return std::nullopt;
      const int hi = hex(raw[i + 1]);
      const int lo = hex(raw[i + 2]);
      if (hi < 0 || lo < 0) return std::nullopt;
      out.push_back(static_cast<char>((hi << 4) | lo));
      i += 2;
    } else {
      out.push_back(raw[i]);
    }
  }
  return out;
}
[[nodiscard]] std::string encode_domain_label(std::string_view label) {
  std::vector<char32_t> cps = decode_utf8(label);
  bool non_ascii = false;
  for (char32_t& cp : cps) {
    cp = lower_cp(cp);
    if (cp >= 0x80) non_ascii = true;
  }
  if (!non_ascii) return encode_cps(cps);
  return "xn--" + punycode_label(cps);
}
[[nodiscard]] std::optional<std::uint32_t> parse_ipv4_number(std::string_view part) {
  if (part.empty()) return std::nullopt;
  std::size_t idx = 0;
  std::uint32_t radix = 10;
  if (part.size() >= 2 && part[0] == '0' && (part[1] == 'x' || part[1] == 'X')) {
    radix = 16;
    idx = 2;
    if (idx == part.size()) return std::nullopt;
  } else if (part.size() >= 2 && part[0] == '0') {
    radix = 8;
    idx = 1;
  }
  std::uint64_t value = 0;
  for (std::size_t i = idx; i < part.size(); ++i) {
    const char ch = part[i];
    int digit = -1;
    if (ch >= '0' && ch <= '9') digit = ch - '0';
    else if (ch >= 'a' && ch <= 'f') digit = ch - 'a' + 10;
    else if (ch >= 'A' && ch <= 'F') digit = ch - 'A' + 10;
    if (digit < 0 || static_cast<std::uint32_t>(digit) >= radix) return std::nullopt;
    value = value * radix + static_cast<std::uint64_t>(digit);
    if (value > 0xFFFFFFFFULL) return std::nullopt;
  }
  return static_cast<std::uint32_t>(value);
}
[[nodiscard]] std::optional<std::string> parse_ipv4_host(std::string_view host) {
  std::vector<std::string_view> parts;
  std::size_t start = 0;
  for (std::size_t i = 0; i <= host.size(); ++i) {
    if (i == host.size() || host[i] == '.') {
      parts.push_back(host.substr(start, i - start));
      start = i + 1;
    }
  }
  if (parts.empty() || parts.size() > 4) return std::nullopt;
  const std::uint32_t max_last = parts.size() == 4 ? 255u : parts.size() == 3 ? 65535u : parts.size() == 2 ? 16777215u : 4294967295u;
  std::uint32_t result = 0;
  for (std::size_t i = 0; i < parts.size(); ++i) {
    const auto parsed = parse_ipv4_number(parts[i]);
    if (!parsed.has_value()) return std::nullopt;
    if (i + 1 != parts.size()) {
      if (*parsed > 255u) return std::nullopt;
      result += *parsed * (1u << (8u * static_cast<unsigned>(3 - i)));
    } else {
      if (*parsed > max_last) return std::nullopt;
      result += *parsed;
    }
  }
  return std::to_string((result >> 24) & 0xFF) + "." + std::to_string((result >> 16) & 0xFF) + "." +
         std::to_string((result >> 8) & 0xFF) + "." + std::to_string(result & 0xFF);
}
[[nodiscard]] std::optional<std::string> parse_domain_host(std::string_view host) {
  std::vector<std::string> labels;
  std::size_t start = 0;
  for (std::size_t i = 0; i <= host.size(); ++i) {
    if (i == host.size() || host[i] == '.') {
      labels.emplace_back(host.substr(start, i - start));
      start = i + 1;
    }
  }
  if (labels.empty()) return std::nullopt;
  std::string out;
  for (std::size_t i = 0; i < labels.size(); ++i) {
    if (i != 0) out.push_back('.');
    const bool trailing = i + 1 == labels.size() && labels[i].empty() && host.size() > 1 && host.back() == '.';
    if (labels[i].empty()) {
      if (trailing) continue;
      return std::nullopt;
    }
    for (char32_t cp : decode_utf8(labels[i])) if (forbidden_host_cp(cp)) return std::nullopt;
    out += encode_domain_label(labels[i]);
  }
  return out;
}
[[nodiscard]] std::optional<std::string> parse_ipv6_host(std::string_view inner) {
  if (inner.empty() || inner.find('%') != std::string_view::npos) return std::nullopt;
  std::string text(inner);
  struct in6_addr addr{};
  if (inet_pton(AF_INET6, text.c_str(), &addr) != 1) return std::nullopt;
  char buffer[64];
  if (inet_ntop(AF_INET6, &addr, buffer, sizeof(buffer)) == nullptr) return std::nullopt;
  return std::string("[") + buffer + "]";
}
[[nodiscard]] std::optional<std::string> parse_special_host(std::string_view raw) {
  const auto decoded = percent_decode_host(raw);
  if (!decoded.has_value() || decoded->empty()) return std::nullopt;
  const std::string& host = *decoded;
  const std::string_view view(host);
  std::size_t last_dot = view.rfind('.');
  std::string_view last_label = last_dot == std::string_view::npos ? view : view.substr(last_dot + 1);
  if (!last_label.empty() && parse_ipv4_number(last_label).has_value()) {
    return parse_ipv4_host(view);
  }
  return parse_domain_host(view);
}
[[nodiscard]] bool parse_port(std::string_view raw, std::uint32_t& out) {
  if (raw.empty()) return true;
  std::uint64_t value = 0;
  for (char ch : raw) {
    if (ch < '0' || ch > '9') return false;
    value = value * 10 + static_cast<std::uint64_t>(ch - '0');
    if (value > 65535) return false;
  }
  out = static_cast<std::uint32_t>(value);
  return true;
}
[[nodiscard]] int default_port(std::string_view scheme) {
  if (scheme == "http" || scheme == "ws") return 80;
  if (scheme == "https" || scheme == "wss") return 443;
  if (scheme == "ftp") return 21;
  return -1;
}
[[nodiscard]] bool is_special(std::string_view scheme) {
  return scheme == "http" || scheme == "https" || scheme == "ws" || scheme == "wss" || scheme == "ftp" || scheme == "file";
}
[[nodiscard]] std::optional<std::string> parse_authority(const std::string& authority, std::string_view scheme, bool special) {
  std::string_view hostport = authority;
  const std::size_t at = hostport.rfind('@');
  if (at != std::string_view::npos) hostport = hostport.substr(at + 1);
  std::optional<std::string> host;
  std::string_view port_raw;
  bool has_port = false;
  if (!hostport.empty() && hostport.front() == '[') {
    const std::size_t close = hostport.find(']');
    if (close == std::string_view::npos) return std::nullopt;
    host = parse_ipv6_host(hostport.substr(1, close - 1));
    if (!host.has_value()) return std::nullopt;
    const std::string_view rest = hostport.substr(close + 1);
    if (!rest.empty()) {
      if (rest.front() != ':') return std::nullopt;
      has_port = true;
      port_raw = rest.substr(1);
    }
  } else {
    const std::size_t colon = hostport.find(':');
    std::string_view host_raw = colon == std::string_view::npos ? hostport : hostport.substr(0, colon);
    if (colon != std::string_view::npos) {
      has_port = true;
      port_raw = hostport.substr(colon + 1);
    }
    if (host_raw.empty()) {
      if (special && scheme != "file") return std::nullopt;
      host = std::string("");
    } else if (!special) {
      const auto decoded = percent_decode_host(host_raw);
      if (!decoded.has_value()) return std::nullopt;
      host = *decoded;
    } else {
      host = parse_special_host(host_raw);
      if (!host.has_value()) return std::nullopt;
      if (scheme == "file" && *host == "localhost") host = std::string("");
    }
  }
  std::uint32_t port = 0;
  if (has_port) {
    if (!parse_port(port_raw, port)) return std::nullopt;
  }
  std::string out = *host;
  if (has_port && !port_raw.empty()) {
    const int def = default_port(scheme);
    if (def < 0 || port != static_cast<std::uint32_t>(def)) out += ":" + std::to_string(port);
  }
  return out;
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> providerHost(std::string_view baseUrl) {
  std::string input;
  for (char ch : baseUrl) {
    if (ch == '\t' || ch == '\n' || ch == '\r') continue;
    input.push_back(ch);
  }
  std::size_t start = 0, end = input.size();
  while (start < end && static_cast<unsigned char>(input[start]) <= 0x20) ++start;
  while (end > start && static_cast<unsigned char>(input[end - 1]) <= 0x20) --end;
  input = input.substr(start, end - start);
  if (input.empty()) return std::string();
  if (!((input[0] >= 'A' && input[0] <= 'Z') || (input[0] >= 'a' && input[0] <= 'z'))) return std::string();
  std::size_t pos = 1;
  while (pos < input.size() && ((input[pos] >= 'A' && input[pos] <= 'Z') || (input[pos] >= 'a' && input[pos] <= 'z') ||
                                (input[pos] >= '0' && input[pos] <= '9') || input[pos] == '+' || input[pos] == '-' || input[pos] == '.')) ++pos;
  if (pos >= input.size() || input[pos] != ':') return std::string();
  std::string scheme = input.substr(0, pos);
  for (char& ch : scheme) if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch + 32);
  std::string rest = input.substr(pos + 1);
  const bool special = is_special(scheme);
  if (special) {
    if (scheme == "file") {
      if (!rest.starts_with("//")) return std::string();
      rest = rest.substr(2);
      const std::size_t authority_end = rest.find_first_of("/\\?#");
      const std::string authority = authority_end == std::string::npos ? rest : rest.substr(0, authority_end);
      const auto host = parse_authority(authority, scheme, true);
      if (!host.has_value()) return std::string();
      return *host;
    }
    std::size_t skip = 0;
    while (skip < rest.size() && (rest[skip] == '/' || rest[skip] == '\\')) ++skip;
    rest = rest.substr(skip);
    const std::size_t authority_end = rest.find_first_of("/\\?#");
    const std::string authority = authority_end == std::string::npos ? rest : rest.substr(0, authority_end);
    if (authority.empty()) return std::string();
    const auto host = parse_authority(authority, scheme, true);
    if (!host.has_value()) return std::string();
    return *host;
  }
  if (!rest.starts_with("//")) return std::string();
  rest = rest.substr(2);
  const std::size_t authority_end = rest.find_first_of("/?#");
  const std::string authority = authority_end == std::string::npos ? rest : rest.substr(0, authority_end);
  if (authority.empty()) return std::string();
  const auto host = parse_authority(authority, scheme, false);
  if (!host.has_value()) return std::string();
  return *host;
}
}  // namespace provider_wizard
