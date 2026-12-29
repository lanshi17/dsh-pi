// Port of src.app.self-update (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module self_update;
namespace self_update {
namespace {
using cppan::Json;
constexpr std::string_view PACKAGE = "@deepseek-harness-pi/dsh-pi";
[[nodiscard]] cppan::PortError plain_error(std::string m) { return cppan::PortError{"Error", std::move(m)}; }
[[nodiscard]] bool is_digit(char ch) { return ch >= '0' && ch <= '9'; }
[[nodiscard]] bool is_alpha(char ch) { return (ch >= '0' && ch <= '9') || (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z'); }
[[nodiscard]] bool is_ident_char(char ch) { return is_alpha(ch) || ch == '-'; }
[[nodiscard]] bool parse_number_part(std::string_view text, std::size_t& pos, double& out) {
  const std::size_t start = pos;
  if (pos >= text.size() || !is_digit(text[pos])) return false;
  if (text[pos] == '0') {
    ++pos;
    if (pos < text.size() && is_digit(text[pos])) return false;
  } else {
    while (pos < text.size() && is_digit(text[pos])) ++pos;
  }
  double value = 0.0;
  for (std::size_t i = start; i < pos; ++i) value = value * 10.0 + static_cast<double>(text[i] - '0');
  out = value;
  return true;
}
struct ParsedVersion {
  double main[3] = {0.0, 0.0, 0.0};
  bool has_prerelease = false;
  std::vector<std::string> prerelease;
};
[[nodiscard]] std::optional<ParsedVersion> parse_version(std::string_view version) {
  ParsedVersion parsed;
  std::size_t pos = 0;
  if (!parse_number_part(version, pos, parsed.main[0])) return std::nullopt;
  if (pos >= version.size() || version[pos] != '.') return std::nullopt;
  ++pos;
  if (!parse_number_part(version, pos, parsed.main[1])) return std::nullopt;
  if (pos >= version.size() || version[pos] != '.') return std::nullopt;
  ++pos;
  if (!parse_number_part(version, pos, parsed.main[2])) return std::nullopt;
  if (pos < version.size() && version[pos] == '-') {
    ++pos;
    parsed.has_prerelease = true;
    for (;;) {
      const std::size_t start = pos;
      while (pos < version.size() && is_ident_char(version[pos])) ++pos;
      if (pos == start) return std::nullopt;
      parsed.prerelease.emplace_back(version.substr(start, pos - start));
      if (pos >= version.size() || version[pos] != '.') break;
      ++pos;
    }
  }
  if (pos < version.size() && version[pos] == '+') {
    ++pos;
    for (;;) {
      const std::size_t start = pos;
      while (pos < version.size() && is_ident_char(version[pos])) ++pos;
      if (pos == start) return std::nullopt;
      if (pos >= version.size() || version[pos] != '.') break;
      ++pos;
    }
  }
  if (pos != version.size()) return std::nullopt;
  return parsed;
}
[[nodiscard]] std::string json_quote(std::string_view text) {
  std::string out;
  out.push_back('"');
  for (char ch : text) {
    const unsigned char byte = static_cast<unsigned char>(ch);
    if (ch == '"') out += "\\\"";
    else if (ch == '\\') out += "\\\\";
    else if (ch == '\b') out += "\\b";
    else if (ch == '\f') out += "\\f";
    else if (ch == '\n') out += "\\n";
    else if (ch == '\r') out += "\\r";
    else if (ch == '\t') out += "\\t";
    else if (byte < 0x20) {
      constexpr const char* HEX = "0123456789abcdef";
      out += "\\u00";
      out.push_back(HEX[byte >> 4]);
      out.push_back(HEX[byte & 0x0F]);
    } else {
      out.push_back(ch);
    }
  }
  out.push_back('"');
  return out;
}
[[nodiscard]] bool all_digits_text(std::string_view text) {
  if (text.empty()) return false;
  for (char ch : text) if (!is_digit(ch)) return false;
  return true;
}
[[nodiscard]] double digits_to_number(std::string_view text) {
  double value = 0.0;
  for (char ch : text) value = value * 10.0 + static_cast<double>(ch - '0');
  return value;
}
}  // namespace
[[nodiscard]] cppan::Result<bool> isValidVersion(std::string_view version) {
  return parse_version(version).has_value();
}
[[nodiscard]] cppan::Result<double> compareVersions(std::string_view left, std::string_view right) {
  const auto a = parse_version(left);
  const auto b = parse_version(right);
  if (!a.has_value() || !b.has_value()) {
    return cppan::unexpected(plain_error(
        "cannot compare non-SemVer versions " + json_quote(left) + " and " + json_quote(right)));
  }
  for (std::size_t index = 0; index < 3; ++index) {
    const double l = a->main[index];
    const double r = b->main[index];
    if (l != r) return l < r ? -1.0 : 1.0;
  }
  if (!a->has_prerelease && !b->has_prerelease) return 0.0;
  if (!a->has_prerelease) return 1.0;
  if (!b->has_prerelease) return -1.0;
  const std::size_t length = std::max(a->prerelease.size(), b->prerelease.size());
  for (std::size_t index = 0; index < length; ++index) {
    if (index >= a->prerelease.size()) return -1.0;
    if (index >= b->prerelease.size()) return 1.0;
    const std::string& l = a->prerelease[index];
    const std::string& r = b->prerelease[index];
    const bool l_numeric = all_digits_text(l);
    const bool r_numeric = all_digits_text(r);
    if (l_numeric && r_numeric) {
      const double difference = digits_to_number(l) - digits_to_number(r);
      if (difference != 0.0) return difference < 0.0 ? -1.0 : 1.0;
      continue;
    }
    if (l_numeric != r_numeric) return l_numeric ? -1.0 : 1.0;
    if (l != r) return l < r ? -1.0 : 1.0;
  }
  return 0.0;
}
[[nodiscard]] cppan::Result<cppan::Json> defaultUpdateTag(std::string_view version) {
  const auto parsed = parse_version(version);
  if (parsed.has_value() && parsed->has_prerelease) return Json::string("next");
  return Json::string("latest");
}
[[nodiscard]] cppan::Result<bool> isValidUpdateTag(std::string_view tag) {
  if (tag.empty() || !is_alpha(tag[0])) return false;
  for (std::size_t index = 1; index < tag.size(); ++index) {
    const char ch = tag[index];
    if (!(is_alpha(ch) || ch == '.' || ch == '_' || ch == '-')) return false;
  }
  return true;
}
[[nodiscard]] cppan::Result<std::vector<std::string>> selfUpdateInstallArgs(const cppan::Json& manager, std::string_view version) {
  const std::string spec = std::string(PACKAGE) + "@" + std::string(version);
  if (manager.is_string() && manager.as_string() == "bun") {
    return std::vector<std::string>{"install", "-g", "--exact", spec, "--ignore-scripts"};
  }
  return std::vector<std::string>{"install", "-g", "--ignore-scripts", spec};
}

[[nodiscard]] cppan::Result<bool> isSourceCheckout(std::string_view root) {
  std::error_code ec;
  const std::string path = std::string(root) + (root.empty() || root.back() == '/' ? "" : "/") + "src";
  return std::filesystem::exists(path, ec);
}

[[nodiscard]] cppan::Result<cppan::Json> installedVersion(std::string_view root) {
  const std::string path = std::string(root) + (root.empty() || root.back() == '/' ? "" : "/") + "package.json";
  Json::Object undefined;
  undefined.emplace_back("$opaque", Json::string("undefined"));
  try {
    std::ifstream input(path, std::ios::binary);
    if (!input) return Json::object(std::move(undefined));
    std::ostringstream buffer;
    buffer << input.rdbuf();
    const Json parsed = cppan::parse(buffer.str());
    const Json* version = parsed.is_object() ? parsed.find("version") : nullptr;
    if (version != nullptr && version->is_string()) return Json::string(version->as_string());
  } catch (...) {
  }
  return Json::object(std::move(undefined));
}

}  // namespace self_update
